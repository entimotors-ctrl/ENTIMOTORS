// ALCANCE HONESTO · contrato de 3.17.2 (árbol de trabajo). El de 3.17.1 (16i) sigue vigente sobre 98d1926. README, CHANGELOG y panel técnico
// (1) dicen la versión y las cachés REALES, (2) describen el alcance real —sync-17d, sync-17e y frontends—, (3) no llevan datos privados y
// (4) conservan la historia de 3.17.1 hacia atrás tal cual quedó.
// 3.17.3: contrato de 3.17.2 → se ejecuta sobre la instantánea del commit 2a159e2 (PRIMER import). El de 3.17.3 está en 16k-alcance-3.17.3.
import "./helpers/usar-3172.mjs";
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { leer, RELEASE_CONGELADA } from "./helpers/entorno.mjs";
import { raiz3171 } from "./helpers/congelado-3.17.1.mjs";

const README = leer("README.md"), CHANGELOG = leer("CHANGELOG.md"), APP = leer("app.js"), SW = leer("sw.js"), PANEL = leer("panel-tecnico.html");
const PRIVADO = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|ADMIN_PASSWORD|service_role|JWT|supabase\.co|onrender\.com/i;
const ANTES = (f) => fs.readFileSync(path.join(raiz3171(), "taller-demo", f), "utf8");

describe("README.md · 3.17.2", () => {
  test("se ejecuta sobre la instantánea de 3.17.2 (2a159e2); la misma versión en README, app.js, caché y panel técnico", () => {
    assert.equal(RELEASE_CONGELADA, "3.17.2");
    assert.match(APP, /const VERSION_APP = "3\.17\.2";/); assert.match(SW, /const CACHE_NAME = "entimotors-v3\.17\.2";/);
    assert.match(README, /\*\*Versión actual:\*\* 3\.17\.2 ·/); assert.match(PANEL, /id="version">3\.17\.2</);
  });
  test("«Novedades de 3.17.2» va primero y dice lo que entrega y las migraciones", () => {
    const i = README.indexOf("## Novedades de 3.17.2"); assert.ok(i > 0 && i < README.indexOf("## Novedades de 3.17.1"));
    const sec = README.slice(i, README.indexOf("\n---", i));
    for (const t of ["Mi rendimiento", "Taller y Negocio", "El cajero crea productos", "`sync-17d-rendimiento-mecanico.sql`", "`sync-17e-inventario-cajero.sql`", "antes",
      "`entimotors-v3.17.2`", "`entimotors-mitrabajo-v3.17.2`", "La actualización no es automática"]) assert.ok(sec.includes(t), t);
    assert.doesNotMatch(sec, PRIVADO);
  });
  test("la tabla de productos usa las cachés 3.17.2 y la guía apunta al contrato vigente y a la instantánea de 3.17.1", () => {
    for (const t of ["| `entimotors-v3.17.2` |", "| `entimotors-mitrabajo-v3.17.2` |", "01-pwa-3.17.2.test.mjs", "`98d1926`", "`b8f414e`"]) assert.ok(README.includes(t), t);
    assert.ok(!/\| `entimotors-(mitrabajo-)?v3\.17\.1` \|/.test(README));
  });
  test("las Novedades de 3.17.1 y lo anterior se conservan BYTE A BYTE", () => {
    const desde = (t) => t.slice(t.indexOf("## Novedades de 3.17.1"), t.indexOf("## Dos productos, dos orígenes"));
    assert.equal(desde(README), desde(ANTES("README.md")));
  });
});

describe("CHANGELOG.md · entrada 3.17.2", () => {
  const i = CHANGELOG.indexOf("## 3.17.2"), j = CHANGELOG.indexOf("## 3.17.1"), E = CHANGELOG.slice(i, j);
  test("es la PRIMERA entrada, declara el alcance y nombra cambios y pruebas", () => {
    assert.equal(CHANGELOG.indexOf("## "), i); assert.ok(j > i);
    for (const t of ["Alcance: base de datos y frontends", "`sync-17d-rendimiento-mecanico.sql`", "`sync-17e-inventario-cajero.sql`", "pedidos 17 y 22", "pedidos 19, 20, 21 y 24",
      "pedido 23", "ANTES", "b20-inventario-cajero-3172-app-real", "01-pwa-3.17.2", "16j-alcance-3.17.2", "26i-manifest-3.17.2", "`entimotors-v3.17.2`"]) assert.ok(E.includes(t), t);
    assert.doesNotMatch(E, PRIVADO);
  });
  test("la historia desde 3.17.1 hacia atrás queda BYTE A BYTE igual", () => {
    const a = ANTES("CHANGELOG.md"); assert.equal(CHANGELOG.slice(j), a.slice(a.indexOf("## 3.17.1")));
  });
});
