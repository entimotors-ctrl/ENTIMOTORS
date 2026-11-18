// 3.17.0 · COMPATIBILIDAD · un Taller 3.16.1 (lo publicado hoy, faee512) contra una base CON sync-17a (la ventana de publicación:
// la SQL va antes que los clientes). Con su propio código: venta del TPV, cobrar una orden con «Finalizar trabajo», anularla (PIN del
// propietario por el api-server local) y bajar la caja. Todo OK e invariantes [] y [].
//   SYNC_NAVEGADORES=chromium node --test --test-concurrency=1 pruebas/sync/browser/b17-cliente-3161-con-17a.test.mjs
//   B17_BASE=<carpeta con taller-demo/ de otra versión> sirve esa en vez de extraer faee512.
import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { iniciarPila, PERFILES, CLAVE_CUENTA_PRUEBA } from "./lib/pila.mjs";
import { abrirDispositivo, NAVEGADORES } from "./lib/dispositivo.mjs";
import { iniciarApi, llamar, API_URL } from "./lib/api-local.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ANTERIOR = { version: "3.16.1", commit: "faee512a4ef639976d87a7db4f5c345f4e2e6f6d" };
const NAVS = (process.env.SYNC_NAVEGADORES || "chromium").split(",").filter((n) => NAVEGADORES[n]);
const PIN = "582916";
const U = (k) => `00000000-0000-4000-9000-${String(k).padStart(12, "0")}`;
const INV = U(31601), CLI = U(31602), MOTO = U(31603), ORD = U(31604);

let pila, base, tmp;
before(async () => {
  if (process.env.B17_BASE) base = path.join(process.env.B17_BASE, "taller-demo");
  else {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "b17-3161-"));
    const a = spawnSync("sh", ["-c", `git -C "${RAIZ}" archive ${ANTERIOR.commit} taller-demo | tar -x -C "${tmp}"`], { encoding: "utf8" });
    if (a.status !== 0) throw new Error(`no se pudo extraer ${ANTERIOR.version}: ${a.stderr}`);
    base = path.join(tmp, "taller-demo");
  }
  assert.ok(fs.readFileSync(path.join(base, "sw.js"), "utf8").includes(process.env.B17_BASE ? "CACHE_NAME" : `entimotors-v${ANTERIOR.version}`));
  pila = await iniciarPila();   // la cadena completa, con 17a-parte-b (lib/pila.mjs · FASES)
  assert.equal(pila.sql("select count(*) from public.sync_fases where fase = '17a'").trim(), "1", "la base tiene 17a");
  // la verificación de PUBLICACION.md tras aplicar 17a (si una 15x se volviera a correr después, alguna saldría f)
  assert.equal(pila.sql(`SELECT public.sync_accion_destructiva('reabrir_orden') AS reabrir_con_pin,
    EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'caja_un_ingreso_por_orden_cobro') AS indice_por_cobro,
    NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'caja_un_ingreso_por_orden') AS sin_indice_viejo`).trim(), "t|t|t");
});
after(async () => { await pila?.detener(); if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

const uno = (q) => pila.sql(q).trim();

for (const nav of NAVS) {
  describe(`Taller ${ANTERIOR.version} contra una base con 17a · ${nav}`, () => {
    let api, d;
    after(async () => { await d?.cerrar(); await api?.detener(); });

    test("venta, cobrar una orden, anularla con PIN y bajar la caja: todo OK e invariantes []", async () => {
      pila.limpiar();
      pila.sql(`insert into public.inventario (id, nombre, precio_venta, costo_compra) values ('${INV}', 'Filtro 3161', 100, 60);
        insert into public.inventario_movimientos (inventario_id, tipo, cantidad) values ('${INV}', 'apertura', 5);
        insert into public.clientes (id, nombre, telefono) values ('${CLI}', 'Cliente 3161', '99993161');
        insert into public.motos (id, cliente_id, marca, modelo, placa) values ('${MOTO}', '${CLI}', 'Honda', 'XR150', 'C-3161');
        insert into public.ordenes (id, cliente_id, moto_id, estado, falla, entregado_en) values ('${ORD}', '${CLI}', '${MOTO}', 'entregado', 'compat 3.16.1', now() - interval '5 minutes');
        insert into public.orden_items (orden_id, nombre, cantidad, precio, tipo) values ('${ORD}', 'Mano de obra', 1, 400, 'mano_obra');`);
      d = await abrirDispositivo({ navegador: nav, nombre: `b17-3161-${nav}`, pagina: "index.html", real: true, apiUrl: API_URL, raiz: base });
      api = await iniciarApi(pila, { origenes: [d.origen] });
      pila.sql("set session_replication_role = replica; truncate public.admin_pin, public.admin_pin_intentos; reset session_replication_role;", { tolerar: true });
      const rp = await llamar(pila, api, "PUT", "/api/admin/pin", { sub: PERFILES.admin, cuerpo: { pin_nuevo: PIN, clave_cuenta: CLAVE_CUENTA_PRUEBA } });
      assert.equal(rp.status, 200, JSON.stringify(rp.datos));

      const r = await d.eval(async (a) => {
        window.__toasts = []; window.toast = (m) => window.__toasts.push(String(m));
        window.abrirVentanaImpresion = () => null;
        window.SupabaseCliente.sesion = () => ({ access_token: a.token });
        window.SupabaseCliente.estado = () => ({ activo: true, conSesion: true, usuario: "admin@example.test" });
        window.SupabaseCliente.refrescarSesion = async () => ({ ok: true });
        currentUser = { uid: a.id, nombre: "admin", rol: "admin", origen: "supabase", activo: true, perfilId: null, user: null };
        await prepararModoNube({ rol: "admin", origen: "supabase", activo: true, uid: a.id, perfilId: null });
        await syncMotor.pullTodo();
        document.getElementById("shell").classList.add("active");
        const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
        const activo = (id) => document.getElementById(id)?.classList.contains("active");
        const esperar = async (f, ms = 20000) => { const h = Date.now() + ms; while (Date.now() < h) { if (await f()) return true; await dormir(50); } return false; };
        const out = { version: document.querySelector('script[src*="app.js"]')?.getAttribute("src") || null };

        // 1) venta del TPV (su propia registrarVentaRapida: registrar_venta_v2 con la firma de 3.16.1)
        const rep = (await DB.getAll("inventario")).find((x) => x.uid === a.inv);
        const v = await registrarVentaRapida({ items: [{ inventarioId: rep.id, nombre: rep.nombre, cantidad: 2, precio: 100 }], metodoPago: "efectivo", efectivoRecibido: 200 });
        out.venta = v.estado;

        // 2) cobrar la orden con el botón REAL «Finalizar trabajo»
        const o = (await DB.getAll("ordenes")).find((x) => x.uid === a.ord);
        window.__toasts = [];
        await updateOrder(o.id, (x) => { x.tipoCobro = "contado"; x.abonoInicial = 0; });
        await openOrder(o.id);
        document.getElementById("btnAvanzar").click();
        await esperar(() => window.__toasts.some((t) => /finalizado|No se finalizó/.test(t)));
        out.finalizar = window.__toasts.slice();

        // 3) anularla (cobrada → destructiva: motivo, devolver stock, PIN del propietario)
        await syncMotor.pullTodo();
        window.__toasts = [];
        const p = anularOrdenNube(o.id);
        if (await esperar(() => activo("modalPrompt"), 8000)) { document.getElementById("promptInput").value = "Prueba de compatibilidad 3.16.1"; document.getElementById("btnPromptAceptar").click(); }
        if (await esperar(() => activo("modalConfirm"), 8000)) document.getElementById("btnConfirmAceptar").click();
        out.pin = await esperar(() => activo("modalPinAutorizar"), 10000);
        if (out.pin) { document.getElementById("pinAutorizarInput").value = a.pin; document.getElementById("btnPinAutorizarOk").click(); }
        await Promise.race([p, dormir(30000)]);
        out.anular = window.__toasts.slice();

        // 4) bajar la caja
        const c = await syncMotor.pull("caja_movimientos");
        out.pullCaja = !!(c && c.ok);
        out.caja = (await DB.getAll("caja_movimientos")).map((m) => `${m.tipo}:${Math.round(m.monto)}`).sort();
        out.cola = (await syncBd.outbox.todos()).map((x) => `${x.rpc || x.entidad}:${x.estado}`);
        return out;
      }, { token: pila.jwt(PERFILES.admin, { segundos: 3600 }), id: PERFILES.admin, inv: INV, ord: ORD, pin: PIN }, { plazoMs: 120000 });

      console.log(`COMPAT_3161_17A ${nav} ${JSON.stringify(r)}`);
      assert.equal(r.venta, "ok");
      assert.ok(r.finalizar.some((t) => /Trabajo finalizado · total L\. 400\.00/.test(t)), JSON.stringify(r.finalizar));
      assert.equal(r.pin, true, "la anulación de una orden cobrada pide el PIN del propietario");
      assert.ok(r.anular.some((t) => /Orden anulada/.test(t)), JSON.stringify(r.anular));
      assert.equal(r.pullCaja, true);
      assert.deepEqual(r.cola, [], "nada quedó en la cola");
      assert.equal(uno(`select count(*) from public.ventas where total = 200`), "1");
      assert.equal(uno(`select anulada || '|' || (anulada_en is not null) from public.ordenes where id = '${ORD}'`), "true|true");
      assert.equal(uno(`select cantidad::int from public.inventario where id = '${INV}'`), "3");
      assert.equal(uno(`select public.verificar_invariantes()::text || '|' || public.finanzas_invariantes()::text`), "[]|[]");
    });
  });
}
