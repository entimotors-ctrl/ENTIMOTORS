// 3.17.1 · COBRO DE LA ORDEN y CIERRE DE CAJA · APP REAL (pedidos 12 y 13 del cliente).
//   · Entregada sin cobrar: se avisa, se marca en la lista y la tarjeta la encuentra; el botón dice el monto; cancelar la confirmación no
//     cobra nada; a crédito con abono → el crédito SÍ aparece en Créditos y solo el abono entra a caja.
//   · El caso del cliente: cobrada de CONTADO y «Crédito, abonó 1000» tocado después → ya no se puede tocar, y se dice que no se registró.
//   · Cierre: hoy, ayer y otra fecha, con los números de ESE día; se imprime y se envía.
//   SYNC_NAVEGADORES=chromium node --test --test-concurrency=1 pruebas/sync/browser/b17c-cobro-cierre-app-real.test.mjs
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
  const d = await abrirDispositivo({ navegador: nav, nombre: `17c-cobro-${rol}-${nav}-${++n}`, pagina: "index.html", real: true, producto });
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
const ORD = U(31);
function sembrar() {
  pila.limpiar();
  pila.sql(`insert into public.clientes (id, nombre, telefono) values ('${U(11)}', 'Cliente Doce', '99990012');
    insert into public.motos (id, cliente_id, marca, modelo, placa) values ('${U(21)}', '${U(11)}', 'Honda', 'XR150', 'P12');
    insert into public.ordenes (id, cliente_id, moto_id, estado, falla, entregado_en) values ('${ORD}', '${U(11)}', '${U(21)}', 'entregado', 'mantenimiento', now());
    insert into public.orden_items (orden_id, nombre, cantidad, precio, tipo) values ('${ORD}', 'Mantenimiento general', 1, 650, 'mano_obra'), ('${ORD}', 'Repuestos', 2, 540, 'repuesto_manual');`);
}
const preparar = (d) => d.eval(() => {
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__esperar = async (f, ms = 15000) => { const h = Date.now() + ms; while (Date.now() < h) { if (await f()) return true; await dormir(40); } return false; };
  window.__activo = (id) => document.getElementById(id).classList.contains("active");
  window.__abrir = async () => { await syncMotor.pullTodo(); const o = (await DB.getAll("ordenes"))[0]; await openOrder(o.id); return o.id; };
  window.__etapa = () => document.getElementById("stageContent").innerText.replace(/\s+/g, " ");
  window.__texto = (id) => document.getElementById(id).textContent.trim();
});

for (const nav of NAVS) {
  describe(`3.17.1 · cobro y cierre · ${nav}`, () => {
    const abiertos = [];
    const abrirD = async (rol) => { const d = await abrir(nav, rol); abiertos.push(d); await preparar(d); return d; };
    afterEach(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });

    test("entregada sin cobrar: aviso, marca y tarjeta; cancelar no cobra; crédito con abono → aparece en Créditos", async () => {
      sembrar();
      const d = await abrirD("admin");
      const a = await d.eval(async () => {
        await __abrir();
        const aviso = !!document.querySelector("[data-cobro-pendiente]"), botonContado = __texto("btnAvanzar");
        await renderDashboard();
        document.getElementById("cardEntregadoSinCobrar").click();
        await __esperar(() => document.querySelector("#ordersList [data-sin-cobrar]"));
        return { aviso, botonContado, vista: document.getElementById("view-ordenes").classList.contains("active"), marcas: document.querySelectorAll("#ordersList [data-sin-cobrar]").length };
      });
      assert.equal(a.aviso, true); assert.match(a.botonContado, /^Cobrar L.*1730.*de contado y finalizar$/);
      assert.equal(a.vista, true); assert.equal(a.marcas, 1);
      const b = await d.eval(async () => {
        const id = await __abrir();
        document.querySelector('#entregaTipoCobro [data-tipo="credito"]').click();
        await __esperar(() => document.getElementById("entregaCreditoBox")?.style.display === "block");
        const campo = document.getElementById("entregaAbono");
        campo.value = "1000"; campo.dispatchEvent(new Event("input", { bubbles: true }));   // sin «change»: se toca el botón enseguida
        const boton = __texto("btnAvanzar");
        document.getElementById("btnAvanzar").click();
        await __esperar(() => __activo("modalConfirm"));
        const aviso = __texto("confirmMensaje");
        document.getElementById("btnConfirmCancelar").click();
        await new Promise((r) => setTimeout(r, 400));
        const trasCancelar = { finalizada: !!(await DB.get("ordenes", id)).finalizada, cola: (await syncBd.outbox.todos()).filter((x) => x.rpc === "finalizar_orden").length };
        document.getElementById("btnAvanzar").click();
        await __esperar(() => __activo("modalConfirm"));
        document.getElementById("btnConfirmAceptar").click();
        await __esperar(() => document.querySelector("[data-cobro-registrado]"), 20000);
        await syncMotor.pullTodo(); await openOrder(id);
        await renderCreditos();
        return { boton, aviso, trasCancelar, etapa: __etapa(), editables: document.querySelectorAll("#entregaTipoCobro, #entregaAbono").length, creditos: document.getElementById("creditosBody").innerText.replace(/\s+/g, " "), toasts: window.__toasts };
      });
      assert.match(b.boton, /abono de L.*1000.*crédito de L.*730/); assert.match(b.aviso, /Entran L.*1000.*queda debiendo L.*730/);
      assert.deepEqual(b.trasCancelar, { finalizada: false, cola: 0 });
      assert.match(b.etapa, /Crédito · abonó L.*1000.*debiendo L.*730/); assert.equal(b.editables, 0);
      assert.match(b.creditos, /Cliente Doce.*730/, JSON.stringify(b.toasts));
      assert.equal(uno(`select total::int || '|' || abonado::int || '|' || saldo::int from public.creditos`), "1730|1000|730");
      assert.equal(uno(`select string_agg(monto::int::text, ',') from public.caja_movimientos`), "1000");
    });

    test("el caso del cliente: cobrada de contado y «Crédito» tocado después → manda la nube y se avisa; también con un registro viejo", async () => {
      sembrar();
      const d = await abrirD("admin");
      const r = await d.eval(async () => {
        const id = await __abrir();
        document.getElementById("btnAvanzar").click();
        await __esperar(() => __activo("modalConfirm"));
        const aviso = __texto("confirmMensaje");
        document.getElementById("btnConfirmAceptar").click();
        await __esperar(async () => (await DB.get("ordenes", id)).finalizada, 20000);
        await syncMotor.pullTodo();
        await updateOrder(id, (x) => { x.tipoCobro = "credito"; x.abonoInicial = 1000; });   // lo que dejó hacer la 3.16.1
        await openOrder(id);
        const nuevo = { etapa: __etapa(), perdido: !!document.querySelector("[data-cobro-perdido]"), editables: document.querySelectorAll("#entregaTipoCobro, #entregaAbono").length, corregir: !!document.getElementById("btnCobroCorregir") };
        await updateOrder(id, (x) => { delete x.cobroNube; });
        await openOrder(id);
        return { aviso, nuevo, viejo: !!document.querySelector("[data-cobro-perdido]") };
      });
      assert.match(r.aviso, /pagó TODO: L.*1730.*efectivo/);
      assert.equal(r.nuevo.perdido, true); assert.equal(r.nuevo.editables, 0); assert.equal(r.nuevo.corregir, true);
      assert.match(r.nuevo.etapa, /Contado · L.*1730/); assert.match(r.nuevo.etapa, /todavía debe L.*730/);
      assert.equal(r.viejo, true);
      assert.equal(uno("select count(*) from public.creditos"), "0");
    });

    test("cierre de caja: hoy, ayer y otra fecha; imprimir y enviar llevan los números de ESE día", async () => {
      sembrar();
      const AYER = dia(-1);
      pila.sql(`insert into public.caja_movimientos (id, tipo, categoria, monto, metodo_pago, descripcion, occurred_at) values
        ('${U(41)}', 'ingreso', 'Apertura de caja', 500, 'efectivo', 'apertura', ('${AYER} 08:00')::timestamp at time zone 'America/Tegucigalpa'),
        ('${U(42)}', 'ingreso', 'Venta mostrador', 220, 'efectivo', '<b>x</b>', ('${AYER} 23:40')::timestamp at time zone 'America/Tegucigalpa'),
        ('${U(43)}', 'ingreso', 'Servicio taller', 2340, 'transferencia', 'b', ('${AYER} 10:00')::timestamp at time zone 'America/Tegucigalpa'),
        ('${U(44)}', 'ingreso', 'Venta mostrador', 77, 'efectivo', 'c', now());`);
      const d = await abrirD("admin");
      const r = await d.eval(async (ayer) => {
        await syncMotor.pullTodo();
        window.__abiertas = []; window.open = (u) => { window.__abiertas.push(String(u)); return null; };
        window.abrirVentanaImpresion = () => null; window.imprimirPlantilla = () => { window.__impreso = document.getElementById("cierreCajaPrint").textContent.replace(/\s+/g, " "); };
        const vista = () => document.getElementById("cierreVista").textContent.replace(/\s+/g, " ");
        document.getElementById("btnCierreCaja").click();
        await __esperar(() => /77/.test(vista())); const hoy = vista();
        document.querySelector('[data-cierre-dia="-1"]').click();
        await __esperar(() => /2560/.test(vista())); const deAyer = vista(), campo = document.getElementById("cierreDiaInput").value, inyectado = document.querySelectorAll("#cierreVista details b").length;
        document.getElementById("btnImprimirCierre").click(); document.getElementById("btnEnviarCierre").click();
        const i = document.getElementById("cierreDiaInput"); i.value = "2026-01-02"; i.dispatchEvent(new Event("change"));
        await __esperar(() => document.querySelector("[data-cierre-vacio]"));
        return { hoy, deAyer, campo, inyectado, impreso: window.__impreso, enviado: decodeURIComponent(window.__abiertas[0] || ""), vacio: document.getElementById("btnImprimirCierre").disabled };
      }, AYER);
      assert.doesNotMatch(r.hoy, /2560/); assert.equal(r.campo, AYER); assert.equal(r.inyectado, 0);
      assert.match(r.deAyer, /Ingresos ?L.*2560/); assert.match(r.deAyer, /Efectivo que debe haber en caja ?L.*720/);
      assert.match(r.impreso, /Ingresos: L.*2560/); assert.match(r.impreso, /720/);
      assert.match(r.enviado, /^https:\/\/wa\.me\/\?text=/); assert.match(r.enviado, /Ingresos: L.*2560/); assert.equal(r.vacio, true);
    });
  });
}
