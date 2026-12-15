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

describe("3.17 PARTE B · Mi Trabajo · trabajo rápido", () => {
  const ID = "00000000-0000-4000-9000-0000000000a1";
  test("trabajoRapido arma registrar_trabajo_rapido (placa vacía = null, descripción recortada, crea: true)", () => {
    const a = K.trabajoRapido({ uid: ID, descripcion: "  Cambio de aceite ", precio: "250", metodoPago: "efectivo", placa: "  ", ocurrioEn: "2026-11-17T10:00:00Z", deviceId: "dev-1" });
    assert.equal(a.rpc, "registrar_trabajo_rapido");
    assert.deepEqual(JSON.parse(JSON.stringify(a.meta)), { entidad: "trabajos_rapidos", uid: ID, crea: true });
    assert.deepEqual(JSON.parse(JSON.stringify(a.params)), { p_id: ID, p_descripcion: "Cambio de aceite", p_precio: 250, p_metodo: "efectivo", p_placa: null, p_occurred_at: "2026-11-17T10:00:00Z", p_device: "dev-1" });
    assert.equal(K.trabajoRapido({ descripcion: "Ajuste", precio: 10.5, metodoPago: "transferencia", placa: " abc123 " }).params.p_placa, "abc123");
    assert.match(K.trabajoRapido({ descripcion: "Ajuste", precio: 1, metodoPago: "efectivo" }).params.p_id, /^[0-9a-f-]{36}$/);
  });
  test("trabajoRapido exige descripción de 3 a 200 letras, precio mayor a cero (vacío no es 0) y método efectivo o transferencia", () => {
    const ok = { descripcion: "Ajuste", precio: 10, metodoPago: "efectivo" };
    for (const descripcion of ["", "  ", "ab", " a ", null, undefined, "x".repeat(201)]) falla(() => K.trabajoRapido({ ...ok, descripcion }), /descripci/i);
    assert.doesNotThrow(() => K.trabajoRapido({ ...ok, descripcion: "abc" }));
    assert.doesNotThrow(() => K.trabajoRapido({ ...ok, descripcion: "x".repeat(200) }));
    for (const precio of ["", " ", null, undefined]) falla(() => K.trabajoRapido({ ...ok, precio }), /precio/i);
    for (const precio of [0, "0", -5, "abc"]) falla(() => K.trabajoRapido({ ...ok, precio }), /precio/i);
    for (const metodoPago of ["tarjeta", "", null, "Efectivo"]) falla(() => K.trabajoRapido({ ...ok, metodoPago }), /efectivo|transferencia/i);
    falla(() => K.trabajoRapido({ ...ok, placa: "x".repeat(16) }), /placa/i);
  });
  test("mapper trabajos_rapidos: solo lectura, snake_case → camelCase, en el orden de descarga de mecánico y de admin/cajero", () => {
    for (const producto of ["mecanico", "admin"]) {
      const c = cargar(producto), m = c.ENTIMOTORS_SYNC_MAPPERS.trabajos_rapidos;
      assert.ok(m && m.soloLectura === true);
      assert.deepEqual([m.tabla, m.store, m.entidad], ["trabajos_rapidos", "trabajos_rapidos", "trabajos_rapidos"]);
      assert.ok(Array.from(c.ENTIMOTORS_SYNC_ORDEN).includes("trabajos_rapidos"), producto);
      assert.ok(Array.from(c.SyncDB.ENTIDADES).includes("trabajos_rapidos"));
    }
    const m = cargar("mecanico").ENTIMOTORS_SYNC_MAPPERS.trabajos_rapidos;
    const l = JSON.parse(JSON.stringify(m.aLocal({ id: ID, mecanico_id: "m-1", mecanico_nombre: "Luis", descripcion: "Cambio de aceite", precio: "250.00", metodo_pago: "efectivo", placa: null,
      estado: "rechazado", venta_id: null, decidido_en: "2026-11-17T12:00:00Z", rechazo_motivo: "No llegó el dinero", occurred_at: "2026-11-17T10:00:00Z", creado_en: "2026-11-17T10:00:01Z" })));
    assert.deepEqual(l, { mecanicoUid: "m-1", mecanicoNombre: "Luis", descripcion: "Cambio de aceite", precio: 250, metodoPago: "efectivo", placa: "", estado: "rechazado", ventaUid: null,
      decididoEn: Date.parse("2026-11-17T12:00:00Z"), rechazoMotivo: "No llegó el dinero", ocurrioEn: Date.parse("2026-11-17T10:00:00Z"), fotoPath: null });
    assert.deepEqual(JSON.parse(JSON.stringify(m.aCloud({ descripcion: "x" }))), {});
  });
});

describe("3.17 PARTE B · Taller · confirmar o rechazar trabajos rápidos y mecánico en «Cobrar servicio»", () => {
  const TR = "00000000-0000-4000-9000-0000000000b7";
  test("confirmarTrabajoRapido arma confirmar_trabajo_rapido por el outbox (sin PIN, sin crea)", () => {
    const a = K.confirmarTrabajoRapido({ trabajoUid: TR, deviceId: "dev-1" });
    assert.equal(a.rpc, "confirmar_trabajo_rapido");
    assert.deepEqual(JSON.parse(JSON.stringify(a.meta)), { entidad: "trabajos_rapidos", uid: TR });
    assert.deepEqual(JSON.parse(JSON.stringify(a.params)), { p_id: TR, p_device: "dev-1" });
    assert.equal(K.confirmarTrabajoRapido({ trabajoUid: TR }).params.p_device, null);
    falla(() => K.confirmarTrabajoRapido({}), /identidad en la nube/);
    falla(() => K.confirmarTrabajoRapido({ trabajoUid: "" }), /identidad en la nube/);
  });
  test("rechazarTrabajoRapido arma rechazar_trabajo_rapido con el motivo recortado (mínimo 3 caracteres)", () => {
    const a = K.rechazarTrabajoRapido({ trabajoUid: TR, motivo: "  No llegó el dinero ", deviceId: "dev-1" });
    assert.equal(a.rpc, "rechazar_trabajo_rapido");
    assert.deepEqual(JSON.parse(JSON.stringify(a.meta)), { entidad: "trabajos_rapidos", uid: TR });
    assert.deepEqual(JSON.parse(JSON.stringify(a.params)), { p_id: TR, p_motivo: "No llegó el dinero", p_device: "dev-1" });
    falla(() => K.rechazarTrabajoRapido({ motivo: "No llegó" }), /identidad en la nube/);
    for (const motivo of ["", "  ", "ab", " a ", null, undefined]) falla(() => K.rechazarTrabajoRapido({ trabajoUid: TR, motivo }), /motivo/i);
  });
  test("confirmar y rechazar NO piden PIN: el motor los deja entrar a la cola", () => {
    const P = ctx.SyncEngine.puras;
    for (const rpc of ["confirmar_trabajo_rapido", "rechazar_trabajo_rapido"]) {
      assert.ok(!P.ACCIONES_CON_PIN.includes(rpc), rpc);
      assert.doesNotThrow(() => P.verificarSinPin(rpc, { p_id: TR }));
    }
  });
  test("venta con mecanicoUid manda p_mecanico_id; sin él manda null (la nube la deja a nombre de quien cobra)", () => {
    const base = { items: [{ nombre: "Cambio de aceite", cantidad: 1, precio: 250 }], metodoPago: "efectivo", efectivoRecibido: 250, ocurrioEn: "2026-11-17T10:00:00Z" };
    assert.equal(K.venta({ ...base, mecanicoUid: "mec-uuid" }).params.p_mecanico_id, "mec-uuid");
    for (const mecanicoUid of [undefined, null, ""]) {
      const p = K.venta({ ...base, mecanicoUid }).params;
      assert.ok("p_mecanico_id" in p); assert.equal(p.p_mecanico_id, null);
    }
  });
  test("carrito del TPV: la venta va al mecánico solo si TODOS los servicios tienen el mismo (los productos no cuentan) y llega a p_mecanico_id", () => {
    const M = ctx.SyncFinanzas.mecanicoDeVenta;
    const uno = { id: "mec-1", nombre: "Mec Uno" }, dos = { id: "mec-2", nombre: "Mec Dos" };
    const srv = (mecanico) => ({ inventarioId: null, nombre: "Servicio", cantidad: 1, precio: 100, ...(mecanico ? { mecanico } : {}) });
    const prod = { inventarioId: 7, inventarioUid: INV, nombre: "Filtro", cantidad: 1, precio: 50 };
    const plano = (x) => JSON.parse(JSON.stringify(x));
    assert.deepEqual(plano(M([])), { mecanico: null, mezcla: false });
    assert.deepEqual(plano(M([prod])), { mecanico: null, mezcla: false }, "solo productos: sin mecánico");
    assert.deepEqual(plano(M([srv(uno), prod, srv(uno)])), { mecanico: uno, mezcla: false });
    assert.deepEqual(plano(M([srv(null)])), { mecanico: null, mezcla: false }, "«Sin mecánico»");
    assert.deepEqual(plano(M([srv(uno), srv(dos)])), { mecanico: null, mezcla: true }, "dos mecánicos distintos");
    assert.deepEqual(plano(M([srv(uno), srv(null)])), { mecanico: null, mezcla: true }, "uno con mecánico y otro sin");
    // el camino del carrito: el resultado alimenta construir.venta → p_mecanico_id
    const items = [srv(uno), prod];
    assert.equal(K.venta({ items, metodoPago: "efectivo", efectivoRecibido: 150, mecanicoUid: M(items).mecanico?.id }).params.p_mecanico_id, "mec-1");
    const mezcla = [srv(uno), srv(dos)];
    assert.equal(K.venta({ items: mezcla, metodoPago: "efectivo", efectivoRecibido: 200, mecanicoUid: M(mezcla).mecanico?.id }).params.p_mecanico_id, null);
  });
});
