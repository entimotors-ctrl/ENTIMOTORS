// Verificador ESTATICO de versionado/cache de la PWA + ejecucion REAL del service worker en node:vm.
// `verificarPwa` es una funcion pura sobre textos: asi las pruebas pueden alimentarla con el runtime real
// (debe pasar) y con MUTANTES en memoria (deben fallar por el id correcto). No escribe nada.
import vm from "node:vm";
import { leer, existe, RELEASE_CONGELADA } from "./entorno.mjs";

/* Contrato de versionado por release. 3.13.0: 8 etiquetas ?v=, 7 entradas versionadas del SHELL, 12 entradas en total.
   3.14.0: + sync-rest, sync-db, sync-engine, sync-mappers, sync-fotos, sync-finanzas, pin-ui, import-313 → 16 / 15 / 20. */
export const CONTRATOS = {
  "3.13.0": { etiquetas: 8, shellV: 7, shell: 12 },
  "3.14.0": { etiquetas: 16, shellV: 15, shell: 20 },
  "3.14.1": { etiquetas: 16, shellV: 15, shell: 20 },   // UI-1B, UI-1C, SECURITY-1E: sin scripts nuevos (todo en app.js e index.html)
  "3.15.0": { etiquetas: 19, shellV: 18, shell: 23 },   // + fecha-negocio.js y sync-realtime.js (Bloque 3) y finanzas-calc.js (Bloque 5)
  "3.15.1": { etiquetas: 19, shellV: 18, shell: 23 },   // TOAST-XSS: sin scripts nuevos (toast() de app.js y aviso() de usuarios.js)
  "3.16.0": { etiquetas: 21, shellV: 20, shell: 25 },   // cambios del cliente: + mensajes-fijos.js y fotos-avance.js
  "3.16.1": { etiquetas: 21, shellV: 20, shell: 25 },   // cambios 9, 10 y 11: sin scripts nuevos (todo en app.js e index.html)
  "3.17.0": { etiquetas: 21, shellV: 20, shell: 25 },   // parte B (entradas, reabrir orden, trabajos rápidos): sin scripts nuevos
  "3.17.1": { etiquetas: 23, shellV: 22, shell: 27 },   // citas del mecánico y fotos en la nube: + citas-mecanico.js y fotos-migrar.js
  "3.17.2": { etiquetas: 23, shellV: 22, shell: 27 },   // rendimiento del mecánico, Taller/Negocio por renglón, cajero crea productos: sin scripts nuevos
  "3.17.3": { etiquetas: 23, shellV: 22, shell: 27 },   // pedido 25 (kilometraje entero, reenvío de lo detenido): sin scripts nuevos
};
export const VERSION_ESPERADA = RELEASE_CONGELADA ?? "3.17.3";
/* RELEASE 3.17.3: el árbol de trabajo ES la release 3.17.3 (23 / 22 / 27). La PUBLICADA 3.17.2 (instantánea 2a159e2), la PUBLICADA 3.17.1 (instantánea 98d1926), la 3.17.0 terminada (b8f414e), las releases PUBLICADAS 3.16.1 (instantánea faee512) y 3.16.0
   (d991c05), la 3.15.1 terminada (746744c) y las PUBLICADAS 3.15.0 (f2a6598) y 3.14.1 (e807f65), RELEASE_CONGELADA, siguen con su
   contrato de CONTRATOS. */
export const CONTRATO_ARBOL = CONTRATOS["3.17.3"];
export const CONTRATO_ACTUAL = RELEASE_CONGELADA ? CONTRATOS[RELEASE_CONGELADA] : CONTRATO_ARBOL;
export const fuentesReales = () => ({ app: leer("app.js"), sw: leer("sw.js"), index: leer("index.html"), existe });

function manejador(txt, evento) {
  const m = new RegExp(`self\\.addEventListener\\("${evento}"`).exec(txt);
  if (!m) return null;
  const i = txt.indexOf("{", m.index + m[0].length);
  let d = 0;
  for (let j = i; j < txt.length; j++) { d += (txt[j] === "{") - (txt[j] === "}"); if (d === 0) return txt.slice(i, j + 1); }
  return null;
}
const sinComentarios = (s) => String(s || "").replace(/\/\/[^\n]*/g, "");

export function verificarPwa({ app, sw, index, existe: hay }, version = VERSION_ESPERADA) {
  const R = [];
  // exigir una versión sin contrato (p. ej. 3.12.2, control negativo) usa las cifras del runtime: falla por la VERSIÓN, que es lo que se prueba
  const K = !RELEASE_CONGELADA && version === VERSION_ESPERADA ? CONTRATO_ARBOL : (CONTRATOS[version] || CONTRATOS[VERSION_ESPERADA]);
  const chk = (id, ok, detalle = "") => R.push({ id, ok: Boolean(ok), detalle: ok ? "" : detalle });

  const va = [...app.matchAll(/const VERSION_APP = "([^"]+)"/g)].map((m) => m[1]);
  chk("VERSION_APP", va.length === 1 && va[0] === version, `VERSION_APP=${JSON.stringify(va)} (se esperaba "${version}")`);

  const cn = [...sw.matchAll(/const CACHE_NAME = "([^"]+)"/g)].map((m) => m[1]);
  chk("CACHE_NAME", cn.length === 1 && cn[0] === `entimotors-v${version}`, `CACHE_NAME=${JSON.stringify(cn)} (se esperaba "entimotors-v${version}")`);

  const tags = [...index.matchAll(/<script src="([^"?]+)\?v=([^"]+)"/g)].map((m) => ({ archivo: m[1], v: m[2] }));
  const malas = tags.filter((t) => t.v !== version).map((t) => `${t.archivo}?v=${t.v}`);
  chk("INDEX_QUERY_VERSIONES", tags.length === K.etiquetas && !malas.length, `${tags.length} etiquetas ?v= (${K.etiquetas} esperadas); distintas de ${version}: [${malas}]`);
  chk("INDEX_APP_Y_CONFIG_LOCAL", tags.some((t) => t.archivo === "app.js" && t.v === version) && tags.some((t) => t.archivo === "config-local.js" && t.v === version), "app.js y config-local.js deben llevar ?v=" + version);

  const shellTxt = (/const SHELL = \[(.*?)\];/s.exec(sw) || [, ""])[1];
  const shell = [...shellTxt.matchAll(/"(\.\/[^"]*)"/g)].map((m) => m[1]);
  const shellV = shell.filter((s) => s.includes("?v="));
  chk("SHELL_QUERY_VERSIONES", shellV.length === K.shellV && shellV.every((s) => s.endsWith(`?v=${version}`)), `SHELL con ?v= distintas de ${version}: [${shellV.filter((s) => !s.endsWith("?v=" + version))}] (${shellV.length}/${K.shellV})`);
  const mapaIndex = new Map(tags.map((t) => [t.archivo, t.v]));
  const incoh = shellV.filter((s) => mapaIndex.get(s.slice(2).split("?v=")[0]) !== s.split("?v=")[1]);
  chk("SHELL_COHERENTE_CON_INDEX", !incoh.length, `SHELL y index.html no coinciden en: [${incoh}]`);
  const faltan = shell.filter((s) => s !== "./" && !hay(s.slice(2).split("?")[0]));
  chk("SHELL_RECURSOS_EXISTEN", shell.length === K.shell && !faltan.length, `${shell.length} entradas (${K.shell} esperadas); no existen: [${faltan}]`);
  const enShell = new Set(shell.map((s) => s.split("?")[0]));
  const sinShell = tags.map((t) => t.archivo).filter((a) => a !== "config-local.js" && !enShell.has("./" + a));
  chk("SHELL_CUBRE_LOS_SCRIPTS", !sinShell.length, `scripts de index.html fuera del SHELL: [${sinShell}]`);

  const texto = app + "\n" + sw + "\n" + index;
  const r312 = (texto.match(/3\.12\.2|entimotors-v3\.12\./g) || []).length, r311 = (texto.match(/3\.12\.1(?![0-9])/g) || []).length;
  chk("SIN_RESIDUOS_3_12_2", r312 === 0, `${r312} referencias a 3.12.2 / entimotors-v3.12.x en app.js, sw.js e index.html`);
  chk("SIN_RESIDUOS_3_12_1", r311 === 0, `${r311} referencias a 3.12.1`);

  const inst = sinComentarios(manejador(sw, "install")), act = sinComentarios(manejador(sw, "activate")), msg = sinComentarios(manejador(sw, "message"));
  const total = (sinComentarios(sw).match(/skipWaiting\(\)/g) || []).length, enMsg = (msg.match(/skipWaiting\(\)/g) || []).length;
  chk("SW_SKIPWAITING_NO_AUTOMATICO", !inst.includes("skipWaiting") && total === enMsg && enMsg >= 1, `skipWaiting en install=${inst.includes("skipWaiting")}; totales=${total}; dentro de 'message'=${enMsg}`);
  chk("SW_ACTIVAR_YA", /event\.data\?\.tipo === "activar-ya"\)\s*\{\s*self\.skipWaiting\(\)/.test(msg), "el handler 'message' ya no llama skipWaiting() para el mensaje activar-ya");
  chk("SW_CLIENTS_CLAIM_EN_ACTIVATE", act.includes("clients.claim()"), "activate ya no llama clients.claim()");
  return R;
}
export const fallos = (r) => r.filter((x) => !x.ok).map((x) => x.id);

/** Ejecuta sw.js REAL en un vm con `self`, `caches` y `fetch` sinteticos. */
export function ejecutarServiceWorker({ cachesExistentes = [], sw = leer("sw.js") } = {}) {
  const oyentes = {}, llamadas = { fetch: [], skipWaiting: 0, claim: 0, borradas: [], abiertas: [], puestas: [] };
  const almacenes = new Map(cachesExistentes.map((n) => [n, new Map()]));
  const respuesta = (u) => ({ url: u, ok: true, status: 200, clone() { return this; } });
  const caches = {
    open: async (n) => { llamadas.abiertas.push(n); if (!almacenes.has(n)) almacenes.set(n, new Map()); const a = almacenes.get(n); return { put: async (k, v) => { llamadas.puestas.push(typeof k === "string" ? k : k.url); a.set(typeof k === "string" ? k : k.url, v); }, match: async (k) => a.get(typeof k === "string" ? k : k.url) }; },   // 3.15 B8: el SW solo lee SU caché
    keys: async () => [...almacenes.keys()],
    delete: async (n) => { llamadas.borradas.push(n); return almacenes.delete(n); },
    match: async () => undefined,
  };
  const self = {
    addEventListener: (t, fn) => { (oyentes[t] ||= []).push(fn); },
    skipWaiting: () => { llamadas.skipWaiting++; }, clients: { claim: () => { llamadas.claim++; } },
    location: new URL("https://app.synthetic.test/sw.js"),
  };
  const ctx = vm.createContext({
    self, caches, URL, Request: class { constructor(u) { this.url = String(u); this.method = "GET"; } }, Response: class { constructor(b) { this.body = b; } },
    fetch: async (u, o) => { llamadas.fetch.push({ url: String(u && u.url ? u.url : u), opciones: o }); return respuesta(String(u)); },
    console, Promise,
  });
  vm.runInContext(sw, ctx, { filename: "sw.js" });
  const evento = (extra = {}) => { const esperas = []; return { waitUntil: (p) => esperas.push(p), esperas, ...extra }; };
  return {
    llamadas, almacenes, oyentes,
    async instalar() { const e = evento(); oyentes.install.forEach((f) => f(e)); await Promise.all(e.esperas); },
    async activar() { const e = evento(); oyentes.activate.forEach((f) => f(e)); await Promise.all(e.esperas); },
    mensaje(data) { const e = evento({ data, source: { postMessage() {} } }); oyentes.message.forEach((f) => f(e)); return e; },
    fetchEvento(url, method = "GET") { let resp; const e = evento({ request: { url, method }, respondWith: (p) => { resp = p; } }); oyentes.fetch.forEach((f) => f(e)); return resp; },
    nombreCache: () => vm.runInContext("CACHE_NAME", ctx), shell: () => vm.runInContext("SHELL", ctx),
  };
}
