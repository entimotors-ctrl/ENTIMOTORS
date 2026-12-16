// 3.17.2 · pedidos 19, 20 y 21 del cliente: la venta rápida y el crédito de mostrador ya no van ENTEROS a «Negocio».
// La mano de obra y el trabajo rápido del mecánico van al TALLER (y al mecánico, si la venta está a su nombre); el repuesto, al NEGOCIO.
// app.js + finanzas-calc.js REALES (calcularProduccion, abrirDetalleArea), con la base falsa de helpers/flujos.mjs.
//   node --test pruebas/multiusuario/27-taller-negocio-3172.test.mjs
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { nuevoEntorno, dbFalsa } from "./helpers/flujos.mjs";
import { UUID } from "./helpers/supabase-mock.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const DEMO = path.resolve(AQUI, "../../taller-demo");
const json = (x) => JSON.parse(JSON.stringify(x));
const rango = ["2099-01-01", "2099-12-31"], t = Date.parse("2099-06-15T12:00:00Z"), dia = "2099-06-15T12:00:00.000Z";
const MEC = UUID(3), MEC2 = UUID(4), CAJERO = UUID(5);

describe("FinanzasCalc.ladoRenglonVenta (regla única)", () => {
  const ctx = {}; vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(DEMO, "finanzas-calc.js"), "utf8"), ctx);
  const lado = ctx.FinanzasCalc.ladoRenglonVenta;
  test("mano de obra → taller; repuesto manual y del inventario → negocio", () => {
    assert.equal(lado({ tipo: "mano_obra" }), "taller");
    assert.equal(lado({ tipo: "repuesto_manual" }), "negocio");
    assert.equal(lado({ tipo: "repuesto_inventario" }), "negocio");
  });
  test("sin tipo: con producto (uid de la nube, id local u origen) → negocio; sin producto → null (NO se adivina: lo decide la venta)", () => {
    assert.equal(lado({ inventarioUid: "x" }), "negocio");
    assert.equal(lado({ inventarioId: 7 }), "negocio");
    assert.equal(lado({ inventarioId: 0 }), "negocio", "el id 0 también es un producto");
    assert.equal(lado({ origenInventarioId: 3 }), "negocio");
    assert.equal(lado({ nombre: "Cambio de aceite", inventarioId: null, inventarioUid: null }), null);
    assert.equal(lado({}), null);
  });
  test("el tipo manda sobre el producto (un repuesto manual nunca es taller; mano de obra con producto raro sigue siendo taller)", () => {
    assert.equal(lado({ tipo: "repuesto_manual", inventarioUid: null }), "negocio");
    assert.equal(lado({ tipo: "mano_obra", inventarioUid: "x" }), "taller");
  });
});

describe("calcularProduccion · venta rápida repartida por renglón", () => {
  const venta = (o) => ({ id: o.id, uid: "v" + o.id, fechaISO: dia, anulada: false, items: [], ...o });
  const calcular = async ({ ordenes = [], ventas = [], creditos = [], trabajos = [] }) => {
    const e = nuevoEntorno(); dbFalsa(e, { ordenes, ventas_rapidas: ventas, creditos });
    return { e, r: await e.win.calcularProduccion(...rango, { ordenesTodas: ordenes, ventasTodas: ventas, creditosTodos: creditos, trabajosRapidos: trabajos }) };
  };

  test("PEDIDO 19: venta con mano de obra + repuesto fuera de inventario → cada parte a su lado; total igual", async () => {
    const { r } = await calcular({ ventas: [venta({ id: 1, mecanicoId: CAJERO, mecanico: "Caja", items: [
      { nombre: "Cambio de cadena", tipo: "mano_obra", cantidad: 1, precio: 150 },
      { nombre: "Espejo", tipo: "repuesto_manual", cantidad: 2, precio: 80 },
      { nombre: "Aceite", tipo: "repuesto_inventario", inventarioUid: "inv", cantidad: 1, precio: 200 }] })] });
    assert.equal(r.taller, 150); assert.equal(r.negocio, 360); assert.equal(r.total, 510);
    assert.equal(r.tallerVentas, 150); assert.equal(r.negocioVentas, 360);
    assert.equal(r.porMecanico.length, 0, "sin mecánico (a nombre de la caja) no es trabajo de nadie");
  });

  test("PEDIDO 21: el trabajo rápido confirmado (renglón SIN tipo, venta a nombre del mecánico) es TALLER y suma al mecánico", async () => {
    const { r } = await calcular({
      ordenes: [{ id: 9, finalizada: false, mecanicoId: MEC, mecanico: "Ana", items: [] }],
      ventas: [venta({ id: 2, mecanicoId: MEC, mecanico: "Ana", clienteNombre: "Trabajo rápido · HAA-1", items: [{ nombre: "Ajuste de frenos", cantidad: 1, precio: 250, inventarioUid: null }] })],
      trabajos: [{ uid: "t1", ventaUid: "v2", mecanicoUid: MEC, mecanicoNombre: "Ana", placa: "HAA-1", estado: "confirmado" }] });
    assert.equal(r.taller, 250); assert.equal(r.negocio, 0);
    const ana = r.porMecanico.find((m) => m.mecanicoId === MEC);
    assert.deepEqual([ana.completados, ana.manoObra, ana.producido, ana.pendientes], [1, 250, 250, 1]);
    assert.equal(ana.sueltos.length, 1); assert.equal(ana.sueltos[0].trabajoRapido, true);
    assert.equal(r.detalle.ventasTaller[0].trabajo.placa, "HAA-1");
  });

  test("«Cobrar servicio» con mecánico conocido solo por sus trabajos rápidos → cuenta al mecánico", async () => {
    const { r } = await calcular({
      ventas: [venta({ id: 3, mecanicoId: MEC2, mecanico: "Luis", items: [{ nombre: "Revisión", tipo: "mano_obra", cantidad: 1, precio: 100 }] })],
      trabajos: [{ uid: "t9", ventaUid: null, mecanicoUid: MEC2, mecanicoNombre: "Luis", estado: "por_confirmar" }] });
    assert.equal(r.porMecanico.length, 1); assert.equal(r.porMecanico[0].nombre, "Luis"); assert.equal(r.porMecanico[0].manoObra, 100);
  });

  test("una venta a nombre de alguien que NO es mecánico (la caja) suma al taller pero no crea fila de mecánico", async () => {
    const { r } = await calcular({ ventas: [venta({ id: 4, mecanicoId: CAJERO, mecanico: "Caja", items: [{ nombre: "Lavado", tipo: "mano_obra", cantidad: 1, precio: 60 }] })] });
    assert.equal(r.taller, 60); assert.equal(r.porMecanico.length, 0);
  });

  test("ventas VIEJAS sin tipo: sin mecánico se quedan en Negocio como siempre (83 renglones, L 18 291 en producción); a nombre de un mecánico son taller; anuladas y fuera de rango no cuentan", async () => {
    const { r } = await calcular({
      ordenes: [{ id: 9, finalizada: false, mecanicoId: MEC, mecanico: "Ana", items: [] }],
      ventas: [
        venta({ id: 5, mecanicoId: CAJERO, items: [{ nombre: "Cobrado como servicio (¿qué era?)", cantidad: 1, precio: 40 }, { nombre: "Bujía", inventarioUid: "b", cantidad: 1, precio: 60 }] }),
        venta({ id: 51, mecanicoId: MEC, mecanico: "Ana", items: [{ nombre: "Servicio viejo de Ana", cantidad: 1, precio: 70 }] }),
        venta({ id: 6, anulada: true, items: [{ nombre: "Anulada", tipo: "mano_obra", cantidad: 1, precio: 999 }] }),
        venta({ id: 7, fechaISO: "2098-01-01T12:00:00.000Z", items: [{ nombre: "Otro año", tipo: "mano_obra", cantidad: 1, precio: 777 }] })] });
    assert.equal(r.taller, 70); assert.equal(r.negocio, 100);
    assert.equal(r.porMecanico.find((m) => m.mecanicoId === MEC).manoObra, 70);
  });

  test("crédito de mostrador: igual que la venta; el crédito que nace de una orden NO se suma otra vez", async () => {
    const credito = (o) => ({ id: o.id, uid: "c" + o.id, fechaISO: dia, anulado: false, ...o });
    const { r } = await calcular({ creditos: [
      credito({ id: 1, origen: "pos", items: [{ nombre: "Pintura", tipo: "mano_obra", cantidad: 1, precio: 500 }, { nombre: "Casco", tipo: "repuesto_manual", cantidad: 1, precio: 300 }] }),
      credito({ id: 2, origen: "orden", items: [{ nombre: "De una orden", tipo: "mano_obra", cantidad: 1, precio: 1000 }] })] });
    assert.equal(r.taller, 500); assert.equal(r.negocio, 300);
    assert.equal(r.detalle.ventasTaller[0].origen, "credito");
  });

  test("PEDIDO 24 · orden de taller: su mano de obra al Taller y sus repuestos al Negocio; «negocio» entera al Negocio; Total sin duplicar", async () => {
    const fin = (o) => ({ finalizada: true, finalizadoEn: t, ...o });
    const { r } = await calcular({
      ordenes: [fin({ id: 1, mecanicoId: MEC, mecanico: "Ana", items: [{ tipo: "mano_obra", cantidad: 1, precio: 300 }, { tipo: "repuesto_inventario", cantidad: 1, precio: 200 }] }),
                fin({ id: 2, origenTrabajo: "negocio", items: [{ tipo: "mano_obra", cantidad: 1, precio: 100 }] })],
      ventas: [venta({ id: 8, items: [{ tipo: "repuesto_manual", cantidad: 1, precio: 50 }] })] });
    assert.equal(r.taller, 300); assert.equal(r.negocio, 350); assert.equal(r.total, 650);
    assert.deepEqual([r.tallerOrdenes, r.negocioRepuestosOrdenes, r.negocioOrdenes], [300, 200, 100]);
    assert.equal(r.detalle.repuestosOrdenes[0].o.id, 1);
    const ana = r.porMecanico[0]; assert.deepEqual([ana.completados, ana.manoObra, ana.repuestos, ana.producido], [1, 300, 200, 500]);
  });
});

describe("PEDIDO 20 · tocar «Taller» / «Negocio» abre la lista y su suma es el número del cuadro", () => {
  const venta = (o) => ({ id: o.id, uid: "v" + o.id, fechaISO: dia, anulada: false, ...o });
  const fin = (o) => ({ finalizada: true, finalizadoEn: t, clienteId: 1, motoId: 1, ...o });
  async function preparar() {
    const ordenes = [fin({ id: 1, mecanicoId: MEC, mecanico: "Ana", items: [{ nombre: "MO", tipo: "mano_obra", cantidad: 1, precio: 300 }, { nombre: "Filtro", tipo: "repuesto_inventario", cantidad: 1, precio: 120 }] }),
                     fin({ id: 2, origenTrabajo: "negocio", items: [{ nombre: "Venta orden", tipo: "repuesto_inventario", cantidad: 1, precio: 90 }] })];
    const ventas = [venta({ id: 3, mecanicoId: MEC, mecanico: "Ana", items: [{ nombre: "Trabajo rápido X", cantidad: 1, precio: 250 }, { nombre: "Tornillo", tipo: "repuesto_manual", cantidad: 3, precio: 10 }] })];
    const e = nuevoEntorno(); dbFalsa(e, { ordenes, ventas_rapidas: ventas, creditos: [], motos: [{ id: 1, marca: "Honda", modelo: "XR" }], clientes: [{ id: 1, nombre: "Cliente Uno" }] });
    const r = await e.win.calcularProduccion(...rango, { ordenesTodas: ordenes, ventasTodas: ventas, creditosTodos: [], trabajosRapidos: [] });
    return { e, r };
  }
  const montos = (html) => [...html.matchAll(/<b style="white-space:nowrap;">L\.?\s?([\d,]+(?:\.\d+)?)<\/b>/g)].map((m) => Number(m[1].replace(/,/g, "")));

  test("Taller: la MANO DE OBRA de la orden de taller + la de la venta rápida; ni sus repuestos ni nada del negocio", async () => {
    const { e, r } = await preparar();
    assert.equal(r.taller, 550); assert.equal(r.negocio, 240);
    await e.win.abrirDetalleArea("taller", r, ...rango);
    const html = e.win.document.getElementById("mecTrabajoLista").innerHTML;
    assert.equal(montos(html).reduce((s, x) => s + x, 0), 550, html);
    assert.match(html, /Orden #1/); assert.doesNotMatch(html, /Orden #2/); assert.match(html, /Trabajo rápido X/); assert.doesNotMatch(html, /Tornillo/);
    assert.doesNotMatch(html, /Filtro/, "el repuesto de la orden de taller ya no sale en Taller");
    assert.match(e.win.document.getElementById("mecTrabajoNombre").textContent, /Taller/);
    assert.ok(e.win.document.getElementById("modalMecanicoTrabajo").classList.contains("active"));
  });

  test("Negocio: los repuestos de la orden de taller + la orden «negocio» + solo los repuestos de la venta rápida", async () => {
    const { e, r } = await preparar();
    await e.win.abrirDetalleArea("negocio", r, ...rango);
    const html = e.win.document.getElementById("mecTrabajoLista").innerHTML;
    assert.equal(montos(html).reduce((s, x) => s + x, 0), 240, html);
    assert.match(html, /Orden #2/); assert.match(html, /Tornillo/); assert.doesNotMatch(html, /Trabajo rápido X/);
    assert.match(html, /Repuestos de órdenes de taller/); assert.match(html, /Orden #1/); assert.match(html, /Filtro/); assert.doesNotMatch(html, />MO ·/, "la mano de obra de la orden no sale en Negocio");
  });
});
