// 3.17.1 · subir a la nube las fotos guardadas en el teléfono (taller-demo/fotos-migrar.js REAL, en vm).
//   node --test pruebas/sync/node/b17b-fotos-migrar.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import { fileURLToPath } from "node:url";

const DEMO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../taller-demo");
const ctx = vm.createContext({ atob, Blob, crypto: webcrypto, TextEncoder, Uint8Array });
ctx.window = ctx;
vm.runInContext(fs.readFileSync(path.join(DEMO, "fotos-migrar.js"), "utf8"), ctx);
const FM = ctx.FotosMigrar;
const plano = (v) => JSON.parse(JSON.stringify(v));
const url = (t) => "data:image/jpeg;base64," + Buffer.from(t).toString("base64");

test("dataUrlABlob devuelve el tipo y los bytes exactos", async () => {
  const bytes = Buffer.from([0xff, 0xd8, 0, 1, 2, 250]);
  const b = FM.dataUrlABlob("data:image/jpeg;base64," + bytes.toString("base64"));
  assert.equal(b.type, "image/jpeg");
  assert.deepEqual(Buffer.from(await b.arrayBuffer()), bytes);
});

test("fotosLocalesPendientes: solo base64, de órdenes con uid y sin anular, con su destino", () => {
  const r = plano(FM.fotosLocalesPendientes([
    { id: 1, uid: "u1", fotos: [url("a"), "ordenes/u1/x.jpg"], fotosPresupuesto: [url("p")] },
    { id: 2, fotos: [url("sin uid")] },
    { id: 3, uid: "u3", anulada: true, fotos: [url("anulada")] },
    { id: 4, uid: "u4" },
  ]));
  assert.deepEqual(r, [
    { ordenId: 1, ordenUid: "u1", destino: "avance", indice: 0, dataUrl: url("a") },
    { ordenId: 1, ordenUid: "u1", destino: "presupuesto", indice: 0, dataUrl: url("p") },
  ]);
  assert.deepEqual(plano(FM.fotosLocalesPendientes(null)), []);
});

test("idEstable: la misma foto da siempre el mismo uuid; otra orden, destino o foto, otro", async () => {
  const f = { ordenUid: "u1", destino: "avance", dataUrl: url("a") };
  const id = await FM.idEstable(f);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "la ruta que exige el servidor");
  assert.equal(await FM.idEstable({ ...f }), id);
  for (const otra of [{ ...f, ordenUid: "u2" }, { ...f, destino: "presupuesto" }, { ...f, dataUrl: url("b") }]) assert.notEqual(await FM.idEstable(otra), id);
});

test("cambiarPorNube: quita la local ya ligada, deja su ruta y no toca las demás ni repite", () => {
  const o = { fotos: [url("a"), url("b")], fotosNube: ["ordenes/u/m.jpg"], fotosPresupuesto: [url("a")] };
  assert.equal(FM.cambiarPorNube(o, "avance", url("a"), "ordenes/u/a.jpg"), true);
  assert.deepEqual(plano(o), { fotos: [url("b")], fotosNube: ["ordenes/u/m.jpg", "ordenes/u/a.jpg"], fotosPresupuesto: [url("a")] });
  assert.equal(FM.cambiarPorNube(o, "avance", url("a"), "ordenes/u/a.jpg"), false, "repetir no cambia nada");
  assert.equal(o.fotosNube.length, 2);
  FM.cambiarPorNube(o, "presupuesto", url("a"), "ordenes/u/p.jpg");
  assert.deepEqual(plano(o.fotosPresupuestoNube), ["ordenes/u/p.jpg"]);
  assert.deepEqual(plano(o.fotosPresupuesto), []);
});
