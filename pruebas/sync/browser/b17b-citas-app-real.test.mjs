// 3.17.1 · CITAS DEL MECÁNICO · APP REAL (index.html + app.js reales; Postgres + PostgREST reales con sync-17b).
//   · M1 agenda en Mi Trabajo «para mí» → la nube la tiene (origen mecanico) → el Taller la marca «Agendada por Mec Uno» → M2 la ve en
//     «Agenda del taller» SIN teléfono y sin botones → M1 la mueve y M2 ve la hora nueva.
//   · Review Focus: el dueño le da a M1 una cita a las 10:00 mientras M1, sin red, se agenda a las 10:00 → al volver la red la de M1 queda
//     rechazada A LA VISTA («Ese horario ya está ocupado») con «Elegir otra hora», que reabre el formulario con sus datos.
//   SYNC_NAVEGADORES=chromium node --test --test-concurrency=1 pruebas/sync/browser/b17b-citas-app-real.test.mjs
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
  const d = await abrirDispositivo({ navegador: nav, nombre: `17b-citas-${rol}-${nav}-${++n}`, pagina: "index.html", real: true, producto });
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
/* Usa la pantalla REAL de Mi Trabajo: «＋ Agendar», llena el formulario y guarda. */
const agendar = (d, c) => d.eval(async (a) => {
  window.__toasts = [];
  await renderMiTrabajo();
  const visible = document.getElementById("btnAgendarCitaMec").style.display !== "none";
  document.getElementById("btnAgendarCitaMec").click();
  document.getElementById("citaMecFecha").value = a.fecha;
  document.getElementById("citaMecHora").value = a.hora;
  document.getElementById("citaMecNombre").value = a.nombre;
  document.getElementById("citaMecTelefono").value = a.telefono || "";
  document.getElementById("citaMecMotivo").value = a.motivo;
  document.querySelector(`#citaMecPara [data-para="${a.para || "mi"}"]`).click();
  document.getElementById("btnGuardarCitaMec").click();
  for (let i = 0; i < 100 && !window.__toasts.length && !document.getElementById("citaMecError").textContent; i++) await new Promise((r) => setTimeout(r, 100));
  return { visible, error: document.getElementById("citaMecError").textContent, toasts: window.__toasts.slice() };
}, c);
const tarjetas = (d, filtro) => d.eval(async (f) => {
  await syncMotor.pull("citas");
  document.querySelector(`#miCitasFiltro [data-filtro="${f}"]`).click();
  await renderMiTrabajo();
  return [...document.querySelectorAll("#miTrabajoCitas [data-cita-mec]")].map((e) => ({
    texto: e.innerText.replace(/\s+/g, " ").trim(), botones: [...e.querySelectorAll("button")].map((b) => b.textContent.trim()) }));
}, filtro);

for (const nav of NAVS) {
  describe(`3.17.1 · citas del mecánico · ${nav}`, () => {
    const abiertos = [];
    const abrirD = async (rol, o) => { const d = await abrir(nav, rol, o); abiertos.push(d); return d; };
    afterEach(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });

    test("M1 agenda para sí → Taller «Agendada por Mec Uno» → M2 la ve sin teléfono ni botones → M1 la mueve y M2 ve la hora nueva", async () => {
      pila.limpiar();
      const MANANA = dia(1), PASADO = dia(2);
      const m1 = await abrirD("mecanico", { producto: "mecanico" });
      const r = await agendar(m1, { fecha: MANANA, hora: "10:00", nombre: "Ana <b>Pérez</b>", telefono: "9911-2233", motivo: "Cambio de aceite" });
      assert.equal(r.visible, true); assert.equal(r.error, ""); assert.ok(r.toasts.some((t) => /Cita agendada|se envía sola/.test(t)), JSON.stringify(r.toasts));
      assert.ok(await m1.eval(() => window.__esperarCola(20000)));
      assert.equal(uno(`select origen || '|' || mecanico_id || '|' || hora || '|' || nombre_tmp from public.citas`), `mecanico|${PERFILES.mecanico}|10:00|Ana <b>Pérez</b>`);
      const mias = await tarjetas(m1, "mias");
      assert.equal(mias.length, 1); assert.match(mias[0].texto, /10:00 · Ana <b>Pérez<\/b> Tú Cambio de aceite 9911-2233/);
      assert.deepEqual(mias[0].botones, ["Mover", "Cancelar"]);

      const t = await abrirD("admin");
      const enTaller = await t.eval(async () => {
        await syncMotor.pull("citas"); nombrePerfilCita(null); await new Promise((r) => setTimeout(r, 800));
        document.querySelector('[data-view="citas"]')?.click(); await renderCitasList();
        return document.getElementById("citasList").innerText;
      });
      assert.match(enTaller, /Agendada por Mec Uno/);

      const m2 = await abrirD("mecanico2", { producto: "mecanico" });
      const ag = await tarjetas(m2, "taller");
      assert.equal(ag.length, 1); assert.match(ag[0].texto, /10:00 · Ana <b>Pérez<\/b> Mec Uno Cambio de aceite/);
      assert.doesNotMatch(ag[0].texto, /9911/, "el teléfono de una cita ajena no baja"); assert.deepEqual(ag[0].botones, []);
      assert.equal((await tarjetas(m2, "mias")).length, 0);
      assert.equal(await m2.eval(() => document.querySelectorAll("#miTrabajoCitas b b").length), 0, "nada se interpretó como HTML");

      await m1.eval(async (f) => {
        const c = (await DB.getAll("citas"))[0];
        abrirCitaMec(c);
        document.getElementById("citaMecFecha").value = f; document.getElementById("citaMecHora").value = "11:30";
        document.getElementById("btnGuardarCitaMec").click(); await new Promise((r) => setTimeout(r, 400));
      }, PASADO);
      const pend = await m1.eval(async () => { await renderMiTrabajo(); return document.getElementById("miTrabajoCitas").innerText; });
      assert.match(pend, /Moviendo a .* 11:30 · pendiente de envío|10:00|11:30/);
      assert.ok(await m1.eval(() => window.__esperarCola(20000)));
      assert.equal(uno(`select fecha::text || ' ' || hora || ' ' || jsonb_array_length(reprogramaciones) from public.citas`), `${PASADO} 11:30 1`);
      const ag2 = await tarjetas(m2, "taller");
      assert.match(ag2[0].texto, /^11:30 · /);
    });

    test("Review Focus: sin red M1 se agenda a una hora que el dueño ya le dio → al volver la red queda rechazada a la vista con «Elegir otra hora»", async () => {
      pila.limpiar();
      const MANANA = dia(1), PASADO = dia(2);
      const m1 = await abrirD("mecanico", { producto: "mecanico" });
      await m1.eval(() => { window.__sinRed = true; });
      const r = await agendar(m1, { fecha: MANANA, hora: "10:00", nombre: "Luis", motivo: "Frenos" });
      assert.equal(r.error, "");   // el aviso depende de navigator.onLine (aquí sigue «en línea»): lo que cuenta es que quede pendiente
      const pend = await m1.eval(async () => { await renderMiTrabajo(); return document.getElementById("miTrabajoCitas").innerText; });
      assert.match(pend, /pendiente de envío/);
      pila.sql(`insert into public.citas (nombre_tmp, fecha, hora, motivo, origen, mecanico, mecanico_id) values ('Del dueño', '${MANANA}', '10:00', 'Revisión', 'interna', 'Mec Uno', '${PERFILES.mecanico}')`);
      await m1.eval(() => { window.__sinRed = false; });
      assert.ok(await m1.eval(() => window.__esperarCola(20000)));
      assert.equal(uno("select count(*) from public.citas where origen = 'mecanico'"), "0");
      const c = await m1.eval(async () => {
        await renderMiTrabajo();
        const card = [...document.querySelectorAll("#miTrabajoCitas [data-cita-mec]")].find((e) => /Luis/.test(e.innerText));
        return card ? { texto: card.innerText.replace(/\s+/g, " "), botones: [...card.querySelectorAll("button")].map((b) => b.textContent.trim()) } : null;
      });
      assert.ok(c, "la cita rechazada sigue a la vista");
      assert.match(c.texto, /No se agendó: Ese horario ya está ocupado/);
      assert.deepEqual(c.botones, ["Elegir otra hora", "Quitar"]);
      const form = await m1.eval(async () => {
        document.querySelector("#miTrabajoCitas [data-cita-otra-hora]").click();
        await new Promise((r) => setTimeout(r, 500));
        return { abierto: document.getElementById("modalCitaMec").classList.contains("active"), nombre: document.getElementById("citaMecNombre").value,
          motivo: document.getElementById("citaMecMotivo").value, rechazadas: (await syncBd.outbox.todos()).filter((o) => o.estado === "rejected").length };
      });
      assert.deepEqual(form, { abierto: true, nombre: "Luis", motivo: "Frenos", rechazadas: 0 });
    });
  });
}
