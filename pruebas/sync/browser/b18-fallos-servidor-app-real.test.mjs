// AUDITORÍA 2026-12-15 · FALLOS DEL SERVIDOR con la APP REAL (Taller, Chromium) contra PostgREST/Postgres reales de la pila local.
// El gateway de pruebas (pila.FALLOS_REST) hace que el «Supabase» responda 500/503/429, corte la conexión, se cuelgue o mande basura.
// Lo que se exige en cada caso: el dinero y el stock cambian UNA sola vez, nada se pierde, lo definitivo se ve y no se reintenta para
// siempre, y la app no se congela. Cuentas y datos sintéticos; nunca producción.
//   SYNC_NAVEGADORES=chromium node --test --test-concurrency=1 pruebas/sync/browser/b18-fallos-servidor-app-real.test.mjs
import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { iniciarPila, PERFILES, FALLOS_REST, FALLOS_SERVIDOS } from "./lib/pila.mjs";
import { abrirDispositivo, NAVEGADORES } from "./lib/dispositivo.mjs";

const NAVS = (process.env.SYNC_NAVEGADORES || "chromium").split(",").filter((n) => NAVEGADORES[n]);
const INV = "00000000-0000-4000-9000-000000000801";
const U = (k) => `00000000-0000-4000-9000-${String(k).padStart(12, "0")}`;
let pila;
before(async () => { pila = await iniciarPila(); });
after(async () => { await pila?.detener(); });

const uno = (q) => pila.sql(q);
const nube = (q) => JSON.parse(pila.sql(`select coalesce(json_agg(t), '[]') from (${q}) t`));
const fallar = (regla) => { FALLOS_REST.push({ veces: 1, modo: "estado", ...regla }); };
const sinFallos = () => { FALLOS_REST.length = 0; };
function sembrar() {
  sinFallos(); pila.limpiar();
  uno(`insert into public.inventario (id, nombre, precio_venta, costo_compra) values ('${INV}', 'Aceite caos', 100, 60);
       insert into public.inventario_movimientos (inventario_id, tipo, cantidad) values ('${INV}', 'apertura', 10);
       insert into public.clientes (id, nombre, telefono) values ('${U(11)}', 'Cliente Caos', '99990000');
       insert into public.motos (id, cliente_id, marca, modelo, placa) values ('${U(21)}', '${U(11)}', 'Honda', 'XR', 'CAO-001');
`);
}
const invariantes = () => uno(`select public.verificar_invariantes()::text`);

async function abrir(nav) {
  const d = await abrirDispositivo({ navegador: nav, nombre: `b18-${nav}`, pagina: "index.html", real: true, apiUrl: "http://127.0.0.1:9" });
  await d.eval(async (a) => {
    window.__toasts = []; window.toast = (m) => window.__toasts.push(String(m));
    window.SupabaseCliente.sesion = () => ({ access_token: a.token }); window.SupabaseCliente.estado = () => ({ activo: true, conSesion: true, usuario: "admin@example.test" });
    window.SupabaseCliente.refrescarSesion = async () => ({ ok: true });
    currentUser = { uid: a.id, nombre: "admin", rol: "admin", origen: "supabase", activo: true, perfilId: null, user: null };
    await prepararModoNube({ rol: "admin", origen: "supabase", activo: true, uid: a.id, perfilId: null });
    window.__pend = async () => (await syncBd.outbox.todos()).filter((o) => o.estado === "pending" || o.estado === "syncing").length;
    window.__esperarCola = async (ms) => { const h = Date.now() + (ms || 30000); while (Date.now() < h) { if (!(await window.__pend())) return true; await syncMotor.sincronizar(); await new Promise((r) => setTimeout(r, 250)); } return false; };
    return true;
  }, { token: pila.jwt(PERFILES.admin), id: PERFILES.admin });
  return d;
}
const venta = (d) => d.eval(async (uid) => {
  await syncMotor.pull("inventario"); const rep = (await DB.getAll("inventario")).find((x) => x.uid === uid);
  try { const v = await registrarVentaRapida({ items: [{ inventarioId: rep.id, nombre: rep.nombre, cantidad: 2, precio: 100 }], metodoPago: "efectivo", efectivoRecibido: 200 }); return { estado: v.estado }; }
  catch (e) { return { error: String(e.message || e) }; }
}, INV, { plazoMs: 60000 });
const ventasNube = () => Number(uno(`select count(*) from public.ventas`));
const stock = () => Number(uno(`select cantidad::int from public.inventario where id = '${INV}'`));

for (const nav of NAVS) {
  describe(`auditoría · fallos del servidor · app real · ${nav}`, () => {
    let d;
    before(async () => { sembrar(); d = await abrir(nav); });
    after(async () => { sinFallos(); await d?.cerrar(); });

    test("500 dos veces en la venta → queda pendiente, se reintenta sola y al final hay UNA venta, stock y caja una vez", async () => {
      sembrar(); await d.eval(() => syncMotor.pullTodo());
      fallar({ ruta: /\/rpc\/registrar_venta_v2$/, estado: 500, veces: 2 });
      const r = await venta(d);
      assert.ok(await d.eval(() => window.__esperarCola(40000), null, { plazoMs: 60000 }), `la cola no se vació · venta=${JSON.stringify(r)} · toasts=${JSON.stringify(await d.eval(() => window.__toasts))}`);
      assert.equal(ventasNube(), 1); assert.equal(stock(), 8); assert.equal(Number(uno(`select count(*) from public.caja_movimientos`)), 1); assert.equal(invariantes(), "[]");
    });

    test("conexión CORTADA y luego 503 en la venta → una sola venta (no se duplica al reintentar)", async () => {
      sembrar(); await d.eval(() => syncMotor.pullTodo());
      fallar({ ruta: /\/rpc\/registrar_venta_v2$/, modo: "cortar" }); fallar({ ruta: /\/rpc\/registrar_venta_v2$/, estado: 503 });
      await venta(d);
      assert.ok(await d.eval(() => window.__esperarCola(40000), null, { plazoMs: 60000 }));
      assert.equal(ventasNube(), 1); assert.equal(stock(), 8); assert.equal(invariantes(), "[]");
    });

    test("429 «demasiadas peticiones» con Retry-After → espera y la venta entra una vez", async () => {
      sembrar(); await d.eval(() => syncMotor.pullTodo());
      fallar({ ruta: /\/rpc\/registrar_venta_v2$/, estado: 429, veces: 1 });
      await venta(d);
      assert.ok(await d.eval(() => window.__esperarCola(45000), null, { plazoMs: 60000 }));
      assert.equal(ventasNube(), 1);
    });

    test("error DEFINITIVO del servidor (400 de validación) → se ve, no se reintenta sin fin y no toca dinero ni stock", async () => {
      sembrar(); await d.eval(() => syncMotor.pullTodo());
      fallar({ ruta: /\/rpc\/registrar_venta_v2$/, estado: 400, veces: 50, cuerpo: { code: "22023", message: "dato inválido (simulado)" } });
      const antes = FALLOS_SERVIDOS.length;
      const r = await venta(d);
      await d.eval(async () => { for (let i = 0; i < 6; i++) { await syncMotor.sincronizar(); await new Promise((x) => setTimeout(x, 300)); } return true; }, null, { plazoMs: 30000 });
      const intentos = FALLOS_SERVIDOS.length - antes;
      const cola = await d.eval(async () => (await syncBd.outbox.todos()).map((o) => o.estado));
      sinFallos();
      assert.ok(intentos <= 2, `se reintentó ${intentos} veces un error definitivo`);
      assert.ok(r.estado === "rechazada" || r.error || cola.includes("rejected"), `no quedó visible: ${JSON.stringify({ r, cola })}`);
      assert.equal(ventasNube(), 0); assert.equal(stock(), 10);
    });

    test("respuesta BASURA al bajar clientes (200 con un texto en vez de una lista) → la app no borra ni rompe lo que ya tenía", async () => {
      sembrar(); await d.eval(() => syncMotor.pullTodo());
      const antes = await d.eval(async () => (await DB.getAll("clientes")).length);
      fallar({ ruta: /\/rest\/v1\/clientes$/, estado: 200, cuerpo: "<html>error del proxy</html>", veces: 3 });
      const r = await d.eval(async () => { try { const x = await syncMotor.pull("clientes"); return { ok: !!(x && x.ok) }; } catch (e) { return { error: String(e.message || e) }; } });
      sinFallos();
      const despues = await d.eval(async () => (await DB.getAll("clientes")).length);
      assert.equal(despues, antes, `clientes antes ${antes}, después ${despues} · ${JSON.stringify(r)}`);
      assert.ok(antes >= 1);
    });

    test("servidor COLGADO al bajar inventario → la pantalla sigue respondiendo y, al volver, sincroniza", async () => {
      sembrar(); await d.eval(() => syncMotor.pullTodo());
      FALLOS_REST.push({ ruta: /\/rest\/v1\/inventario$/, modo: "colgar", veces: 1 });
      await d.eval(() => { window.__colgado = syncMotor.pull("inventario").then((r) => ({ ok: !!(r && r.ok) }), (e) => ({ error: String(e) })); return true; });
      const t0 = Date.now(); const resp = await d.eval(() => { showView("inventario"); return document.getElementById("view-inventario") ? "ok" : "sin-vista"; }, null, { plazoMs: 10000 });
      assert.equal(resp, "ok"); assert.ok(Date.now() - t0 < 5000, "la interfaz no respondió en 5 s");
      const fin = await d.eval(async () => { const r = await Promise.race([window.__colgado, new Promise((x) => setTimeout(() => x({ sigue: true }), 40000))]); return r; }, null, { plazoMs: 60000 });
      sinFallos();
      const otra = await d.eval(async () => { const r = await syncMotor.pull("inventario"); return !!(r && r.ok); }, null, { plazoMs: 30000 });
      assert.equal(otra, true, "después del cuelgue, bajar inventario funciona");
      // resultado informativo: cuánto espera la app a un servidor que no contesta
      console.log("AUDITORIA_COLGADO " + JSON.stringify(fin));
    });

    test("DOBLE TOQUE en «Finalizar / registrar cobro» → un solo cobro en caja", async () => {
      sembrar(); await d.eval(() => syncMotor.pullTodo());
      const r = await d.eval(async () => {
        const cli = await DB.save("clientes", { nombre: "Cliente doble", telefono: "1" });
        const moto = await DB.save("motos", { clienteId: cli, marca: "Honda", modelo: "CB", placa: "DOB-1", km: 1 });
        const oid = await DB.save("ordenes", { clienteId: cli, motoId: moto, estado: "recibido", falla: "ruido", items: [], fotos: [], origenTrabajo: "taller", creadoEn: Date.now() });
        await window.__esperarCola();
        const ord = await DB.get("ordenes", oid);
        const i1 = await agregarItemOrdenNube(ord, { nombre: "Mano de obra", cantidad: 1, precio: 300, inventarioId: null });
        await updateOrder(oid, (x) => { x.items = [i1.item]; x.estado = "entregado"; x.tipoCobro = "contado"; x.metodoPago = "efectivo"; });
        await window.__esperarCola();
        const o = await DB.get("ordenes", oid);
        const [a, b] = await Promise.allSettled([finalizarOrdenNube(o, 300), finalizarOrdenNube(o, 300)]);
        return { uid: o.uid, a: a.status === "fulfilled" ? a.value.estado : String(a.reason && a.reason.message), b: b.status === "fulfilled" ? b.value.estado : String(b.reason && b.reason.message) };
      }, null, { plazoMs: 90000 });
      await d.eval(() => window.__esperarCola(30000), null, { plazoMs: 45000 });
      console.log("AUDITORIA_DOBLE " + JSON.stringify(r));
      assert.equal(Number(uno(`select count(*) from public.caja_movimientos where orden_id = '${r.uid}' and tipo = 'ingreso'`)), 1, JSON.stringify(r));
      assert.equal(invariantes(), "[]");
    });

    test("SESIÓN VENCIDA (401) al mandar la venta → no se pierde: queda en cola y entra una vez al renovar", async () => {
      sembrar(); await d.eval(() => syncMotor.pullTodo());
      fallar({ ruta: /\/rpc\/registrar_venta_v2$/, estado: 401, veces: 2, cuerpo: { code: "PGRST301", message: "JWT expired" } });
      await d.eval(() => { window.__toasts = []; return true; });
      const r = await venta(d);
      const cola = await d.eval(async () => (await syncBd.outbox.todos()).map((o) => o.estado));
      sinFallos();
      assert.ok(!cola.includes("rejected"), `una sesión vencida no debe rechazar la venta: ${JSON.stringify({ r, cola })}`);
      const aviso = await d.eval(() => window.__toasts.slice());
      assert.ok(aviso.some((t) => /sesión caducó/.test(t)), `se avisa que la sesión caducó: ${JSON.stringify(aviso)}`);
      await d.eval(() => { syncMotor.reanudar(); return true; });   // = volver a iniciar sesión
      assert.ok(await d.eval(() => window.__esperarCola(40000), null, { plazoMs: 60000 }), "la cola no se vació tras volver a entrar");
      assert.equal(ventasNube(), 1); assert.equal(stock(), 8); assert.equal(invariantes(), "[]");
    });
  });
}
