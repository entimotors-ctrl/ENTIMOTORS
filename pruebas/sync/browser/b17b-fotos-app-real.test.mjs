// 3.17.1 · FOTOS DEL TALLER EN LA NUBE (avance y presupuesto) subir las guardadas en el teléfono y foto del trabajo rápido · APP REAL, Storage real.
//   SYNC_NAVEGADORES=chromium node --test --test-concurrency=1 pruebas/sync/browser/b17b-fotos-app-real.test.mjs
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { iniciarPila, PERFILES } from "./lib/pila.mjs";
import { abrirDispositivo, NAVEGADORES } from "./lib/dispositivo.mjs";

const NAVS = (process.env.SYNC_NAVEGADORES || "chromium,firefox").split(",").filter((n) => NAVEGADORES[n]);
let pila, orden;
before(async () => { pila = await iniciarPila({ realtime: true, storage: true }); });
after(async () => { await pila?.detener(); });
beforeEach(() => {
  pila.limpiar();
  orden = crypto.randomUUID(); const c = crypto.randomUUID(), m = crypto.randomUUID();
  pila.sql(`insert into public.clientes (id, nombre, telefono) values ('${c}', 'Cliente fotos', '99990000'); insert into public.motos (id, cliente_id, marca, modelo, placa) values ('${m}', '${c}', 'Honda', 'CB', 'FT-1');
    insert into public.ordenes (id, cliente_id, moto_id, estado, falla, origen_trabajo) values ('${orden}', '${c}', '${m}', 'presupuesto', 'No frena', 'taller');`);
});
const lista = (col) => JSON.parse(pila.sql(`select coalesce(${col}, '[]'::jsonb)::text from public.ordenes where id = '${orden}'`).trim());
const hasta = async (f, ms = 20000) => { const h = Date.now() + ms; while (Date.now() < h) { if (await f()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };

let n = 0;
async function taller(nav, rol) { return abrir(nav, rol); }
const mitrabajo = (nav) => abrir(nav, "mecanico");
async function abrir(nav, rol) {
  const d = await abrirDispositivo({ navegador: nav, nombre: `17b-fotos-${rol}-${nav}-${++n}`, pagina: "index.html", real: true, producto: rol === "mecanico" ? "mecanico" : null });
  await d.eval(async (a) => {
    window.__toasts = []; window.toast = (m) => window.__toasts.push(String(m));
    window.__real = window.fetch.bind(window); window.__sinRed = false;
    window.fetch = (u, i) => (window.__sinRed && String(u && u.url ? u.url : u).indexOf(window.ENTIMOTORS_SUPABASE.url) === 0 ? Promise.reject(new TypeError("Failed to fetch")) : window.__real(u, i));
    window.SupabaseCliente.sesion = () => ({ access_token: a.token });
    window.SupabaseCliente.estado = () => ({ activo: true, conSesion: true, usuario: "x@example.test" });
    window.SupabaseCliente.refrescarSesion = async () => ({ ok: true });
    currentUser = { uid: a.id, nombre: a.rol, rol: a.rol, origen: "supabase", activo: true, perfilId: a.rol === "mecanico" ? a.id : null, user: null };
    await prepararModoNube({ rol: a.rol, origen: "supabase", activo: true, uid: a.id, perfilId: a.rol === "mecanico" ? a.id : null });
    await syncMotor.pullTodo();
    document.getElementById("shell").classList.add("active");
    window.__esperar = async (f, ms = 20000) => { const h = Date.now() + ms; while (Date.now() < h) { if (await f()) return true; await new Promise((r) => setTimeout(r, 60)); } return false; };
    window.__jpg = async (color) => {
      const cv = document.createElement("canvas"); cv.width = 320; cv.height = 240; const x = cv.getContext("2d"); x.fillStyle = color; x.fillRect(0, 0, 320, 240);
      return new File([await new Promise((ok) => cv.toBlob(ok, "image/jpeg", 0.9))], "f.jpg", { type: "image/jpeg" });
    };
    window.__elegir = async (input, color) => { const dt = new DataTransfer(); dt.items.add(await window.__jpg(color)); const i = document.getElementById(input); i.files = dt.files; i.dispatchEvent(new Event("change")); };
    window.__cargadas = (sel) => [...document.querySelectorAll(sel)].filter((i) => i.complete && i.naturalWidth > 0).length;
    const loc = (await DB.getAll("ordenes"))[0]; if (loc) { await openOrder(loc.id); window.__id = loc.id; }
    return true;
  }, { token: pila.jwt(PERFILES[rol]), id: PERFILES[rol], rol }, { plazoMs: 60000 });
  return d;
}

for (const nav of NAVS) {
  test(`foto de avance y de presupuesto: se ven al momento, suben y el otro Taller las ve sin recargar · ${nav}`, async () => {
    const a = await taller(nav, "admin"), b = await taller(nav, "cajero");
    try {
      const ra = await a.eval(async () => {
        await __elegir("inputFotos", "#c00");
        const alMomento = await __esperar(() => __cargadas("#detalleFotos img[data-foto-nube]") === 1);
        await __elegir("inputFotosPresupuesto", "#0c0");
        const presu = await __esperar(() => __cargadas("#presupuestoFotos img[data-foto-ruta]") === 1);
        const limpia = await __esperar(async () => !document.querySelector("#detalleFotos .foto-subiendo") && !(await syncBd.blobs.todos()).length);
        const o = await DB.get("ordenes", __id);
        return { alMomento, presu, limpia, base64: JSON.stringify([o.fotos, o.fotosPresupuesto]).includes("data:"), envio: fotosDeLaOrden(o).length, presuNuevas: fotosPresupuestoNuevas(o).length };
      }, null, { plazoMs: 90000 });
      assert.deepEqual(ra, { alMomento: true, presu: true, limpia: true, base64: false, envio: 1, presuNuevas: 1 });
      assert.ok(await hasta(() => lista("fotos").length === 1 && lista("fotos_presupuesto").length === 1), "ligadas en la nube, cada una en su lista");
      const rb = await b.eval(async () => ({
        avance: await __esperar(() => __cargadas("#detalleFotos img[data-foto-nube]") === 1, 30000),
        presu: await __esperar(() => __cargadas("#presupuestoFotos img[data-foto-ruta]") === 1, 30000),
        quitar: document.querySelectorAll("[data-quitar-foto-nube]").length,
      }), null, { plazoMs: 90000 });
      assert.deepEqual(rb, { avance: true, presu: true, quitar: 0 }, "el cajero las ve y no puede quitarlas");
      // el administrador quita la del presupuesto → desaparece en los dos y no toca la de avance
      await a.eval(async () => { window.showConfirm = async () => true; document.querySelector("#presupuestoFotos [data-quitar-foto-nube]").click(); return __esperar(() => !document.querySelector("#presupuestoFotos img")); }, null, { plazoMs: 40000 });
      assert.ok(await hasta(() => lista("fotos_presupuesto").length === 0), "quitada en la nube"); assert.equal(lista("fotos").length, 1);
      assert.equal(await b.eval(() => __esperar(() => !document.querySelector("#presupuestoFotos img"), 30000), null, { plazoMs: 60000 }), true, "y en el otro dispositivo");
    } finally { await a.cerrar(); await b.cerrar(); }
  });

  test(`sin señal: la foto se ve con «Subiendo…» y sube sola al volver la red · ${nav}`, async () => {
    const a = await taller(nav, "admin");
    try {
      const r = await a.eval(async () => {
        window.__sinRed = true;
        await __elegir("inputFotos", "#00c");
        const visible = await __esperar(() => __cargadas("#detalleFotos img[data-foto-nube]") === 1 && !!document.querySelector("#detalleFotos .foto-subiendo"));
        await openOrder(__id);   // reabrir la orden sin señal la sigue mostrando
        const sigue = __cargadas("#detalleFotos img") >= 0 && !!document.querySelector("#detalleFotos .foto-subiendo");
        await flushFotosPendientes();
        window.__sinRed = false;
        for (const b of await syncBd.blobs.todos()) await syncBd.transaccion(["blobs"], "readwrite", (t) => t.put("blobs", { ...b, siguiente_en: 0 }));   // no esperar el reintento
        window.dispatchEvent(new Event("online"));
        const subio = await __esperar(async () => !(await syncBd.blobs.todos()).length && !document.querySelector("#detalleFotos .foto-subiendo"));
        return { visible, sigue, subio };
      }, null, { plazoMs: 90000 });
      assert.deepEqual(r, { visible: true, sigue: true, subio: true });
      assert.ok(await hasta(() => lista("fotos").length === 1));
    } finally { await a.cerrar(); }
  });

  test(`subir las fotos del teléfono, tocando dos veces: cada una UNA vez, y la copia local se va solo al confirmarse · ${nav}`, async () => {
    const a = await taller(nav, "admin"), b = await taller(nav, "cajero");
    try {
      const r = await a.eval(async () => {
        const url = async (c) => fileToDataUrl(await __jpg(c));
        const f1 = await url("#111"), f2 = await url("#c0c"), p1 = await url("#cc0");
        await updateOrder(__id, (x) => { x.fotos = [f1, f2]; x.fotosPresupuesto = [p1]; });
        const o0 = await DB.get("ordenes", __id);
        FotosAvance.guardar(llaveFotosAvance(o0), [FotosAvance.claveFoto(f1)]);   // f1 ya se le mandó al cliente
        window.showConfirm = async () => true;
        showView("ajustes"); await pintarFotosLocales();
        const btn = document.getElementById("btnSubirFotosLocales");
        await __esperar(() => /\(3\)/.test(btn.textContent));
        const texto = btn.textContent, visible = document.getElementById("cardFotosLocales").style.display !== "none";
        btn.click(); btn.click(); subirFotosLocales();   // dos toques y además una segunda pasada a la vez
        const listo = await __esperar(async () => { const o = await DB.get("ordenes", __id); return !o.fotos.length && !o.fotosPresupuesto.length && document.getElementById("cardFotosLocales").style.display === "none"; }, 45000);
        await subirFotosLocales();
        const o = await DB.get("ordenes", __id);
        return { texto, visible, listo, porEnviar: FotosAvance.pendientes(fotosDeLaOrden(o), FotosAvance.enviadasDe(llaveFotosAvance(o))).length, toasts: window.__toasts };
      }, null, { plazoMs: 120000 });
      assert.equal(r.texto, "Subir a la nube las fotos de este teléfono (3)"); assert.equal(r.visible, true);
      assert.equal(r.listo, true, JSON.stringify(r));
      assert.equal(r.porEnviar, 1, "la que ya se envió al cliente sigue marcada como enviada");
      assert.equal(lista("fotos").length, 2, "cada foto una sola vez"); assert.equal(lista("fotos_presupuesto").length, 1);
      assert.equal(pila.sql(`select count(*) from storage.objects where bucket_id = 'entimotors-taller' and name like 'ordenes/${orden}/%'`).trim(), "3");
      assert.equal(await b.eval(() => __esperar(() => __cargadas("#detalleFotos img[data-foto-nube]") === 2 && __cargadas("#presupuestoFotos img[data-foto-ruta]") === 1, 30000), null, { plazoMs: 60000 }), true, "el otro Taller las ve");
    } finally { await a.cerrar(); await b.cerrar(); }
  });

  test(`si se corta a la mitad, la foto sigue en el teléfono y repetir no la duplica · ${nav}`, async () => {
    const a = await taller(nav, "admin");
    try {
      const r = await a.eval(async () => {
        const f1 = await fileToDataUrl(await __jpg("#123")); await updateOrder(__id, (x) => { x.fotos = [f1]; });
        window.__sinRed = true; await subirFotosLocales();
        const conservada = (await DB.get("ordenes", __id)).fotos.length, dobles = fotosDeLaOrden(await DB.get("ordenes", __id)).length;
        window.__sinRed = false;
        for (const b of await syncBd.blobs.todos()) await syncBd.transaccion(["blobs"], "readwrite", (t) => t.put("blobs", { ...b, siguiente_en: 0 }));
        await subirFotosLocales();
        const ida = await __esperar(async () => !(await DB.get("ordenes", __id)).fotos.length);
        return { conservada, dobles, ida };
      }, null, { plazoMs: 90000 });
      assert.deepEqual(r, { conservada: 1, dobles: 1, ida: true });
      assert.equal(lista("fotos").length, 1);
    } finally { await a.cerrar(); }
  });

  test(`la lista de órdenes muestra la miniatura de la nube y la foto se abre en grande · ${nav}`, async () => {
    const a = await taller(nav, "admin");
    try {
      const r = await a.eval(async () => {
        await __elegir("inputFotos", "#c60"); await __esperar(async () => !(await syncBd.blobs.todos()).length && __cargadas("#detalleFotos img") === 1);
        document.querySelector("#detalleFotos img").click();
        const grande = document.getElementById("modalFoto").classList.contains("active"); document.getElementById("btnCerrarFoto").click();
        showView("ordenes"); await renderOrdersList();
        const mini = await __esperar(() => __cargadas("img.order-thumb") === 1);
        return { grande, cerrada: !document.getElementById("modalFoto").classList.contains("active"), mini };
      }, null, { plazoMs: 90000 });
      assert.deepEqual(r, { grande: true, cerrada: true, mini: true });
    } finally { await a.cerrar(); }
  });

  const anotar = (d, conFoto, descripcion) => d.eval(async (a) => {
    await renderMiTrabajo(); document.getElementById("btnTrabajoRapido").click();
    document.getElementById("trabajoRapidoDescripcion").value = a.descripcion; document.getElementById("trabajoRapidoPrecio").value = "250";
    if (a.conFoto) { await __elegir("trabajoRapidoFoto", "#0aa"); await __esperar(() => __cargadas("#trabajoRapidoFotoVista img") === 1); }
    const vista = document.getElementById("trabajoRapidoFotoVista").style.display !== "none";
    document.getElementById("btnGuardarTrabajoRapido").click();
    const cerro = await __esperar(() => !document.getElementById("modalTrabajoRapido").classList.contains("active"));
    return { vista, cerro, error: document.getElementById("trabajoRapidoError").textContent };
  }, { conFoto, descripcion }, { plazoMs: 60000 });
  const fotoDe = (desc) => pila.sql(`select coalesce(foto_path, '') from public.trabajos_rapidos where descripcion = '${desc}'`).trim();

  test(`trabajo rápido con foto: el dueño la ve en «Por confirmar», la abre, y confirmado la conserva; sin foto, como siempre · ${nav}`, async () => {
    const m = await mitrabajo(nav), a = await taller(nav, "admin");
    try {
      assert.deepEqual(await anotar(m, true, "Parche con foto"), { vista: true, cerro: true, error: "" });
      assert.ok(await hasta(() => fotoDe("Parche con foto") !== ""), "foto ligada al trabajo");
      assert.deepEqual(await anotar(m, false, "Sin foto"), { vista: false, cerro: true, error: "" }, "la foto anterior no se queda pegada en el siguiente trabajo");
      assert.ok(await hasta(() => pila.sql("select count(*) from public.trabajos_rapidos").trim() === "2"));
      const r = await a.eval(async () => {
        await syncMotor.pull("trabajos_rapidos"); showView("finanzas"); await renderTrabajosFinanzas();
        const mini = await __esperar(() => __cargadas("#finTrabajosPorConfirmar img[data-ver-foto]") === 1);
        document.querySelector("#finTrabajosPorConfirmar img[data-ver-foto]").click();
        const grande = document.getElementById("modalFoto").classList.contains("active"); document.getElementById("btnCerrarFoto").click();
        const tarjetas = document.querySelectorAll("#finTrabajosPorConfirmar [data-trabajo-confirmar]").length, fotos = document.querySelectorAll("#finTrabajosPorConfirmar img").length;
        [...document.querySelectorAll("#finTrabajosPorConfirmar [data-trabajo-confirmar]")].find((t) => /Parche/.test(t.textContent)).querySelector("[data-recibi]").click();
        return { mini, grande, tarjetas, fotos };
      }, null, { plazoMs: 60000 });
      assert.deepEqual(r, { mini: true, grande: true, tarjetas: 2, fotos: 1 });
      assert.ok(await hasta(() => pila.sql("select estado from public.trabajos_rapidos where descripcion = 'Parche con foto'").trim() === "confirmado"));
      assert.notEqual(fotoDe("Parche con foto"), "", "confirmado, conserva su foto");
    } finally { await m.cerrar(); await a.cerrar(); }
  });

  test(`trabajo rápido con foto SIN señal: primero sube el trabajo y después la foto; nada queda rechazado · ${nav}`, async () => {
    const m = await mitrabajo(nav);
    try {
      await m.eval(() => { window.__sinRed = true; return true; });
      assert.equal((await anotar(m, true, "Sin red")).cerro, true);
      const antes = await m.eval(async () => { await flushFotosPendientes(); return { blobs: (await syncBd.blobs.todos()).map((b) => b.estado), ops: (await syncBd.outbox.todos()).map((o) => o.rpc) }; }, null, { plazoMs: 60000 });
      assert.deepEqual(antes, { blobs: ["pendiente"], ops: ["registrar_trabajo_rapido"] });
      const r = await m.eval(async () => {
        window.__sinRed = false;
        for (const o of await syncBd.outbox.todos()) await syncBd.outbox.actualizar(o.seq, { siguiente_en: 0 });
        window.dispatchEvent(new Event("online"));
        const listo = await __esperar(async () => !(await syncBd.blobs.todos()).length && !(await syncBd.outbox.todos()).length, 40000);
        return { listo, rechazadas: (await SyncFotos.rechazadas(syncBd)).length };
      }, null, { plazoMs: 70000 });
      assert.deepEqual(r, { listo: true, rechazadas: 0 });
      assert.notEqual(fotoDe("Sin red"), "");
    } finally { await m.cerrar(); }
  });
}
