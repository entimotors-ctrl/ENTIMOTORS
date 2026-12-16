// ALCANCE HONESTO · contrato de 3.17.1 (árbol de trabajo). El de 3.17.0 (16h) sigue vigente sobre b8f414e. README, CHANGELOG y panel técnico
// (1) dicen la versión y las cachés REALES, (2) describen el alcance real —sync-17b, sync-17c y frontends—, (3) no llevan datos privados y
// (4) conservan la historia de 3.17.0 hacia atrás tal cual quedó.
// 3.17.2: contrato de 3.17.1 → se ejecuta sobre la instantánea del commit 98d1926 (PRIMER import). El de 3.17.2 está en 16j-alcance-3.17.2.
import "./helpers/usar-3171.mjs";
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { leer, RELEASE_CONGELADA } from "./helpers/entorno.mjs";
import { raiz3170 } from "./helpers/congelado-3.17.0.mjs";

const README = leer("README.md"), CHANGELOG = leer("CHANGELOG.md"), APP = leer("app.js"), SW = leer("sw.js"), PANEL = leer("panel-tecnico.html");
const PRIVADO = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|ADMIN_PASSWORD|service_role|JWT|supabase\.co|onrender\.com/i;
const ANTES = (f) => fs.readFileSync(path.join(raiz3170(), "taller-demo", f), "utf8");

describe("README.md · 3.17.1", () => {
  test("se ejecuta sobre la instantánea de 3.17.1 (98d1926); la misma versión en README, app.js, caché y panel técnico", () => {
    assert.equal(RELEASE_CONGELADA, "3.17.1");
    assert.match(APP, /const VERSION_APP = "3\.17\.1";/); assert.match(SW, /const CACHE_NAME = "entimotors-v3\.17\.1";/);
    assert.match(README, /\*\*Versión actual:\*\* 3\.17\.1 ·/); assert.match(PANEL, /id="version">3\.17\.1</);
  });
  test("«Novedades de 3.17.1» va primero y dice lo que entrega y las migraciones", () => {
    const i = README.indexOf("## Novedades de 3.17.1"); assert.ok(i > 0 && i < README.indexOf("## Novedades de 3.17.0"));
    const sec = README.slice(i, README.indexOf("\n---", i));
    for (const t of ["Citas del mecánico", "Fotos en la nube", "Cierre de caja", "proveedor", "`sync-17b-citas-fotos.sql`", "`sync-17c-inventario-tipos.sql`", "antes", "3.16.2-vuelta",
      "`entimotors-v3.17.1`", "`entimotors-mitrabajo-v3.17.1`", "La actualización no es automática"]) assert.ok(sec.includes(t), t);
    assert.doesNotMatch(sec, PRIVADO);
  });
  test("la tabla de productos usa las cachés 3.17.1 y la guía apunta al contrato vigente y a la instantánea de 3.17.0", () => {
    for (const t of ["| `entimotors-v3.17.1` |", "| `entimotors-mitrabajo-v3.17.1` |", "01-pwa-3.17.1.test.mjs", "`b8f414e`", "`faee512`"]) assert.ok(README.includes(t), t);
    assert.ok(!/\| `entimotors-(mitrabajo-)?v3\.17\.0` \|/.test(README));
  });
  test("las Novedades de 3.17.0 y lo anterior se conservan BYTE A BYTE", () => {
    const desde = (t) => t.slice(t.indexOf("## Novedades de 3.17.0"), t.indexOf("## Dos productos, dos orígenes"));
    assert.equal(desde(README), desde(ANTES("README.md")));
  });
});

describe("CHANGELOG.md · entrada 3.17.1", () => {
  const i = CHANGELOG.indexOf("## 3.17.1"), j = CHANGELOG.indexOf("## 3.17.0"), E = CHANGELOG.slice(i, j);
  test("es la PRIMERA entrada, declara el alcance y nombra cambios y pruebas", () => {
    assert.equal(CHANGELOG.indexOf("## "), i); assert.ok(j > i);
    for (const t of ["Alcance: base de datos y frontends", "`sync-17b-citas-fotos.sql`", "`sync-17c-inventario-tipos.sql`", "cambio 4", "cambios 12 y 13", "cambios 14, 15 y 16", "ANTES",
      "3.16.2-vuelta", "b17b-fotos-app-real", "01-pwa-3.17.1", "16i-alcance-3.17.1", "26h-manifest-3.17.1", "`entimotors-v3.17.1`"]) assert.ok(E.includes(t), t);
    assert.doesNotMatch(E, PRIVADO);
  });
  test("la historia desde 3.17.0 hacia atrás queda BYTE A BYTE igual", () => {
    const a = ANTES("CHANGELOG.md"); assert.equal(CHANGELOG.slice(j), a.slice(a.indexOf("## 3.17.0")));
  });
});
