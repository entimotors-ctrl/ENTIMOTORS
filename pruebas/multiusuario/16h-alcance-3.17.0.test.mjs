// ALCANCE HONESTO · contrato de 3.17.0 (árbol de trabajo). El de 3.16.1 (16g) sigue vigente sobre el tag v3.16.1 (faee512), el de 3.16.0 (16f)
// sobre d991c05, etc. Guardas de que README, CHANGELOG y panel técnico de 3.17.0 (1) dicen la versión y las cachés REALES del código,
// (2) describen el alcance real —base de datos (sync-17a), backend (pin.ts) y frontends; entradas, reabrir orden, trabajos rápidos—,
// (3) no llevan datos privados y (4) conservan la historia de 3.16.1 hacia atrás tal cual se publicó.
// 3.17.1: contrato de 3.17.0 → se ejecuta sobre la instantánea del commit b8f414e (PRIMER import). Única aserción ajustada: ya no corre sobre el
// árbol de trabajo. El de 3.17.1 está en 16i-alcance-3.17.1.
import "./helpers/usar-3170.mjs";
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { leer, RELEASE_CONGELADA } from "./helpers/entorno.mjs";
import { raiz3161 } from "./helpers/congelado-3.16.1.mjs";

const README = leer("README.md"), CHANGELOG = leer("CHANGELOG.md"), APP = leer("app.js"), SW = leer("sw.js"), PANEL = leer("panel-tecnico.html");
const VERSION = (/const VERSION_APP = "([^"]+)"/.exec(APP) || [])[1];
const CACHE = (/const CACHE_NAME = "([^"]+)"/.exec(SW) || [])[1];
const PRIVADO = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|ADMIN_PASSWORD|service_role|JWT|supabase\.co|onrender\.com/i;
const ANTES = (f) => fs.readFileSync(path.join(raiz3161(), "taller-demo", f), "utf8");

describe("README.md · 3.17.0", () => {
  test("se ejecuta sobre la instantánea de 3.17.0 (b8f414e); versión 3.17.0 en el README, en app.js, en la caché y en el panel técnico", () => {
    assert.equal(RELEASE_CONGELADA, "3.17.0"); assert.equal(VERSION, "3.17.0"); assert.equal(CACHE, "entimotors-v3.17.0");
    assert.match(README, /\*\*Versión actual:\*\* 3\.17\.0 ·/);
    assert.equal((/<span class="version" id="version">([^<]*)<\/span>/.exec(PANEL) || [])[1], "3.17.0");
  });
  test("«Novedades de 3.17.0» va primero y dice lo que entrega y que cambian base de datos y backend", () => {
    const i = README.indexOf("## Novedades de 3.17.0"); assert.ok(i > 0); assert.ok(i < README.indexOf("## Novedades de 3.16.1"));
    const sec = README.slice(i, README.indexOf("\n---", i));
    for (const t of ["Entrada de mercancía sin PIN", "Corregir orden cobrada", "Trabajos rápidos", "Recibí el dinero",
      "`sync-17a-parte-b.sql`", "`sync-17a-rollback.sql`", "`api-server`", "antes", "3.16.2-vuelta",
      "`entimotors-v3.17.0`", "`entimotors-mitrabajo-v3.17.0`", "La actualización no es automática"]) assert.ok(sec.includes(t), t);
    assert.doesNotMatch(sec, /Solo cambia el frontend/);
    assert.doesNotMatch(sec, PRIVADO);
  });
  test("la tabla de productos usa las cachés 3.17.0 y la guía de versionado apunta al contrato 01-pwa-3.17.0 y a la instantánea de 3.16.1", () => {
    assert.ok(README.includes("| `entimotors-v3.17.0` |")); assert.ok(README.includes("| `entimotors-mitrabajo-v3.17.0` |"));
    assert.ok(!/\| `entimotors-(mitrabajo-)?v3\.16\.[01]` \|/.test(README));
    for (const t of ["01-pwa-3.17.0.test.mjs", "01-pwa-3.16.1", "`faee512`", "`d991c05`", "`746744c`"]) assert.ok(README.includes(t), t);
  });
  test("las Novedades de 3.16.1 y todo lo anterior a ellas se conservan BYTE A BYTE como se publicaron (tag v3.16.1)", () => {
    const antes = ANTES("README.md"), desde = (t) => t.slice(t.indexOf("## Novedades de 3.16.1"), t.indexOf("## Dos productos, dos orígenes"));
    assert.equal(desde(README), desde(antes));
  });
});

describe("CHANGELOG.md · entrada 3.17.0", () => {
  const i317 = CHANGELOG.indexOf("## 3.17.0"), i3161 = CHANGELOG.indexOf("## 3.16.1"), E = CHANGELOG.slice(i317, i3161);
  test("es la PRIMERA entrada, declara el alcance (base de datos, backend y frontends) y nombra los cambios y sus pruebas", () => {
    assert.equal(CHANGELOG.indexOf("## "), i317); assert.ok(i3161 > i317);
    for (const t of ["Alcance: base de datos, backend y frontends", "`sync-17a-parte-b.sql`", "`sync-17a-rollback.sql`", "`api-server/src/lib/pin.ts`",
      "cambio 2", "cambio 5", "cambio 8", "ANTES", "3.16.2-vuelta", "correr-sql.sh 17a", "b17-parte-b.test.mjs", "b17-parte-b-app-real.test.mjs",
      "01-pwa-3.17.0", "16h-alcance-3.17.0", "26g-manifest-3.17.0", "`faee512`", "`entimotors-v3.17.0`", "`entimotors-mitrabajo-v3.17.0`"]) assert.ok(E.includes(t), t);
    assert.doesNotMatch(E, PRIVADO);
  });
  test("la historia desde 3.16.1 hacia atrás queda BYTE A BYTE igual que en el release 3.16.1 (tag v3.16.1)", () => {
    const antes = ANTES("CHANGELOG.md");
    assert.equal(CHANGELOG.slice(i3161), antes.slice(antes.indexOf("## 3.16.1")));
  });
});
