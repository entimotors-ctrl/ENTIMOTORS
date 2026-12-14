// 3.17.1 · pedidos 12 y 13: cómo quedó cobrada una orden (manda la NUBE, no lo que se tocó después en el teléfono) y el cierre de caja
// de cualquier día. Cálculo puro de finanzas-calc.js + el mapper de órdenes.
//   node --test pruebas/sync/node/b17c-cobro-cierre.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ctx = vm.createContext({ console, Intl, Date, Math, JSON });
for (const f of ["fecha-negocio.js", "finanzas-calc.js", "sync-mappers.js"]) vm.runInContext(fs.readFileSync(path.join(RAIZ, "taller-demo", f), "utf8"), ctx, { filename: f });
const C = ctx.FinanzasCalc, F = ctx.FechaNegocio, J = (x) => JSON.parse(JSON.stringify(x));
const items = [{ cantidad: 2, precio: 540 }, { cantidad: 1, precio: 650 }];   // 1730

test("sin finalizar: lo elegido en el teléfono, y NADA está registrado", () => {
  assert.deepEqual(J(C.cobroOrden({ estado: "entregado", items, tipoCobro: "credito", abonoInicial: 1000, abonoMetodo: "transferencia" })),
    { registrado: false, tipo: "credito", metodo: "transferencia", total: 1730, abono: 1000, saldo: 730, perdido: null });
  assert.equal(C.cobroOrden({ estado: "entregado", items }).tipo, "contado");
  assert.equal(C.cobroOrden({ items, tipoCobro: "credito", abonoInicial: 5000 }).abono, 1730, "el abono nunca pasa del total");
});

test("el caso real: finalizada de CONTADO en la nube y «Crédito, abonó 1000» tocado después → manda la nube y se avisa de lo perdido", () => {
  const c = J(C.cobroOrden({ finalizada: true, items, cobroNube: { tipo: "contado", metodo: "efectivo", abono: 0 }, tipoCobro: "credito", abonoInicial: 1000 }));
  assert.equal(c.registrado, true); assert.equal(c.tipo, "contado"); assert.equal(c.saldo, 0);
  assert.deepEqual(c.perdido, { abono: 1000, saldo: 730 });
});

test("finalizada a crédito: no hay aviso; sin dato de la nube todavía se enseña lo local", () => {
  const c = J(C.cobroOrden({ finalizada: true, items, cobroNube: { tipo: "credito", metodo: "efectivo", abonoMetodo: "tarjeta", abono: 1000 }, tipoCobro: "credito", abonoInicial: 1000 }));
  assert.equal(c.tipo, "credito"); assert.equal(c.abono, 1000); assert.equal(c.metodo, "tarjeta"); assert.equal(c.perdido, null);
  assert.equal(C.cobroOrden({ finalizada: true, items, tipoCobro: "credito", abonoInicial: 1000 }).perdido, null);
  // orden guardada por una versión anterior (aún sin cobroNube): si se sabe que no hay crédito en la nube, se cobró de contado
  const v = J(C.cobroOrden({ finalizada: true, items, tipoCobro: "credito", abonoInicial: 1000 }, { sinCredito: true }));
  assert.equal(v.tipo, "contado"); assert.deepEqual(v.perdido, { abono: 1000, saldo: 730 });
});

test("el mapper del Taller baja el cobro de la nube y nunca lo sube", () => {
  const m = ctx.ENTIMOTORS_SYNC_MAPPERS.ordenes;
  const l = J(m.aLocal({ estado: "entregado", finalizada: true, tipo_cobro: "credito", metodo_pago: "efectivo", abono_inicial: "1000.00", abono_metodo: "tarjeta" }));
  assert.deepEqual(l.cobroNube, { tipo: "credito", metodo: "efectivo", abono: 1000, abonoMetodo: "tarjeta" });
  assert.equal(J(m.aLocal({ estado: "entregado", tipo_cobro: null })).cobroNube, null, "reabierta: la nube lo limpió");
  assert.ok(m.soloServidor.includes("cobroNube"));
  assert.ok(!("tipo_cobro" in m.aCloud({ cobroNube: { tipo: "contado" }, tipoCobro: "credito" })));
});

const mov = (iso, tipo, categoria, monto, metodoPago = "efectivo") => ({ id: iso, fechaISO: iso, tipo, categoria, monto, metodoPago });
test("cierre de un día de Honduras: apertura aparte, métodos, y las 18:00–23:59 cuentan en su día", () => {
  const movs = [
    mov("2026-12-11T14:55:10Z", "ingreso", "Apertura de caja", 1356),
    mov("2026-12-11T17:08:46Z", "ingreso", "Venta mostrador", 400),
    mov("2026-12-11T23:53:07Z", "ingreso", "Servicio taller", 2340, "transferencia"),
    mov("2026-12-12T05:30:00Z", "ingreso", "Cobro de crédito", 100),          // 23:30 del día 11 en Honduras
    mov("2026-12-11T20:00:00Z", "egreso", "Compra de repuestos", 300),
    mov("2026-12-12T14:00:00Z", "ingreso", "Venta mostrador", 999),           // ya es el día 12
  ];
  const c = J(C.cierre(movs, "2026-12-11", F));
  assert.equal(c.movs.length, 5);
  assert.equal(c.apertura, 1356); assert.equal(c.ingresos, 2840); assert.equal(c.egresos, 300); assert.equal(c.neto, 2540);
  assert.equal(c.efectivoEnCaja, 1556, "apertura + efectivo que entró − efectivo que salió");
  assert.deepEqual(c.porMetodo, { efectivo: 500, transferencia: 2340, tarjeta: 0 });
  assert.deepEqual(c.porCategoria, [{ categoria: "Servicio taller", monto: 2340 }, { categoria: "Venta mostrador", monto: 400 }, { categoria: "Cobro de crédito", monto: 100 }]);
  assert.equal(J(C.cierre(movs, "2026-12-01", F)).movs.length, 0);
});
test("cierre: una venta anulada se descuenta de su categoría y del efectivo; «Cierre de caja» no es un gasto", () => {
  const movs = [{ uid: "v", ...mov("2026-12-11T17:00:00Z", "ingreso", "Venta mostrador", 400) },
    { uid: "r", reversoDe: "v", ...mov("2026-12-11T18:00:00Z", "egreso", "Reverso", 400) },
    mov("2026-12-11T19:00:00Z", "ingreso", "Venta mostrador", 50), mov("2026-12-12T01:00:00Z", "egreso", "Cierre de caja", 50)];
  const c = J(C.cierre(movs, "2026-12-11", F));
  assert.equal(c.ingresos, 450); assert.equal(c.devuelto, 400); assert.equal(c.egresos, 0); assert.equal(c.neto, 50);
  assert.equal(c.efectivoEnCaja, 50); assert.deepEqual(c.porCategoria, [{ categoria: "Venta mostrador", monto: 50 }]);
});
test("pedido 14: mano de obra, repuestos y lo viejo sin clasificar, sin adivinar por el nombre", () => {
  assert.deepEqual(J(C.desglose([{ tipo: "mano_obra", cantidad: 1, precio: 650 }, { tipo: "repuesto_manual", cantidad: 2, precio: 70 }, { tipo: "repuesto_inventario", cantidad: 1, precio: 60 },
    { nombre: "Mano de obra", cantidad: 1, precio: 100 }, { inventarioUid: "u", cantidad: 1, precio: 5 }, { origenInventarioId: 3, cantidad: 1, precio: 5 }])),
    { manoObra: 650, repuestos: 210, sinClasificar: 100, total: 960 });
});
test("pedido 16: aviso de costo y costo por unidad desde el total de la factura", () => {
  assert.deepEqual(J(C.cambioCosto(100, 120, 150)), { sentido: "subio", diferencia: 20, porcentaje: 20, ganancia: 30, pierde: false });
  assert.equal(C.cambioCosto(100, 90, 150).sentido, "bajo"); assert.equal(C.cambioCosto(100, 100, 150).sentido, "igual");
  assert.equal(C.cambioCosto(0, 90, 150).sentido, "nuevo", "sin costo anterior no hay con qué comparar");
  assert.equal(C.cambioCosto(100, 160, 150).pierde, true);
  assert.equal(C.costoUnitario(600, 5), 120); assert.equal(C.costoUnitario(100, 3), 33.33); assert.equal(C.costoUnitario(100, 0), null);
});
