// 3.17.2 · ENLACE PARA ESTABLECER LA CONTRASEÑA QUE NO SE GASTA CON LA VISTA PREVIA (producción, 2026-12-15).
// Caso real: el administrador creó un cajero, pegó el enlace en WhatsApp y la persona encontró «Enlace no válido o expirado». El
// enlace era el action_link de Supabase (GET /auth/v1/verify), que se canjea en cuanto ALGO lo abre: la vista previa lo gastó
// 9 s después de generarlo (auth.audit_log_entries: «login» sin cambio de contraseña).
// Aquí, contra GoTrue + api-server + PostgREST REALES de la pila local y el Taller de verdad (Chromium), con cuentas sintéticas:
//   · el action_link viejo SÍ se gasta con un simple GET (la causa, reproducida);
//   · el enlace nuevo (app + #type=recovery&token_hash=…) aguanta varias «vistas previas» y la persona pone su contraseña y entra.
//   SYNC_NAVEGADORES=chromium node --test --test-concurrency=1 pruebas/sync/browser/b17d-enlace-usuario-app-real.test.mjs
import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { iniciarPila, REST_URL } from "./lib/pila.mjs";
import { abrirDispositivo, NAVEGADORES } from "./lib/dispositivo.mjs";
import { iniciarApi, API_URL, llamar } from "./lib/api-local.mjs";

const NAVS = (process.env.SYNC_NAVEGADORES || "chromium").split(",").filter((n) => NAVEGADORES[n]);
let pila;
before(async () => { pila = await iniciarPila({ gotrue: true }); });
after(async () => { await pila?.detener(); });

const SRV = () => pila.jwt(undefined, { role: "service_role" });
async function gt(ruta, { m = "GET", tok, body, srv } = {}) {
  const r = await fetch(REST_URL + ruta, { method: m, headers: { apikey: "anon-sintetica", Authorization: `Bearer ${srv ? SRV() : tok}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* no JSON */ } return { s: r.status, j };
}
const correo = (tag) => `b17d-${tag}-${crypto.randomBytes(3).toString("hex")}@example.test`;
const tokenPendiente = (id) => pila.sql(`select coalesce(recovery_token, '') <> '' from auth.users where id = '${id}'`) === "t";
/** Lo que hace la vista previa de WhatsApp / un antivirus: pide la dirección (el fragmento #… NUNCA viaja) y sigue redirecciones. */
/* En Supabase /auth/v1/verify es una ruta ABIERTA (sin apikey: un enlace de correo no la lleva); el gateway local de pruebas exige la
   apikey pública en todo /auth/v1/*, así que la «vista previa» la manda (es la clave pública sintética, no un secreto). */
const vistaPrevia = (url) => fetch(url, { redirect: "manual", headers: { "User-Agent": "WhatsApp/2.24 A", apikey: "anon-sintetica" } }).then((r) => ({ s: r.status, loc: (r.headers.get("location") || "").replace(/(access_token|refresh_token|token_hash|token)=[^&#]+/g, "$1=…") })).catch((e) => ({ s: 0, loc: String(e.message) }));

for (const nav of NAVS) {
  describe(`3.17.2 · enlace de contraseña a prueba de vistas previas · app real · ${nav}`, () => {
    let api, A, admin;
    before(async () => {
      pila.limpiar();
      const c = { correo: correo("adm"), pass: `frase ${crypto.randomBytes(8).toString("base64url")} larga` };
      const r = await gt("/auth/v1/admin/users", { m: "POST", srv: true, body: { email: c.correo, password: c.pass, email_confirm: true } });
      c.id = r.j.id;
      pila.sql(`set session_replication_role = replica; update public.perfiles set nombre = 'Dueña', rol = 'admin', activo = true where id = '${c.id}'; reset session_replication_role;`);
      c.token = (await gt("/auth/v1/token?grant_type=password", { m: "POST", body: { email: c.correo, password: c.pass } })).j.access_token;
      admin = c;
      A = await abrirDispositivo({ navegador: nav, nombre: `b17d-${nav}`, pagina: "index.html", real: true, apiUrl: API_URL });
      api = await iniciarApi(pila, { origen: A.origen, origenes: [A.origen], entorno: { ENTIMOTORS_MECHANIC_ORIGIN: A.origen } });
    });
    after(async () => { await api?.detener(); await A?.cerrar(); });

    test("la causa: el action_link de Supabase se GASTA con un simple GET (una vista previa)", async () => {
      const r = await gt("/auth/v1/admin/users", { m: "POST", srv: true, body: { email: correo("viejo"), password: crypto.randomBytes(18).toString("base64url"), email_confirm: true } });
      const id = r.j.id;
      const g = await gt("/auth/v1/admin/generate_link", { m: "POST", srv: true, body: { type: "recovery", email: r.j.email, redirect_to: A.origen + "/index.html" } });
      assert.equal(g.s, 200); assert.ok(tokenPendiente(id), "recién generado, el token está pendiente");
      const v = await vistaPrevia(g.j.action_link);
      assert.equal(tokenPendiente(id), false, `GET ${new URL(g.j.action_link).pathname} → ${v.s} ${v.loc} · `+ "tras la vista previa el token ya no existe: la persona encontraría «Enlace no válido o expirado»");
    });

    test("el alta devuelve el enlace a la APP con token_hash; tres vistas previas no lo gastan; la persona pone su contraseña y entra", async () => {
      const nuevo = { correo: correo("cajero"), nombre: "Cajera Ejemplo", rol: "cajero" };
      const alta = await llamar(pila, api, "POST", "/api/admin/usuarios", { token: admin.token, cuerpo: nuevo });
      assert.equal(alta.status, 201, JSON.stringify(alta.datos)); const id = alta.datos.usuario.id;
      const enlace = alta.datos.enlaceParaEstablecerClave;
      assert.ok(enlace.startsWith(`${A.origen}/index.html#type=recovery&token_hash=`), "el enlace apunta a la app, con el token en el fragmento");
      assert.ok(!enlace.includes("/auth/v1/verify"), "ya no es el action_link que se gasta");

      for (let i = 0; i < 3; i++) await vistaPrevia(enlace);
      await vistaPrevia(enlace.split("#")[0]);
      assert.ok(tokenPendiente(id), "las vistas previas no tocaron el token");

      // la persona abre el enlace: recovery.js lee el fragmento y hace EXACTAMENTE estas tres llamadas (supabase-client.js:
      // canjearToken → POST /auth/v1/verify, comprobarToken → GET /auth/v1/user, actualizarUsuario → PUT /auth/v1/user).
      // (En el navegador de pruebas la app no se activa contra 127.0.0.1: solo acepta https://….supabase.co; el reconocimiento
      //  del fragmento #type=recovery&token_hash= lo cubre pruebas/multiusuario/06-recovery.)
      const frag = new URLSearchParams(enlace.split("#")[1]);
      assert.equal(frag.get("type"), "recovery");
      const canje = await gt("/auth/v1/verify", { m: "POST", tok: "anon-sintetica", body: { type: frag.get("type"), token_hash: frag.get("token_hash") } });
      assert.equal(canje.s, 200, `canje: ${JSON.stringify(canje.j)}`); assert.ok(canje.j.access_token);
      const yo = await gt("/auth/v1/user", { tok: canje.j.access_token }); assert.equal(yo.s, 200); assert.equal(yo.j.id, id);
      const clave = `mi clave ${crypto.randomBytes(6).toString("hex")}`;
      const put = await gt("/auth/v1/user", { m: "PUT", tok: canje.j.access_token, body: { password: clave } }); assert.equal(put.s, 200, JSON.stringify(put.j));
      const otraVez = await gt("/auth/v1/verify", { m: "POST", tok: "anon-sintetica", body: { type: "recovery", token_hash: frag.get("token_hash") } });
      assert.notEqual(otraVez.s, 200, "el mismo enlace no sirve dos veces");

      // y en el navegador real, el enlace abre la pantalla «Establecer contraseña» por encima de «Instala ENTIMOTORS OS»
      await A.eval((u) => { location.href = u; setTimeout(() => location.reload(), 30); return true; }, enlace);
      await new Promise((r) => setTimeout(r, 800)); await A.listo();
      const pantalla = await A.eval(async () => { const h = Date.now() + 10000; while (Date.now() < h && !document.getElementById("gateRecovery")?.classList.contains("active")) await new Promise((x) => setTimeout(x, 50));
        return { recovery: document.getElementById("gateRecovery").classList.contains("active"), install: document.getElementById("gateInstall").classList.contains("active"), texto: document.getElementById("gateRecovery").innerText }; });
      assert.equal(pantalla.recovery, true); assert.equal(pantalla.install, false); assert.match(pantalla.texto, /ESTABLECER CONTRASEÑA/i);

      const login = await gt("/auth/v1/token?grant_type=password", { m: "POST", body: { email: nuevo.correo, password: clave } });
      assert.equal(login.s, 200, "con su contraseña nueva entra"); assert.ok(login.j.access_token);
      assert.equal(tokenPendiente(id), false, "el enlace quedó usado");
    });
  });
}
