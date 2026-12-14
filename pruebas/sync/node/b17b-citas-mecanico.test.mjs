// 3.17.1 · citas del mecánico en Mi Trabajo (taller-demo/citas-mecanico.js REAL, en vm).
//   node --test pruebas/sync/node/b17b-citas-mecanico.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const DEMO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../taller-demo");
const ctx = { crypto }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(DEMO, "citas-mecanico.js"), "utf8"), ctx);
const CM = ctx.CitasMecanico;
const plano = (x) => JSON.parse(JSON.stringify(x));   // objetos del vm → comparables con deepEqual
const HOY = "2026-12-11";
const base = { fecha: "2026-12-12", hora: "09:30", motivo: " Cambio de aceite ", nombre: " Ana ", telefono: " 9911-2233 ", paraMi: true, deviceId: "tel-1" };

test("agendar: arma la RPC con sus parámetros limpios, uid y op_id nuevos en cada llamada", () => {
  const a = CM.agendar(base, HOY), b = CM.agendar(base, HOY);
  assert.equal(a.rpc, "agendar_cita_mecanico");
  assert.deepEqual(plano(a.params), { p_id: a.meta.uid, p_fecha: "2026-12-12", p_hora: "09:30", p_motivo: "Cambio de aceite", p_nombre: "Ana",
    p_telefono: "9911-2233", p_para_mi: true, p_device: "tel-1" });
  assert.equal(a.meta.entidad, "citas"); assert.equal(a.meta.crea, true);
  assert.match(a.meta.op_id, /^[0-9a-f-]{36}$/);
  assert.notEqual(a.meta.uid, b.meta.uid); assert.notEqual(a.meta.op_id, b.meta.op_id);
});

test("agendar: «sin asignar» y teléfono vacío viajan como false y null; conserva un uid dado", () => {
  const a = CM.agendar({ ...base, paraMi: false, telefono: "  ", uid: "u-1" }, HOY);
  assert.equal(a.params.p_para_mi, false); assert.equal(a.params.p_telefono, null); assert.equal(a.params.p_id, "u-1");
});

test("agendar: valida igual que el servidor", () => {
  assert.throws(() => CM.agendar({ ...base, fecha: "2026-12-10" }, HOY), /La fecha ya pasó/);
  assert.throws(() => CM.agendar({ ...base, hora: "9:30" }, HOY), /HH:MM/);
  assert.throws(() => CM.agendar({ ...base, hora: "24:00" }, HOY), /HH:MM/);
  assert.throws(() => CM.agendar({ ...base, motivo: "ab" }, HOY), /Escribe el motivo/);
  assert.throws(() => CM.agendar({ ...base, nombre: " " }, HOY), /Escribe el nombre del cliente/);
  assert.equal(CM.validarCita(base, HOY), null);
  assert.equal(CM.validarCita({ ...base, fecha: HOY }, HOY), null, "hoy se puede");
});

test("mover y cancelar: conservan el uid de la cita, op_id nuevo; cancelar exige motivo", () => {
  const m = CM.mover({ uid: "c-1", fecha: "2026-12-13", hora: "10:00", deviceId: "tel-1" }, HOY);
  assert.equal(m.rpc, "mover_cita_mecanico");
  assert.deepEqual(plano(m.params), { p_id: "c-1", p_fecha: "2026-12-13", p_hora: "10:00", p_device: "tel-1" });
  assert.equal(m.meta.uid, "c-1"); assert.equal(m.meta.entidad, "citas"); assert.ok(!m.meta.crea);
  assert.throws(() => CM.mover({ uid: "c-1", fecha: "2026-12-01", hora: "10:00" }, HOY), /La fecha ya pasó/);
  const c = CM.cancelar({ uid: "c-1", motivo: " No puede venir ", deviceId: "tel-1" });
  assert.deepEqual(plano(c.params), { p_id: "c-1", p_motivo: "No puede venir", p_device: "tel-1" });
  assert.throws(() => CM.cancelar({ uid: "c-1", motivo: "  " }), /motivo/);
  assert.throws(() => CM.mover({ fecha: "2026-12-13", hora: "10:00" }, HOY), /identidad/);
});

test("agruparAgenda: por día (Hoy, Mañana, fecha corta), ordenado por fecha y hora; solo las suyas se pueden editar", () => {
  const citas = [
    { uid: "3", fecha: "2026-12-14", hora: "08:00", esMia: false },
    { uid: "2", fecha: "2026-12-12", hora: "11:00", esMia: true },
    { uid: "1", fecha: "2026-12-11", hora: "15:00", esMia: true },
    { uid: "4", fecha: "2026-12-12", hora: "09:00", esMia: false },
  ];
  const g = plano(CM.agruparAgenda(citas, HOY));
  assert.deepEqual(g.map((d) => d.etiqueta), ["Hoy", "Mañana", "lun 14 dic"]);
  assert.deepEqual(g.map((d) => d.citas.map((c) => c.uid)), [["1"], ["4", "2"], ["3"]]);
  assert.deepEqual(g[1].citas.map((c) => c.puedoEditar), [false, true]);
});
