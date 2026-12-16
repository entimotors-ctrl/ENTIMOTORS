// 3.17.3 · PEDIDO 25 con la APP REAL contra PostgREST/Postgres reales: un kilometraje con decimales («15000.5») hacía que la nube rechazara
//   la MOTO (motos.km es entero); la orden quedaba «dependiendo de un registro que la nube rechazó» y todo lo que se le agregaba también
//   («No se agregó: depende de un registro…»). Ahora el km sube entero, y lo que una versión anterior dejó detenido se reenvía corregido.
//   SYNC_NAVEGADORES=chromium node --experimental-websocket --test --test-concurrency=1 pruebas/sync/browser/b21-km-entero-3173-app-real.test.mjs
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
  const d = await abrirDispositivo({ navegador: nav, nombre: `b21-${rol}-${nav}-${++n}`, pagina: "index.html", real: true, producto: null });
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


// crea la orden con el formulario real, como el cajero en el iPhone (cliente nuevo)
const CREAR_ORDEN = async (a) => {
  const set = (id, v) => { document.getElementById(id).value = v; };
  set("ordenNombre", a.nombre); set("ordenTelefono", a.tel); set("ordenMarca", "Honda"); set("ordenModelo", "XR150");
  set("ordenPlaca", a.placa); set("ordenKm", a.km); set("ordenFalla", "frenos");
  window.__toasts = [];
  document.getElementById("btnCrearOrden").click();
  await window.__esperar(() => window.__toasts.includes("Orden creada"));
  return (await DB.getAll("ordenes")).find((o) => o.falla === "frenos" && o.uid);
};

for (const nav of NAVS) {
  describe(`3.17.3 · PEDIDO 25 · kilometraje entero · app real · ${nav}`, () => {
    const abiertos = [];
    const abrirD = async (rol) => { const d = await abrir(nav, rol); abiertos.push(d); return d; };
    afterEach(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });

    test("cajero: orden con cliente nuevo y km «15000.5» → moto (km 15001) y orden en la nube, y el repuesto manual se agrega", async () => {
      pila.limpiar();
      const d = await abrirD("cajero");
      const r = await d.eval(async (CREAR) => {
        const crear = new Function("return (" + CREAR + ")")();
        const o = await crear({ nombre: "Cliente b21", tel: "8095550101", placa: "B21-001", km: "15000.5" });
        const cola = await window.__esperarCola();
        const mala1 = await window.__colaMala();
        const ord = await DB.get("ordenes", o.id);
        let agregado = null;
        try { agregado = (await agregarItemOrdenNube(ord, { tipo: "repuesto_manual", nombre: "Pastillas de freno b21", cantidad: 2, precio: 70 })).estado; }
        catch (e) { agregado = "error: " + e.message; }
        return { cola, mala1, agregado, mala2: await window.__colaMala(), toasts: window.__toasts };
      }, CREAR_ORDEN.toString());
      assert.ok(r.cola, "la cola se vació");
      assert.deepEqual(r.mala1, [], "la nube no rechazó ni la moto ni la orden: " + JSON.stringify(r.toasts));
      assert.equal(r.agregado, "ok", "el repuesto manual se agregó");
      assert.deepEqual(r.mala2, []);
      assert.equal(uno(`select m.km || '|' || o.estado || '|' || (select string_agg(i.nombre || ' x' || i.cantidad::int || ' a ' || i.precio::int || ' ' || i.tipo, ',') from public.orden_items i where i.orden_id = o.id)
        from public.motos m join public.ordenes o on o.moto_id = m.id where m.placa = 'B21-001'`), "15001|recibido|Pastillas de freno b21 x2 a 70 repuesto_manual");
    });

    test("cajero: lo que la versión anterior dejó detenido (moto rechazada + orden «depende de…») se reenvía solo, corregido", async () => {
      pila.limpiar();
      const d = await abrirD("cajero");
      const r = await d.eval(async (CREAR) => {
        const crear = new Function("return (" + CREAR + ")")();
        // la versión anterior: el km subía tal cual (con decimales) y no había reparación
        const m = window.ENTIMOTORS_SYNC_MAPPERS.motos, aCloudBueno = m.aCloud, reparar = m.repararRechazada;
        m.aCloud = (l) => Object.assign(aCloudBueno(l), { km: l.km }); delete m.repararRechazada;
        // (el formulario de 3.17.3 ya redondea: se guarda como lo dejaba la versión anterior, con el km tal cual)
        const cli = await DB.save("clientes", { nombre: "Cliente b21 viejo", telefono: "8095550102" });
        const mo = await DB.save("motos", { clienteId: cli, marca: "Honda", modelo: "XR150", placa: "B21-002", km: 12345.6 });
        await DB.save("ordenes", { clienteId: cli, motoId: mo, estado: "recibido", falla: "frenos viejo", items: [], fotos: [], aprobacion: null,
          diagnostico: null, reparacionNotas: "", calidadChecklist: null, origenTrabajo: "taller", creadoEn: Date.now() });
        await window.__esperarCola();
        const antes = (await syncMotor.revision()).rechazadas.map((x) => x.entidad + ":" + x.tipo).sort();
        // llega la 3.17.3 (mappers con la reparación) y la app arranca: se reenvía corregido
        m.aCloud = aCloudBueno; m.repararRechazada = reparar;
        const rep = await syncMotor.repararRechazadas();
        const cola = await window.__esperarCola();
        return { antes, rep, cola, despues: (await syncMotor.revision()).total, mala: await window.__colaMala(), otraVez: await syncMotor.repararRechazadas() };
      }, CREAR_ORDEN.toString());
      assert.deepEqual(r.antes, ["motos:rechazada", "ordenes:dependencia"], "así quedó el iPhone del cliente");
      assert.equal(r.rep.reenviadas, 2, "la moto y la orden vuelven a la cola");
      assert.ok(r.cola); assert.deepEqual(r.mala, []); assert.equal(r.despues, 0, "«Por revisar» queda vacío");
      assert.equal(r.otraVez.reenviadas, 0, "idempotente");
      assert.equal(uno(`select m.km || '|' || count(o.id) from public.motos m left join public.ordenes o on o.moto_id = m.id where m.placa = 'B21-002' group by m.km`), "12346|1");
    });

    test("un rechazo que NO es de kilometraje no se reenvía: sigue en «Por revisar» y el aviso abre esa lista", async () => {
      pila.limpiar();
      const d = await abrirD("cajero");
      const r = await d.eval(async () => {
        const m = window.ENTIMOTORS_SYNC_MAPPERS.motos, aCloudBueno = m.aCloud;
        m.aCloud = (l) => Object.assign(aCloudBueno(l), { foto_path: "data:image/png;base64,AAAA" });   // otro dato roto (no es el km): la nube lo rechaza
        const cli = await DB.save("clientes", { nombre: "Cliente b21 otro", telefono: "8095550103" });
        await DB.save("motos", { clienteId: cli, marca: "Yamaha", modelo: "", placa: "B21-003", km: 5 });
        m.aCloud = aCloudBueno;
        let toastTocable = null;
        const toastReal = window.toast; window.toast = (msg, kind, alTocar) => { window.__toasts.push(String(msg)); if (alTocar) toastTocable = alTocar; };
        await window.__esperarCola();
        window.toast = toastReal;
        const rep = await syncMotor.repararRechazadas();
        if (toastTocable) toastTocable();
        await window.__esperar(() => document.getElementById("modalRevisionSync").classList.contains("active"), 5000);
        return { rep, total: (await syncMotor.revision()).total, abierto: document.getElementById("modalRevisionSync").classList.contains("active"),
          tocable: !!toastTocable, toasts: window.__toasts };
      });
      assert.equal(r.rep.reenviadas, 0);
      assert.equal(r.total, 1, "sigue para que la persona decida");
      assert.ok(r.tocable, "el aviso se puede tocar: " + JSON.stringify(r.toasts));
      assert.ok(r.abierto, "tocar el aviso abre «Por revisar»");
    });

    test("los campos de kilometraje piden teclado numérico sin decimales y la orden guarda el km entero", async () => {
      const d = await abrirD("admin");
      const r = await d.eval(() => ["inputKm", "ordenKm", "clienteKm", "editMotoKm"].map((id) => { const e = document.getElementById(id); return id + ":" + e.step + ":" + e.inputMode; }));
      assert.deepEqual(r, ["inputKm:1:numeric", "ordenKm:1:numeric", "clienteKm:1:numeric", "editMotoKm:1:numeric"]);
    });
  });
}
