// 3.17.1 · la cola de fotos (sync-fotos.js) con destinos nuevos: avance y presupuesto del Taller, y trabajo rápido. Un blob de 3.17.0
// (sin `destino`) se procesa igual que siempre, y la foto de un trabajo rápido espera a que el trabajo exista en la nube.
//   node --test pruebas/sync/node/b17b-sync-fotos.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ctx = vm.createContext({ console, setTimeout, clearTimeout, Promise, JSON, Math, Date, crypto: globalThis.crypto });
for (const f of ["taller-demo/sync-db.js", "taller-demo/sync-fotos.js"]) vm.runInContext(fs.readFileSync(path.join(RAIZ, f), "utf8"), ctx, { filename: f });
const F = ctx.SyncFotos;
const ORDEN = "11111111-1111-4111-8111-111111111111", TRABAJO = "22222222-2222-4222-8222-222222222222", OP = "33333333-3333-4333-8333-333333333333";
const blob = { type: "image/jpeg" };

function bdFalsa() {
  let filas = [], sig = 1;
  return {
    blobs: { agregar: async (r) => { const id = sig++; filas.push({ ...r, id }); return id; }, todos: async () => filas.map((f) => ({ ...f })), borrar: async (id) => { filas = filas.filter((f) => f.id !== id); } },
    transaccion: async (t, m, fn) => fn({ put: async (s, v) => { filas = filas.map((f) => (f.id === v.id ? { ...v } : f)); return v.id; } }),
    _filas: () => filas, _poner: (r) => filas.push({ id: sig++, ...r }),
  };
}
function nube(responder = () => ({ status: 200 })) {
  const reg = [];
  return { reg, fetch: async (url, init) => {
    const i = { m: init.method, ruta: decodeURIComponent(new URL(url).pathname) }; reg.push(i);
    const r = await responder(i, reg.length);
    if (r === "red") throw new TypeError("Failed to fetch");
    return { status: r.status, text: async () => (r.cuerpo ? JSON.stringify(r.cuerpo) : "") };
  } };
}
function cola(bd, red, extra = {}) {
  const ligadas = [];
  return { ligadas, correr: (mas = {}) => F.procesarCola({ bd, locks: null, baseUrl: "https://x.test", anonKey: "A", bucket: "entimotors-taller", obtenerToken: () => "T",
    fetch: red.fetch, alSubirUna: async (p, r) => { ligadas.push({ path: p, destino: r.destino, uid: r.uid }); }, ...extra, ...mas }) };
}

test("un blob de 3.17.0 (sin destino) conserva su ruta y se liga como foto de orden", async () => {
  const bd = bdFalsa(), red = nube(), c = cola(bd, red);
  bd._poner({ entidad: "ordenes", uid: ORDEN, operation_id: OP, estado: "pendiente", archivo: blob, intentos: 0 });
  assert.equal((await c.correr()).subidas, 1);
  assert.equal(red.reg[0].ruta, `/storage/v1/object/entimotors-taller/ordenes/${ORDEN}/${OP}.jpg`);
  assert.deepEqual(c.ligadas, [{ path: `ordenes/${ORDEN}/${OP}.jpg`, destino: "orden", uid: ORDEN }]);
  assert.equal(bd._filas().length, 0);
});

test("avance y presupuesto suben a la carpeta de la orden y dicen su destino al ligar; un destino inventado no entra", async () => {
  const bd = bdFalsa(), c = cola(bd, nube());
  await F.encolar(bd, { ordenUid: ORDEN, blob, destino: "avance" });
  await F.encolar(bd, { ordenUid: ORDEN, blob, destino: "presupuesto" });
  await c.correr();
  assert.deepEqual(c.ligadas.map((l) => l.destino), ["avance", "presupuesto"]);
  for (const l of c.ligadas) assert.match(l.path, new RegExp(`^ordenes/${ORDEN}/[0-9a-f-]{36}\\.jpg$`));
  assert.throws(() => F.encolar(bd, { ordenUid: ORDEN, blob, destino: "otro" }), /destino/i);
  assert.throws(() => F.encolar(bd, { blob, destino: "trabajo_rapido" }), /registro/i);
});

test("la foto del trabajo rápido espera a su trabajo sin gastar intentos ni frenar a las demás", async () => {
  const bd = bdFalsa(), red = nube(); let pendiente = true;
  const c = cola(bd, red, { opPendiente: async (op) => { assert.equal(op, OP); return pendiente; } });
  await F.encolar(bd, { trabajoUid: TRABAJO, blob, destino: "trabajo_rapido", esperaOp: OP });
  await F.encolar(bd, { ordenUid: ORDEN, blob });
  const r = await c.correr();
  assert.equal(r.subidas, 1); assert.equal(r.pendientes, 1); assert.equal(red.reg.length, 1);
  assert.equal(bd._filas().length, 1); assert.equal(bd._filas()[0].intentos, 0); assert.equal(bd._filas()[0].estado, "pendiente");
  pendiente = false;
  assert.equal((await c.correr()).subidas, 1);
  assert.match(c.ligadas[1].path, new RegExp(`^trabajos_rapidos/${TRABAJO}/[0-9a-f-]{36}\\.jpg$`));
  assert.equal(c.ligadas[1].destino, "trabajo_rapido");
});

test("si no se puede saber si el trabajo ya subió, la foto espera: nunca se rechaza por llegar primero", async () => {
  for (const extra of [{}, { opPendiente: async () => { throw new Error("bd ocupada"); } }]) {
    const bd = bdFalsa(), red = nube();
    await F.encolar(bd, { trabajoUid: TRABAJO, blob, destino: "trabajo_rapido", esperaOp: OP });
    const r = await cola(bd, red, extra).correr();
    assert.equal(red.reg.length, 0); assert.equal(r.pendientes, 1); assert.equal(bd._filas()[0].estado, "pendiente");
  }
});

test("respuesta de la subida perdida: al reintentar se reconoce y se liga una sola vez", async () => {
  const bd = bdFalsa(); let llego = false;
  const red = nube((i) => {
    if (i.m === "GET") return { status: llego ? 200 : 404 };
    if (!llego) { llego = true; return "red"; }
    return { status: 400, cuerpo: { statusCode: "409", message: "The resource already exists" } };
  });
  const c = cola(bd, red);
  await F.encolar(bd, { ordenUid: ORDEN, blob, destino: "presupuesto" });
  assert.equal((await c.correr()).subidas, 0); assert.equal(c.ligadas.length, 0);
  assert.equal((await c.correr({ ahora: () => Date.now() + 3600000 })).subidas, 1);
  await c.correr({ ahora: () => Date.now() + 7200000 });
  assert.equal(c.ligadas.length, 1); assert.equal(bd._filas().length, 0);
});

test("una foto de trabajo rápido rechazada aparece en «Por revisar», y pendientes se filtra por registro", async () => {
  const bd = bdFalsa(), red = nube((i) => i.m === "GET" ? { status: 404 } : { status: 400, cuerpo: { statusCode: "403", message: "row-level security" } });
  await F.encolar(bd, { trabajoUid: TRABAJO, blob, destino: "trabajo_rapido" });
  assert.equal((await F.pendientes(bd, TRABAJO)).length, 1); assert.equal((await F.pendientes(bd, ORDEN)).length, 0);
  await cola(bd, red).correr();
  const rech = await F.rechazadas(bd);
  assert.equal(rech.length, 1); assert.equal(rech[0].destino, "trabajo_rapido");
});
