// 3.17.2 · PEDIDO 23 (opción A) con la APP REAL contra PostgREST/Postgres reales (cadena + 17e):
//   el cajero crea un producto (con su existencia inicial) y una categoría y quedan en la NUBE; al editar uno existente
//   no puede cambiar precio ni costo (campos bloqueados con nota, y la nube tampoco lo deja); el admin sí.
//   SYNC_NAVEGADORES=chromium node --experimental-websocket --test --test-concurrency=1 pruebas/sync/browser/b20-inventario-cajero-3172-app-real.test.mjs
import test, { describe, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { iniciarPila, PERFILES } from "./lib/pila.mjs";
import { abrirDispositivo, NAVEGADORES } from "./lib/dispositivo.mjs";

const NAVS = (process.env.SYNC_NAVEGADORES || "chromium").split(",").filter((n) => NAVEGADORES[n]);
const U = (k) => `00000000-0000-4000-9000-${String(k).padStart(12, "0")}`;
let pila;
before(async () => { pila = await iniciarPila(); });
after(async () => { await pila?.detener(); });
const uno = (q) => pila.sql(q).trim();

let n = 0;
async function abrir(nav, rol) {
  const d = await abrirDispositivo({ navegador: nav, nombre: `b20-${rol}-${nav}-${++n}`, pagina: "index.html", real: true, producto: null });
  await d.eval(async (a) => {
    window.__toasts = []; window.toast = (m) => window.__toasts.push(String(m));
    window.SupabaseCliente.sesion = () => ({ access_token: a.token });
    window.SupabaseCliente.estado = () => ({ activo: true, conSesion: true, usuario: a.rol + "@example.test" });
    window.SupabaseCliente.refrescarSesion = async () => ({ ok: true });
    currentUser = { uid: a.id, nombre: a.rol, rol: a.rol, origen: "supabase", activo: true, perfilId: null, user: null };
    await prepararModoNube({ rol: a.rol, origen: "supabase", activo: true, uid: a.id, perfilId: null });
    await syncMotor.pullTodo();
    document.getElementById("shell").classList.add("active");
    const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
    window.__esperar = async (f, ms = 15000) => { const h = Date.now() + ms; while (Date.now() < h) { if (await f()) return true; await dormir(40); } return false; };
    window.__esperarCola = async (ms) => {
      const hasta = Date.now() + (ms || 20000);
      while (Date.now() < hasta) {
        const p = (await syncBd.outbox.todos()).filter((o) => o.estado === "pending" || o.estado === "syncing");
        if (!p.length) return true;
        await syncMotor.sincronizar(); await dormir(200);
      }
      return false;
    };
    window.__colaMala = async () => (await syncBd.outbox.todos()).filter((o) => o.estado !== "done" && o.estado !== "pending" && o.estado !== "syncing").map((o) => o.estado + ":" + (o.error || o.ultimoError || ""));
    return true;
  }, { token: pila.jwt(PERFILES[rol]), id: PERFILES[rol], rol }, { plazoMs: 60000 });
  return d;
}

for (const nav of NAVS) {
  describe(`3.17.2 · el cajero crea productos · app real · ${nav}`, () => {
    const abiertos = [];
    const abrirD = async (rol) => { const d = await abrir(nav, rol); abiertos.push(d); return d; };
    afterEach(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });

    test("PEDIDO 23 · cajero: «＋ Repuesto» con categoría nueva → el producto, su categoría y su existencia quedan en la nube", async () => {
      pila.limpiar();
      const d = await abrirD("cajero");
      const r = await d.eval(async () => {
        const catId = await DB.save("categorias_inv", { nombre: "Llantas b20" });
        document.getElementById("btnNuevoRepuesto").click();
        await window.__esperar(() => document.getElementById("modalRepuesto").classList.contains("active"));
        await refreshCategoriaSelect(catId);
        const precioBloqueado = document.getElementById("repuestoPrecio").readOnly || document.getElementById("repuestoCosto").readOnly;
        document.getElementById("repuestoNombre").value = "Llanta 90/90-18 b20";
        document.getElementById("repuestoCantidad").value = "4";
        document.getElementById("repuestoPrecio").value = "950";
        document.getElementById("repuestoCosto").value = "700";
        document.getElementById("btnGuardarRepuesto").click();
        await window.__esperar(() => !document.getElementById("modalRepuesto").classList.contains("active"));
        return { precioBloqueado, cola: await window.__esperarCola(), mala: await window.__colaMala(), toasts: window.__toasts };
      });
      assert.equal(r.precioBloqueado, false, "al CREAR, el cajero pone precio y costo");
      assert.ok(r.cola, "la cola se vació"); assert.deepEqual(r.mala, [], "nada rechazado por la nube");
      assert.ok(r.toasts.includes("Repuesto agregado"), JSON.stringify(r.toasts));
      const nube = uno(`select i.nombre || '|' || i.precio_venta::int || '|' || i.costo_compra::int || '|' || i.cantidad::int || '|' || c.nombre
        || '|' || (select count(*) from public.inventario_movimientos m where m.inventario_id = i.id and m.tipo = 'apertura')
        from public.inventario i join public.categorias_inv c on c.id = i.categoria_id where i.nombre = 'Llanta 90/90-18 b20'`);
      assert.equal(nube, "Llanta 90/90-18 b20|950|700|4|Llantas b20|1");
    });

    test("PEDIDO 23 · cajero: al editar un producto que ya existe, precio y costo bloqueados con nota; cambia el nombre y la nube conserva el precio", async () => {
      pila.limpiar();
      uno(`insert into public.inventario (id, nombre, precio_venta, costo_compra) values ('${U(2001)}', 'Bujía b20', 85, 40);
           insert into public.inventario_movimientos (inventario_id, tipo, cantidad, motivo) values ('${U(2001)}', 'apertura', 10, 'apertura');`);
      const d = await abrirD("cajero");
      const r = await d.eval(async () => {
        const rep = (await DB.getAll("inventario")).find((x) => x.nombre === "Bujía b20");
        await openRepuestoDetalle(rep.id);
        document.getElementById("btnEditarRepuesto").click();
        await window.__esperar(() => document.getElementById("modalRepuesto").classList.contains("active"));
        const pre = document.getElementById("repuestoPrecio"), cos = document.getElementById("repuestoCosto");
        const ui = { precioRO: pre.readOnly, costoRO: cos.readOnly, nota: getComputedStyle(document.getElementById("repuestoPrecioNota")).display !== "none",
          notaTxt: document.getElementById("repuestoPrecioNota").textContent, titulo: document.getElementById("repuestoTitulo").textContent };
        document.getElementById("repuestoNombre").value = "Bujía NGK b20";
        pre.value = "1"; cos.value = "1";           // aunque alguien fuerce el valor, se guarda el que ya tenía
        document.getElementById("btnGuardarRepuesto").click();
        await window.__esperar(() => !document.getElementById("modalRepuesto").classList.contains("active"));
        const local = await DB.get("inventario", rep.id);
        return { ui, cola: await window.__esperarCola(), mala: await window.__colaMala(), local: [local.nombre, local.precio, local.costoCompra] };
      });
      assert.deepEqual([r.ui.precioRO, r.ui.costoRO, r.ui.nota], [true, true, true], JSON.stringify(r.ui));
      assert.match(r.ui.notaTxt, /solo los cambia el administrador/);
      assert.equal(r.ui.titulo, "Editar repuesto");
      assert.ok(r.cola); assert.deepEqual(r.mala, [], "la nube no rechazó la edición");
      assert.deepEqual(r.local, ["Bujía NGK b20", 85, 40]);
      assert.equal(uno(`select nombre || '|' || precio_venta::int || '|' || costo_compra::int || '|' || cantidad::int from public.inventario where id = '${U(2001)}'`), "Bujía NGK b20|85|40|10");
    });

    test("PEDIDO 23 · admin: al editar, precio y costo siguen libres y la nube los guarda", async () => {
      pila.limpiar();
      uno(`insert into public.inventario (id, nombre, precio_venta, costo_compra) values ('${U(2002)}', 'Cadena b20', 300, 180);`);
      const d = await abrirD("admin");
      const r = await d.eval(async () => {
        const rep = (await DB.getAll("inventario")).find((x) => x.nombre === "Cadena b20");
        await openRepuestoDetalle(rep.id);
        document.getElementById("btnEditarRepuesto").click();
        await window.__esperar(() => document.getElementById("modalRepuesto").classList.contains("active"));
        const ui = [document.getElementById("repuestoPrecio").readOnly, getComputedStyle(document.getElementById("repuestoPrecioNota")).display];
        document.getElementById("repuestoPrecio").value = "320"; document.getElementById("repuestoCosto").value = "190";
        document.getElementById("btnGuardarRepuesto").click();
        await window.__esperar(() => !document.getElementById("modalRepuesto").classList.contains("active"));
        return { ui, cola: await window.__esperarCola(), mala: await window.__colaMala() };
      });
      assert.deepEqual(r.ui, [false, "none"]);
      assert.ok(r.cola); assert.deepEqual(r.mala, []);
      assert.equal(uno(`select precio_venta::int || '|' || costo_compra::int from public.inventario where id = '${U(2002)}'`), "320|190");
    });
  });
}
