// 3.17.1 · MANO DE OBRA / REPUESTOS, PROVEEDORES Y AVISO DE COSTO · APP REAL (pedidos 14, 15 y 16 del cliente).
//   SYNC_NAVEGADORES=chromium node --test --test-concurrency=1 pruebas/sync/browser/b17c-inventario-app-real.test.mjs
import test, { describe, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { iniciarPila, PERFILES } from "./lib/pila.mjs";
import { abrirDispositivo, NAVEGADORES } from "./lib/dispositivo.mjs";

const NAVS = (process.env.SYNC_NAVEGADORES || "chromium,firefox").split(",").filter((n) => NAVEGADORES[n]);
let pila;
before(async () => { pila = await iniciarPila(); });
after(async () => { await pila?.detener(); });
const uno = (q) => pila.sql(q).trim();
const dia = (n) => uno(`select ((clock_timestamp() at time zone 'America/Tegucigalpa')::date + ${n})::text`);

let n = 0;
async function abrir(nav, rol, { producto = null } = {}) {
  const d = await abrirDispositivo({ navegador: nav, nombre: `17c-inv-${rol}-${nav}-${++n}`, pagina: "index.html", real: true, producto });
  await d.eval(async (a) => {
    window.__toasts = []; window.toast = (m) => window.__toasts.push(String(m));
    window.__fetchReal = window.fetch.bind(window); window.__sinRed = false;
    window.fetch = function (url, init) {
      const u = String(url && url.url ? url.url : url);
      if (window.__sinRed && u.indexOf(window.ENTIMOTORS_SUPABASE.url) === 0) return Promise.reject(new TypeError("Failed to fetch"));
      return window.__fetchReal(url, init);
    };
    window.SupabaseCliente.sesion = () => ({ access_token: a.token });
    window.SupabaseCliente.estado = () => ({ activo: true, conSesion: true, usuario: a.rol + "@example.test" });
    window.SupabaseCliente.refrescarSesion = async () => ({ ok: true });
    const mec = a.rol.startsWith("mecanico");
    currentUser = { uid: a.id, nombre: a.nombre, rol: mec ? "mecanico" : a.rol, origen: "supabase", activo: true, perfilId: mec ? a.id : null, user: null };
    await prepararModoNube({ rol: mec ? "mecanico" : a.rol, origen: "supabase", activo: true, uid: a.id, perfilId: mec ? a.id : null });
    await syncMotor.pullTodo();
    document.getElementById("shell").classList.add("active");
    window.__esperarCola = async (ms) => {
      const hasta = Date.now() + (ms || 15000);
      while (Date.now() < hasta) {
        const p = (await syncBd.outbox.todos()).filter((o) => o.estado === "pending" || o.estado === "syncing");
        if (!p.length) return true;
        await syncMotor.sincronizar(); await new Promise((r) => setTimeout(r, 200));
      }
      return false;
    };
    return true;
  }, { token: pila.jwt(PERFILES[rol]), id: PERFILES[rol], rol, nombre: { mecanico: "Mec Uno", mecanico2: "Mec Dos", admin: "Admin" }[rol] || rol });
  return d;
}
const U = (k) => `00000000-0000-4000-9000-${String(k).padStart(12, "0")}`;
const preparar = (d) => d.eval(() => {
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__esperar = async (f, ms = 15000) => { const h = Date.now() + ms; while (Date.now() < h) { if (await f()) return true; await dormir(40); } return false; };
  window.__activo = (id) => document.getElementById(id).classList.contains("active");
  window.__abrir = async () => { await syncMotor.pullTodo(); const o = (await DB.getAll("ordenes"))[0]; await openOrder(o.id); return o.id; };
  window.__etapa = () => document.getElementById("stageContent").innerText.replace(/\s+/g, " ");
  window.__texto = (id) => document.getElementById(id).textContent.trim();
});


for (const nav of NAVS) {
  describe(`3.17.1 · inventario y mecánicos · ${nav}`, () => {
    const abiertos = [];
    const abrirD = async (rol) => { const d = await abrir(nav, rol); abiertos.push(d); await preparar(d); return d; };
    afterEach(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });

    test("＋ Entrada: avisa que subió, divide la factura, guarda el proveedor y lo muestra en Compras con la más barata", async () => {
      pila.limpiar();
      pila.sql(`insert into public.inventario (id, nombre, precio_venta, costo_compra, cantidad) values ('${U(51)}', 'Balinera 6303', 150, 100, 0);
        insert into public.inventario_movimientos (inventario_id, tipo, cantidad, motivo) values ('${U(51)}', 'apertura', 6, 'apertura');`);
      const d = await abrirD("admin");
      const r = await d.eval(async () => {
        await syncMotor.pullTodo();
        const rep = (await DB.getAll("inventario"))[0];
        const escribir = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); };
        const aviso = () => __texto("entradaAvisoCosto");
        const entrada = async (prov, total, cant) => {
          await abrirEntrada(rep.id, 1);
          escribir("entradaProveedor", prov); escribir("entradaTotal", total); escribir("entradaCantidad", cant);
          const a = { aviso: aviso(), costo: document.getElementById("entradaCosto").value };
          document.getElementById("btnGuardarEntrada").click();
          await __esperar(() => !__activo("modalEntrada"), 20000);
          return a;
        };
        await abrirEntrada(rep.id, 1); const inicial = aviso(); escribir("entradaCosto", "160"); const pierde = aviso();
        document.getElementById("btnCancelarEntrada").click();
        const sube = await entrada("Repuestos <i>El Sol</i>", "600", "5");
        const baja = await entrada("Moto Parts", "180", "2");
        await openRepuestoDetalle(rep.id);
        await __esperar(() => document.querySelectorAll("#repDetalleCompras [data-compra]").length === 2);
        const compras = [...document.querySelectorAll("#repDetalleCompras [data-compra]")].map((e) => ({ t: e.innerText.replace(/\s+/g, " "), barata: !!e.querySelector("[data-mas-barata]") }));
        document.getElementById("btnCerrarRepuestoDetalle").click();
        await abrirEntrada(rep.id, 1);
        await __esperar(() => document.querySelectorAll("#entradaProveedores option").length === 2);
        const f = (await DB.getAll("inventario"))[0];
        return { inicial, pierde, sube, baja, compras, sugeridos: [...document.querySelectorAll("#entradaProveedores option")].map((o) => o.value), inyectado: document.querySelectorAll("#repDetalleCompras i").length, cantidad: f.cantidad, costo: f.costoCompra };
      });
      assert.match(r.inicial, /Mismo costo.*ganas L\. 50/); assert.match(r.pierde, /Subió L\. 60.*pierdes L\. 10/);
      assert.equal(r.sube.costo, "120"); assert.match(r.sube.aviso, /Subió L\. 20\.00 \(20 %\): antes L\. 100\.00, ahora L\. 120\.00.*ganas L\. 30/);
      assert.equal(r.baja.costo, "90"); assert.match(r.baja.aviso, /Bajó L\. 30/);
      assert.equal(r.compras.length, 2); assert.match(r.compras[0].t, /Moto Parts/); assert.equal(r.compras[0].barata, true); assert.equal(r.compras[1].barata, false);
      assert.equal(r.inyectado, 0); assert.deepEqual(r.sugeridos, ["Moto Parts", "Repuestos <i>El Sol</i>"]);
      assert.equal(r.cantidad, 13); assert.equal(r.costo, 90);
    });

    test("«Cobrar servicio»: mano de obra del mecánico y producto fuera de inventario quedan separados", async () => {
      pila.limpiar();
      const d = await abrirD("admin");
      const r = await d.eval(async (mec) => {
        const cobrar = async (clase, nombre, precio, conMec) => {
          document.getElementById("btnAgregarServicioPOS").click();
          document.querySelector(`#servicioPOSClase [data-clase="${clase}"]`).click();
          if (conMec) { await __esperar(() => [...document.getElementById("servicioPOSMecanico").options].some((o) => o.value === mec)); document.getElementById("servicioPOSMecanico").value = mec; }
          const visible = document.getElementById("servicioPOSMecanicoBox").style.display !== "none";
          document.getElementById("servicioPOSNombre").value = nombre; document.getElementById("servicioPOSPrecio").value = precio;
          document.getElementById("servicioPOSEfectivoRecibido").value = "1000";
          document.getElementById("btnCobrarServicioPOS").click();
          await __esperar(() => !__activo("modalServicioPOS"), 20000);
          return visible;
        };
        const a = await cobrar("mano_obra", "Cambio de aceite", "100", true);
        const b = await cobrar("repuesto_manual", "Espejo", "80", false);
        await __esperarCola(20000);
        return { a, b, toasts: window.__toasts };
      }, PERFILES.mecanico);
      assert.equal(r.a, true); assert.equal(r.b, false, "un producto no lleva mecánico");
      assert.equal(uno(`select string_agg(nombre || ':' || tipo, ',' order by nombre) from public.venta_items`), "Cambio de aceite:mano_obra,Espejo:repuesto_manual", JSON.stringify(r.toasts));
      assert.equal(uno(`select mecanico_id from public.ventas v join public.venta_items i on i.venta_id = v.id where i.tipo = 'mano_obra'`), PERFILES.mecanico);
    });

    test("Finanzas: cada mecánico con su mano de obra y sus repuestos, y el detalle de lo que hizo", async () => {
      pila.limpiar();
      pila.sql(`insert into public.clientes (id, nombre) values ('${U(11)}', 'Cliente Catorce');
        insert into public.motos (id, cliente_id, marca, modelo) values ('${U(21)}', '${U(11)}', 'Honda', 'XR150');
        insert into public.ordenes (id, cliente_id, moto_id, estado, entregado_en, finalizada, finalizado_en, tipo_cobro, mecanico, mecanico_id) values ('${U(31)}', '${U(11)}', '${U(21)}', 'entregado', now(), true, now(), 'contado', 'Mec Uno', '${PERFILES.mecanico}');
        insert into public.orden_items (orden_id, nombre, cantidad, precio, tipo) values ('${U(31)}', 'Afinar <b>motor</b>', 1, 650, 'mano_obra'), ('${U(31)}', 'Balineras', 2, 70, 'repuesto_manual'), ('${U(31)}', 'Renglón viejo', 1, 10, null);`);
      const d = await abrirD("admin");
      const r = await d.eval(async () => {
        await syncMotor.pullTodo();
        document.querySelector('#finPeriodoRapido [data-periodo="hoy"]').click();
        await __esperar(() => document.querySelector("#rendimientoBody [data-mec-trabajo]"));
        const fila = document.querySelector("#rendimientoBody [data-mec-trabajo]");
        const celdas = [...fila.querySelectorAll("td")].map((t) => t.textContent.trim());
        fila.click();
        await __esperar(() => __activo("modalMecanicoTrabajo"));
        const l = document.getElementById("mecTrabajoLista");
        return { celdas, detalle: l.innerText.replace(/\s+/g, " "), inyectado: l.querySelectorAll("li b").length };
      });
      assert.deepEqual(r.celdas.slice(2), ["1", "L. 650.00", "L. 140.00", "L. 10.00", "L. 800.00", "L. 800.00"]);
      assert.match(r.detalle, /Cliente Catorce.*Mano de obra · L\. 650\.00 Afinar <b>motor<\/b>.*Repuestos · L\. 140\.00 Balineras × 2.*Sin clasificar/); assert.equal(r.inyectado, 0);
    });
  });
}
