// 3.17.0 · PARTE B · piezas puras del cliente (sync-finanzas.js REAL en vm). Las tareas siguientes agregan sus casos aquí.
//   node --test pruebas/sync/node/b17-parte-b.test.mjs
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const leer = (f) => fs.readFileSync(path.join(RAIZ, "taller-demo", f), "utf8");
function cargar(producto = "admin") {
  const ctx = vm.createContext({ console, setTimeout, clearTimeout, Date, Promise, JSON, Math, crypto: globalThis.crypto, navigator: { onLine: true }, ENTIMOTORS_BUILD: { producto } });
  for (const f of ["sync-rest.js", "sync-db.js", "sync-engine.js", "sync-mappers.js", "sync-finanzas.js"]) vm.runInContext(leer(f), ctx, { filename: f });
  return ctx;
}
const ctx = cargar();
let n = 0;
const K = ctx.SyncFinanzas.construir({ uuid: () => `00000000-0000-4000-9000-${String(++n).padStart(12, "0")}` });
const falla = (fn, re) => assert.throws(fn, (e) => e.validacion === true && re.test(e.message), String(re));
const INV = "00000000-0000-4000-9000-00000000bbbb";

describe("3.17 PARTE B · entrada de mercancía", () => {
  test("entradaStock arma los parámetros de registrar_entrada_stock (costo y nota vacíos = null)", () => {
    const a = K.entradaStock({ inventarioUid: INV, cantidad: 2, costo: "85.5", nota: "  Factura 12 ", ocurrioEn: "2026-11-17T10:00:00Z", deviceId: "dev-1" });
    assert.equal(a.rpc, "registrar_entrada_stock");
    assert.deepEqual(JSON.parse(JSON.stringify(a.meta)), { entidad: "inventario", uid: INV });
    assert.deepEqual(JSON.parse(JSON.stringify(a.params)), { p_inventario_id: INV, p_cantidad: 2, p_costo: 85.5, p_nota: "Factura 12", p_occurred_at: "2026-11-17T10:00:00Z", p_device: "dev-1" });
    const b = K.entradaStock({ inventarioUid: INV, cantidad: "3", costo: "", nota: " ", ocurrioEn: "2026-11-17T10:00:00Z" });
    assert.deepEqual([b.params.p_cantidad, b.params.p_costo, b.params.p_nota, b.params.p_device], [3, null, null, null]);
    assert.equal(K.entradaStock({ inventarioUid: INV, cantidad: 1, costo: 0 }).params.p_costo, 0);
  });
  test("entradaStock falla con cantidad <= 0, costo negativo o repuesto sin identidad en la nube", () => {
    for (const cantidad of [0, -1, "x", null, undefined]) falla(() => K.entradaStock({ inventarioUid: INV, cantidad }), /cantidad/i);
    falla(() => K.entradaStock({ inventarioUid: INV, cantidad: 1, costo: -5 }), /costo/i);
    falla(() => K.entradaStock({ inventarioUid: INV, cantidad: 1, costo: "abc" }), /costo/i);
    falla(() => K.entradaStock({ cantidad: 1 }), /identidad en la nube/);
  });
  test("registrar_entrada_stock NO exige PIN: se puede encolar (no está en ACCIONES_CON_PIN)", () => {
    const P = ctx.SyncEngine.puras;
    assert.ok(!P.ACCIONES_CON_PIN.includes("registrar_entrada_stock"));
    assert.doesNotThrow(() => P.verificarSinPin("registrar_entrada_stock", { p_inventario_id: INV, p_cantidad: 2 }));
    assert.throws(() => P.verificarSinPin("ajustar_stock", {}), /PIN/);   // el ajuste de stock sigue pidiendo PIN
  });
});

describe("3.17 PARTE B · corregir una orden cobrada (reabrir_orden)", () => {
  const ORD = "00000000-0000-4000-9000-00000000cccc";
  test("reabrirOrden arma los parámetros de reabrir_orden (registro = la orden, sin monto; el PIN lo pone quien ejecuta)", () => {
    const a = K.reabrirOrden({ ordenUid: ORD, motivo: "  Se cobró de más ", deviceId: "dev-1" });
    assert.equal(a.rpc, "reabrir_orden");
    assert.equal(a.registro, ORD);
    assert.equal(a.monto, null);
    assert.deepEqual(JSON.parse(JSON.stringify(a.params)), { p_orden_id: ORD, p_motivo: "Se cobró de más", p_device: "dev-1" });
    assert.equal(K.reabrirOrden({ ordenUid: ORD, motivo: "abc" }).params.p_device, null);
    assert.ok(!("p_autorizacion" in a.params), "la autorización no la arma el constructor");
  });
  test("reabrirOrden exige la orden en la nube y un motivo de 3 o más caracteres", () => {
    falla(() => K.reabrirOrden({ motivo: "Se cobró de más" }), /identidad en la nube/);
    for (const motivo of ["", "  ", "ab", " a ", null, undefined]) falla(() => K.reabrirOrden({ ordenUid: ORD, motivo }), /motivo/i);
  });
  test("reabrir_orden exige PIN: el motor NO la deja entrar a la cola (ni sin red)", () => {
    const P = ctx.SyncEngine.puras;
    assert.ok(P.ACCIONES_CON_PIN.includes("reabrir_orden"));
    assert.throws(() => P.verificarSinPin("reabrir_orden", { p_orden_id: ORD, p_motivo: "motivo" }), /PIN/);
  });
  test("tras reabrir, cobrar de nuevo al crédito usa un crédito NUEVO (nunca el id del crédito anulado)", () => {
    const base = { ordenUid: ORD, tipoCobro: "credito", ocurrioEn: "2026-11-17T10:00:00Z" };
    const a = K.finalizarOrden(base), b = K.finalizarOrden(base);
    assert.match(a.params.p_credito_id, /^[0-9a-f-]{36}$/);
    assert.notEqual(a.params.p_credito_id, b.params.p_credito_id);
    assert.equal(K.finalizarOrden({ ...base, tipoCobro: "contado" }).params.p_credito_id, null);
  });
});
