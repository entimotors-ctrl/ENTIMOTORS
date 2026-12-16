// ALCANCE HONESTO · contrato de 3.17.3 (árbol de trabajo). El de 3.17.2 (16j) sigue vigente sobre 2a159e2. README, CHANGELOG y panel técnico
// (1) dicen la versión y las cachés REALES, (2) describen el alcance real —solo frontends—, (3) no llevan datos privados y
// (4) conservan la historia de 3.17.2 hacia atrás tal cual quedó.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { leer, RELEASE_CONGELADA } from "./helpers/entorno.mjs";
import { raiz3172 } from "./helpers/congelado-3.17.2.mjs";

const README = leer("README.md"), CHANGELOG = leer("CHANGELOG.md"), APP = leer("app.js"), SW = leer("sw.js"), PANEL = leer("panel-tecnico.html");
const PRIVADO = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|ADMIN_PASSWORD|service_role|JWT|supabase\.co|onrender\.com/i;
const ANTES = (f) => fs.readFileSync(path.join(raiz3172(), "taller-demo", f), "utf8");

describe("README.md · 3.17.3", () => {
  test("se ejecuta sobre el árbol de trabajo; la misma versión en README, app.js, caché y panel técnico", () => {
    assert.equal(RELEASE_CONGELADA, null);
    assert.match(APP, /const VERSION_APP = "3\.17\.3";/); assert.match(SW, /const CACHE_NAME = "entimotors-v3\.17\.3";/);
    assert.match(README, /\*\*Versión actual:\*\* 3\.17\.3 ·/); assert.match(PANEL, /id="version">3\.17\.3</);
  });
  test("«Novedades de 3.17.3» va primero y dice lo que entrega y que no cambia la base de datos", () => {
    const i = README.indexOf("## Novedades de 3.17.3"); assert.ok(i > 0 && i < README.indexOf("## Novedades de 3.17.2"));
    const sec = README.slice(i, README.indexOf("\n---", i));
    for (const t of ["Pedido 25", "número entero", "se reenvía solo", "Por revisar", "No cambia la base de datos ni el backend", "3.17.2",
      "`entimotors-v3.17.3`", "`entimotors-mitrabajo-v3.17.3`", "La actualización no es automática"]) assert.ok(sec.includes(t), t);
    assert.doesNotMatch(sec, PRIVADO);
  });
  test("la tabla de productos usa las cachés 3.17.3 y la guía apunta al contrato vigente y a la instantánea de 3.17.2", () => {
    for (const t of ["| `entimotors-v3.17.3` |", "| `entimotors-mitrabajo-v3.17.3` |", "01-pwa-3.17.3.test.mjs", "`2a159e2`", "`98d1926`"]) assert.ok(README.includes(t), t);
    assert.ok(!/\| `entimotors-(mitrabajo-)?v3\.17\.2` \|/.test(README));
  });
  test("las Novedades de 3.17.2 y lo anterior se conservan BYTE A BYTE", () => {
    const desde = (t) => t.slice(t.indexOf("## Novedades de 3.17.2"), t.indexOf("## Dos productos, dos orígenes"));
    assert.equal(desde(README), desde(ANTES("README.md")));
  });
});

describe("CHANGELOG.md · entrada 3.17.3", () => {
  const i = CHANGELOG.indexOf("## 3.17.3"), j = CHANGELOG.indexOf("## 3.17.2"), E = CHANGELOG.slice(i, j);
  test("es la PRIMERA entrada, declara el alcance y nombra cambios y pruebas", () => {
    assert.equal(CHANGELOG.indexOf("## "), i); assert.ok(j > i);
    for (const t of ["Alcance: solo frontends", "Pedido 25", "`kmEntero`", "`SyncEngine.repararRechazadas()`", "alTocar",
      "b21-km-entero-3173-app-real", "01-pwa-3.17.3", "16k-alcance-3.17.3", "26j-manifest-3.17.3", "`2a159e2`", "`entimotors-v3.17.3`"]) assert.ok(E.includes(t), t);
    assert.doesNotMatch(E, PRIVADO);
  });
  test("la historia desde 3.17.2 hacia atrás queda BYTE A BYTE igual", () => {
    const a = ANTES("CHANGELOG.md"); assert.equal(CHANGELOG.slice(j), a.slice(a.indexOf("## 3.17.2")));
  });
});
