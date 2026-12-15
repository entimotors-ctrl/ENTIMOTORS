// PWA / cache 3.17.0 (árbol de trabajo): versionado coherente, SHELL, service worker (estático Y ejecutado) y mutantes.
// Mismas comprobaciones que 01-pwa-3.16.1 (que sigue vigilando la release 3.16.1 sobre el commit faee512), con el contrato de 3.17.0:
// 21 etiquetas ?v=, 20 entradas versionadas del SHELL (25 en total; 3.17.0 no añade scripts: la parte B va en app.js, index.html,
// sync-*.js y pin-ui.js) y las versiones anteriores (3.16.1, 3.16.0, 3.15.1, 3.15.0…) como «versiones viejas»: sus cachés se borran al
// activar la nueva.
// 3.17.1: este es el CONTRATO de la release 3.17.0 → se ejecuta, sin cambiar una aserción, contra la instantánea del commit b8f414e (PRIMER import).
import "./helpers/usar-3170.mjs";
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { leer } from "./helpers/entorno.mjs";
import { verificarPwa, fallos, fuentesReales, ejecutarServiceWorker, VERSION_ESPERADA } from "./helpers/pwa.mjs";

const real = fuentesReales();
const con = (campo, fn) => ({ ...real, [campo]: fn(real[campo]) });

describe("PWA 3.17.0 — el runtime real", () => {
  test("todas las comprobaciones de versionado/cache pasan sobre los archivos reales", () => {
    const r = verificarPwa(real);
    assert.deepEqual(fallos(r), [], r.filter((x) => !x.ok).map((x) => `${x.id}: ${x.detalle}`).join(" | "));
    assert.ok(r.length >= 13, "se esperaban al menos 13 comprobaciones");
  });
  test("VERSION_APP = 3.17.0 (el único \"3.13.0\" de app.js es la procedencia de los datos 3.13 del importador, no la versión)", () => {
    assert.match(real.app, /const VERSION_APP = "3\.17\.0";/);
    assert.deepEqual([...real.app.matchAll(/"3\.13\.0"/g)].length, 1); assert.match(real.app, /versionApp: "3\.13\.0",\s+\/\/ los datos son los de la base v6/);
  });
  test("CACHE_NAME = entimotors-v3.17.0", () => assert.match(real.sw, /const CACHE_NAME = "entimotors-v3\.17\.0";/));
  // 3.15.0: + fecha-negocio.js, sync-realtime.js y finanzas-calc.js → 19; 3.16.0: + mensajes-fijos.js y fotos-avance.js → 21 (3.16.1 y 3.17.0 no añaden scripts)
  test("las 21 etiquetas <script ?v=> de index.html llevan 3.17.0 (incluidas app.js, config-local.js y las 9 de la nube)", () => {
    const t = [...real.index.matchAll(/<script src="([^"?]+)\?v=([^"]+)"/g)];
    assert.equal(t.length, 21);
    assert.ok(t.every((m) => m[2] === "3.17.0"));
    assert.deepEqual(t.map((m) => m[1]).sort(), ["app.js", "auth.js", "build-target.js", "config-local.js", "fecha-negocio.js", "finanzas-calc.js", "fotos-avance.js", "import-313.js", "mensajes-fijos.js", "pin-ui.js", "recovery.js", "supabase-client.js", "supabase-config.js",
      "sync-db.js", "sync-engine.js", "sync-finanzas.js", "sync-fotos.js", "sync-mappers.js", "sync-realtime.js", "sync-rest.js", "usuarios.js"]);
  });
  test("0 residuos runtime de 3.12.2 y de 3.12.1 en app.js, sw.js e index.html", () => {
    const todo = real.app + real.sw + real.index;
    assert.equal((todo.match(/3\.12\.2|entimotors-v3\.12\./g) || []).length, 0);
    assert.equal((todo.match(/3\.12\.1(?![0-9])/g) || []).length, 0);
  });
  test("el orden y la estructura de los scripts: build-target primero; la nube y el importador ANTES de app.js; usuarios al final", () => {
    const orden = [...real.index.matchAll(/<script src="([^"?]+)\?v=/g)].map((m) => m[1]);
    assert.deepEqual(orden, ["build-target.js", "supabase-config.js", "supabase-client.js", "auth.js", "recovery.js", "fecha-negocio.js", "finanzas-calc.js", "mensajes-fijos.js", "fotos-avance.js", "config-local.js", "sync-rest.js", "sync-db.js",
      "sync-engine.js", "sync-realtime.js", "sync-mappers.js", "sync-fotos.js", "sync-finanzas.js", "pin-ui.js", "import-313.js", "app.js", "usuarios.js"]);
    assert.ok(!/<script[^>]*\b(async|defer)\b/.test(real.index.split("chart.js")[1] || ""), "no debe haber async/defer en los scripts locales");
  });
});

describe("PWA 3.17.0 — el service worker EJECUTADO", () => {
  test("usa el nombre de cache entimotors-v3.17.0 y el SHELL versionado", async () => {
    const sw = ejecutarServiceWorker();
    assert.equal(sw.nombreCache(), "entimotors-v3.17.0");
    assert.equal(sw.shell().filter((s) => s.includes("?v=")).every((s) => s.endsWith("?v=3.17.0")), true);
  });
  test("install: abre SOLO su cache, precachea el SHELL con no-store y NO llama skipWaiting", async () => {
    const sw = ejecutarServiceWorker(); await sw.instalar();
    assert.deepEqual(sw.llamadas.abiertas, ["entimotors-v3.17.0"]);
    const shell = sw.shell();
    for (const url of shell) assert.ok(sw.llamadas.fetch.some((f) => f.url === url && f.opciones?.cache === "no-store"), `no se precacheo ${url} con no-store`);
    assert.equal(sw.llamadas.skipWaiting, 0, "skipWaiting automatico en install");
  });
  test("activate: borra las caches de OTRAS versiones (la 3.16.1, la 3.16.0, la 3.15.1, la 3.15.0, la 3.14.1, la 3.14.0 y la 3.13.0) y conserva la propia; llama clients.claim()", async () => {
    const sw = ejecutarServiceWorker({ cachesExistentes: ["entimotors-v3.13.0", "entimotors-v3.14.0", "entimotors-v3.14.1", "entimotors-v3.15.0", "entimotors-v3.15.1", "entimotors-v3.16.0", "entimotors-v3.16.1", "entimotors-v3.17.0", "entimotors-mitrabajo-v3.17.0"] });
    await sw.activar();
    assert.deepEqual(sw.llamadas.borradas.sort(), ["entimotors-mitrabajo-v3.17.0", "entimotors-v3.13.0", "entimotors-v3.14.0", "entimotors-v3.14.1", "entimotors-v3.15.0", "entimotors-v3.15.1", "entimotors-v3.16.0", "entimotors-v3.16.1"]);
    assert.ok(sw.almacenes.has("entimotors-v3.17.0"));
    assert.equal(sw.llamadas.claim, 1);
    assert.equal(sw.llamadas.skipWaiting, 0);
  });
  test("mensaje activar-ya: llama skipWaiting UNA vez; otros mensajes no", () => {
    const sw = ejecutarServiceWorker();
    sw.mensaje({ tipo: "cualquier-cosa" }); sw.mensaje(undefined); sw.mensaje({ tipo: "activar-YA" });
    assert.equal(sw.llamadas.skipWaiting, 0);
    sw.mensaje({ tipo: "activar-ya" });
    assert.equal(sw.llamadas.skipWaiting, 1);
  });
  test("fetch: ignora las peticiones que no son GET", () => {
    const sw = ejecutarServiceWorker();
    assert.equal(sw.fetchEvento("https://app.synthetic.test/api/x", "POST"), undefined);
    assert.notEqual(sw.fetchEvento("https://app.synthetic.test/app.js?v=3.17.0", "GET"), undefined);
  });
});

describe("PWA 3.17.0 — NEGATIVOS: cada mutante hace FALLAR la comprobacion correspondiente", () => {
  const M = [
    ["VERSION_APP vieja", () => con("app", (s) => s.replace('const VERSION_APP = "3.17.0"', 'const VERSION_APP = "3.16.1"')), "VERSION_APP"],
    ["VERSION_APP inconsistente (3.17.1)", () => con("app", (s) => s.replace('"3.17.0"', '"3.17.1"')), "VERSION_APP"],
    ["CACHE_NAME viejo", () => con("sw", (s) => s.replace('entimotors-v3.17.0', 'entimotors-v3.16.1')), "CACHE_NAME"],
    ["CACHE_NAME sin version", () => con("sw", (s) => s.replace('entimotors-v3.17.0', 'entimotors-v')), "CACHE_NAME"],
    ["una etiqueta de index.html con ?v= vieja", () => con("index", (s) => s.replace('app.js?v=3.17.0', 'app.js?v=3.16.1')), "INDEX_QUERY_VERSIONES"],
    ["config-local.js sin actualizar", () => con("index", (s) => s.replace('config-local.js?v=3.17.0', 'config-local.js?v=3.16.1')), "INDEX_APP_Y_CONFIG_LOCAL"],
    ["una entrada del SHELL con ?v= vieja", () => con("sw", (s) => s.replace('./auth.js?v=3.17.0', './auth.js?v=3.16.1')), "SHELL_QUERY_VERSIONES"],
    ["SHELL e index.html desincronizados", () => con("sw", (s) => s.replace('./usuarios.js?v=3.17.0', './usuarios.js?v=3.17.1')), "SHELL_COHERENTE_CON_INDEX"],
    ["recurso del SHELL que no existe", () => ({ ...real, existe: (rel) => rel !== "recovery.js" && real.existe(rel) }), "SHELL_RECURSOS_EXISTEN"],
    ["un script de index.html falta en el SHELL", () => con("sw", (s) => s.replace('"./recovery.js?v=3.17.0",', "")), "SHELL_CUBRE_LOS_SCRIPTS"],
    ["residuo runtime de 3.12.2 en app.js", () => con("app", (s) => s + '\nconst RESIDUO = "3.12.2";'), "SIN_RESIDUOS_3_12_2"],
    ["residuo runtime de 3.12.1 en sw.js", () => con("sw", (s) => s + '\nconst RESIDUO = "entimotors 3.12.1";'), "SIN_RESIDUOS_3_12_1"],
    ["skipWaiting automatico en install", () => con("sw", (s) => s.replace('event.waitUntil(\n    caches.open(CACHE_NAME)', 'self.skipWaiting();\n  event.waitUntil(\n    caches.open(CACHE_NAME)')), "SW_SKIPWAITING_NO_AUTOMATICO"],
    ["se pierde el mensaje activar-ya", () => con("sw", (s) => s.replace('event.data?.tipo === "activar-ya"', 'event.data?.tipo === "otra-cosa"')), "SW_ACTIVAR_YA"],
    ["se pierde clients.claim() en activate", () => con("sw", (s) => s.replace("self.clients.claim();", "")), "SW_CLIENTS_CLAIM_EN_ACTIVATE"],
  ];
  for (const [nombre, hacer, id] of M) {
    test(`mutante: ${nombre} → FAIL ${id}`, () => {
      const m = hacer();
      const cambio = m.app !== real.app || m.sw !== real.sw || m.index !== real.index || m.existe !== real.existe;
      assert.ok(cambio, "el mutante no cambio nada (el reemplazo no encontro su objetivo)");
      const f = fallos(verificarPwa(m));
      assert.ok(f.includes(id), `se esperaba FAIL en ${id}; fallos reales: [${f}]`);
    });
  }
  test("el runtime real, sin mutar, no falla ninguna (control)", () => assert.deepEqual(fallos(verificarPwa(real)), []));
  test("control de version: exigir otra version (3.16.1) sobre el runtime real FALLA", () => {
    const f = fallos(verificarPwa(real, "3.16.1"));
    for (const id of ["VERSION_APP", "CACHE_NAME", "INDEX_QUERY_VERSIONES", "SHELL_QUERY_VERSIONES"]) assert.ok(f.includes(id), id);
  });
});
