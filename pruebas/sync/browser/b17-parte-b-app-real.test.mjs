// 3.17.0 · PARTE B · APP REAL · entrada de mercancía del cajero (index.html + app.js reales; Postgres + PostgREST reales con sync-17a).
//   · el cajero suma «＋ Entrada» SIN PIN y la nube refleja la suma tras sincronizar
//   · sin señal queda en la cola con el aviso honesto, y al volver la red la nube suma UNA vez (aunque se pierda la respuesta)
//   · el mecánico no ve el botón
//   SYNC_NAVEGADORES=chromium node --test --test-concurrency=1 pruebas/sync/browser/b17-parte-b-app-real.test.mjs
import test, { describe, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { iniciarPila, PERFILES } from "./lib/pila.mjs";
import { abrirDispositivo, NAVEGADORES } from "./lib/dispositivo.mjs";

const NAVS = (process.env.SYNC_NAVEGADORES || "chromium,firefox").split(",").filter((n) => NAVEGADORES[n]);
const INV = "00000000-0000-4000-9000-000000001701";
let pila;
before(async () => { pila = await iniciarPila(); });
after(async () => { await pila?.detener(); });

const uno = (q) => pila.sql(q).trim();
function sembrar(cant) {
  pila.limpiar();
  pila.sql(`insert into public.inventario (id, nombre, precio_venta, costo_compra) values ('${INV}', 'Filtro 17B', 100, 60);
    insert into public.inventario_movimientos (inventario_id, tipo, cantidad) values ('${INV}', 'apertura', ${cant});`);
}
const existencia = () => Number(uno(`select cantidad from public.inventario where id = '${INV}'`));

let n = 0;
async function abrir(nav, rol) {
  const d = await abrirDispositivo({ navegador: nav, nombre: `17b-${rol}-${nav}-${++n}`, pagina: "index.html", real: true });
  await d.eval(async (a) => {
    window.__toasts = []; window.toast = (m) => window.__toasts.push(String(m));
    if (!window.__fetchReal) {
      window.__fetchReal = window.fetch.bind(window); window.__sinRed = false; window.__perderRespuestaDe = null;
      window.fetch = function (url, init) {
        const u = String(url && url.url ? url.url : url);
        const nube = u.indexOf(window.ENTIMOTORS_SUPABASE.url) === 0 || (!!window.ENTIMOTORS_SUPABASE.apiUrl && u.indexOf(window.ENTIMOTORS_SUPABASE.apiUrl) === 0);
        if (nube && window.__sinRed) return Promise.reject(new TypeError("Failed to fetch"));
        if (nube && window.__perderRespuestaDe && u.indexOf("/rpc/" + window.__perderRespuestaDe) > 0) {
          window.__perderRespuestaDe = null;
          return window.__fetchReal(url, init).then(function () { throw new TypeError("Failed to fetch"); });
        }
        return window.__fetchReal(url, init);
      };
    }
    window.SupabaseCliente.sesion = () => ({ access_token: a.token });
    window.SupabaseCliente.estado = () => ({ activo: true, conSesion: true, usuario: a.rol + "@example.test" });
    window.SupabaseCliente.refrescarSesion = async () => ({ ok: true });
    currentUser = { uid: a.id, nombre: a.rol, rol: a.rol, origen: "supabase", activo: true, perfilId: a.rol === "mecanico" ? a.id : null, user: null };
    await prepararModoNube({ rol: a.rol, origen: "supabase", activo: true, uid: a.id, perfilId: a.rol === "mecanico" ? a.id : null });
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
  }, { token: pila.jwt(PERFILES[rol]), id: PERFILES[rol], rol });
  return d;
}
/* Usa la pantalla REAL: abre el detalle, pulsa «＋ Entrada», escribe la cantidad y guarda. */
const darEntrada = (d, cantidad) => d.eval(async (a) => {
  window.__toasts = [];
  const rep = (await DB.getAll("inventario")).find((x) => x.uid === a.uid);
  await openRepuestoDetalle(rep.id);
  const visible = document.getElementById("btnEntradaStock").style.display !== "none";
  if (!visible) return { visible };
  document.getElementById("btnEntradaStock").click();
  await new Promise((r) => setTimeout(r, 100));
  document.getElementById("entradaCantidad").value = String(a.cantidad);
  document.getElementById("btnGuardarEntrada").click();
  for (let i = 0; i < 100 && !window.__toasts.length; i++) await new Promise((r) => setTimeout(r, 100));
  return { visible, toasts: window.__toasts.slice(), pin: document.getElementById("modalPinAutorizar").classList.contains("active"),
    cola: (await syncBd.outbox.todos()).length, local: (await DB.get("inventario", rep.id)).cantidad };
}, { uid: INV, cantidad });

for (const nav of NAVS) {
  describe(`3.17 · Parte B · entrada de mercancía del cajero · ${nav}`, () => {
    const abiertos = [];
    const abrirD = async (rol) => { const d = await abrir(nav, rol); abiertos.push(d); return d; };
    afterEach(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });
    after(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });

    test("el cajero suma 2 SIN PIN: la nube pasa de 6 a 8 y la pantalla dice 8; sin PIN abierto", async () => {
      sembrar(6);
      const d = await abrirD("cajero");
      const r = await darEntrada(d, 2);
      assert.equal(r.visible, true); assert.equal(r.pin, false, "no se pidió PIN");
      assert.deepEqual(r.toasts, ["Entrada registrada: quedan 8"]);
      assert.equal(existencia(), 8);
      assert.equal(r.local, 8, "lo que se ve es lo de la nube");
      assert.equal(uno(`select count(*) from public.inventario_movimientos where inventario_id = '${INV}' and tipo = 'entrada'`), "1");
    });

    test("sin señal: guarda con el aviso honesto; al volver la red la nube suma UNA vez (10 y no 12) aunque se pierda la respuesta", async () => {
      sembrar(8);
      const d = await abrirD("cajero");
      await d.eval(() => { window.__sinRed = true; forcedOffline = true; return true; });
      const r = await darEntrada(d, 2);
      assert.deepEqual(r.toasts, ["Entrada guardada: se sube cuando vuelva la señal"]);
      assert.equal(r.cola, 1, "queda en la cola"); assert.equal(r.local, 8, "sin la nube no se inventa la existencia");
      assert.equal(existencia(), 8, "sin red no llegó nada");
      const v = await d.eval(async (uid) => {
        window.__sinRed = false; forcedOffline = false; window.__perderRespuestaDe = "registrar_entrada_stock";
        const vacia = await window.__esperarCola(70000);
        await syncMotor.pullTodo();
        return { vacia, rechazos: (await syncBd.outbox.todos()).filter((o) => o.estado === "rejected").length,
          local: (await DB.getAll("inventario")).find((x) => x.uid === uid).cantidad };
      }, INV, { plazoMs: 90000 });
      assert.equal(v.vacia, true); assert.equal(v.rechazos, 0);
      assert.equal(existencia(), 10, "respuesta perdida + reintento = UNA entrada");
      assert.equal(v.local, 10);
      assert.equal(uno(`select count(*) from public.inventario_movimientos where inventario_id = '${INV}' and tipo = 'entrada'`), "1");
    });

    test("el costo cambia en la nube (la RPC) y baja con el pull", async () => {
      sembrar(1);
      const d = await abrirD("cajero");
      await d.eval(async (uid) => {
        const rep = (await DB.getAll("inventario")).find((x) => x.uid === uid);
        await abrirEntrada(rep.id, 3);
        document.getElementById("entradaCosto").value = "75";
        document.getElementById("btnGuardarEntrada").click();
        for (let i = 0; i < 100 && !(await window.__esperarCola(1)); i++) await new Promise((r) => setTimeout(r, 100));
        await new Promise((r) => setTimeout(r, 1500));
        await syncMotor.pullTodo();
        return true;
      }, INV);
      assert.equal(existencia(), 4);
      assert.equal(uno(`select costo_compra from public.inventario where id = '${INV}'`), "75.00");
      assert.equal(await d.eval(async (uid) => (await DB.getAll("inventario")).find((x) => x.uid === uid).costoCompra, INV), 75);
    });

    test("el mecánico no ve «＋ Entrada»", async () => {
      sembrar(6);
      const d = await abrirD("mecanico");
      const r = await d.eval(async () => ({ puede: puedeDarEntrada(), boton: document.getElementById("btnEntradaStock").style.display }));
      assert.equal(r.puede, false);
    });
  });
}
