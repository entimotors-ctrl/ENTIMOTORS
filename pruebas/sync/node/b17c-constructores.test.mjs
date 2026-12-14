// 3.17.1 · lo que la app manda a la nube: el tipo del renglón y el proveedor viajan SOLO si se eligieron (una nube sin 17c sigue sirviendo).
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ctx = vm.createContext({ console, Promise, crypto: globalThis.crypto });
for (const f of ["sync-db.js", "sync-finanzas.js"]) vm.runInContext(fs.readFileSync(path.join(RAIZ, "taller-demo", f), "utf8"), ctx, { filename: f });
const K = ctx.SyncFinanzas.construir({ uuid: () => globalThis.crypto.randomUUID() });
const J = (x) => JSON.parse(JSON.stringify(x));
test("venta y crédito llevan el tipo elegido; sin tipo, el renglón es idéntico al de 3.17.0", () => {
  const items = [{ itemUid: "a", nombre: "Afinar", cantidad: 1, precio: 100, tipo: "mano_obra" }, { itemUid: "b", nombre: "x", cantidad: 1, precio: 5 }];
  const v = J(K.venta({ items, metodoPago: "efectivo", efectivoRecibido: 105, ocurrioEn: "2026-12-14T00:00:00Z" })).params.p_items;
  assert.equal(v[0].tipo, "mano_obra"); assert.ok(!("tipo" in v[1]));
  assert.equal(J(K.credito({ items, clienteNombre: "Ana", ocurrioEn: "2026-12-14T00:00:00Z" })).params.p_items[0].tipo, "mano_obra");
  assert.throws(() => K.venta({ items: [{ nombre: "x", cantidad: 1, precio: 1, tipo: "otro" }], metodoPago: "efectivo" }), /tipo/i);
});
test("entrada: el proveedor viaja limpio, y sin proveedor no se manda el parámetro", () => {
  const b = { inventarioUid: "i", cantidad: 2, costo: 10, ocurrioEn: "2026-12-14T00:00:00Z" };
  assert.equal(K.entradaStock({ ...b, proveedor: "  El Sol " }).params.p_proveedor, "El Sol");
  assert.ok(!("p_proveedor" in K.entradaStock({ ...b, proveedor: " " }).params));
});
