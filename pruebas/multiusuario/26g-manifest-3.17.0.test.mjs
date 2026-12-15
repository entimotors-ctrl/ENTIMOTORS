// MANIFEST DE RELEASE 3.17.0 (árbol de trabajo): release-3.17.0-manifest.json. LISTA CERRADA con SHA-256 y tamaño de la fuente que se confirma:
// runtime del frontend (Taller y la base de Mi Trabajo), su documentación, sus pruebas de release y —a diferencia de 3.16.x— la MIGRACIÓN
// sync-17a (database_files) y el BACKEND que cambia (backend_files: api-server/src/lib/pin.ts, reabrir_orden con PIN). Mismo formato y verificador.
// La base es lo PUBLICADO (3.16.1, tag v3.16.1 → faee512). Como en 26f, se fija QUÉ ARCHIVOS cambian (las funciones nuevas están cubiertas por
// pruebas/sync/correr-sql.sh 17a, b17-parte-b.test.mjs, b17-parte-b-app-real.test.mjs y pruebas/ui-telefono/t10_entrada.py).
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { RAIZ } from "./helpers/entorno.mjs";
// 3.17.1: este freeze se comprueba contra la release TERMINADA 3.17.0 (commit b8f414e). Las aserciones no cambian: solo de DÓNDE se leen los archivos.
import { raiz3170, archivosDe3170, COMMIT_3170 } from "./helpers/congelado-3.17.0.mjs";
import { raiz3161, archivosDe3161, COMMIT_3161 } from "./helpers/congelado-3.16.1.mjs";

const R = raiz3170();
const F = "pruebas/multiusuario/release-3.17.0-manifest.json";
const VERIF = path.join(RAIZ, "pruebas/multiusuario/verificar-backend-manifest.mjs");
const M = JSON.parse(fs.readFileSync(path.join(R, F), "utf8"));
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const git = (...a) => spawnSync("git", ["-C", RAIZ, ...a], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
// lo que la release lleva (git ls-tree del commit b8f414e)
const delRepo = (prefijo) => archivosDe3170(prefijo).sort();
const BASE = "faee512a4ef639976d87a7db4f5c345f4e2e6f6d";
const igual = (e) => { const p = path.join(R, e.path); return fs.existsSync(p) && sha(p) === e.sha256 && fs.statSync(p).size === e.bytes; };

describe("release 3.17.0 · manifest cerrado de la fuente (frontend, base de datos, backend, documentación y pruebas de release)", () => {
  test("MATCH: cada archivo listado existe con su SHA-256 y su tamaño (y también los de la base de datos y el backend)", () => {
    const r = spawnSync(process.execPath, [VERIF, "--raiz", R, "--manifest", F], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /^MATCH \d+ archivos/m);
    for (const e of [...M.database_files, ...M.backend_files]) assert.ok(igual(e), e.path);
  });
  test("formato, versión, commit base (faee512 = v3.16.1, lo publicado) y matriz de versiones = lo que dice el código", () => {
    assert.equal(M.format, "entimotors-release-freeze/1"); assert.equal(M.version, "3.17.0"); assert.equal(M.base_commit, BASE); assert.equal(BASE, COMMIT_3161);
    const app = fs.readFileSync(path.join(R, "taller-demo/app.js"), "utf8"), sw = fs.readFileSync(path.join(R, "taller-demo/sw.js"), "utf8"), idx = fs.readFileSync(path.join(R, "taller-demo/index.html"), "utf8");
    assert.equal(M.version_matrix.VERSION_APP, /const VERSION_APP = "([^"]+)"/.exec(app)[1]);
    assert.equal(M.version_matrix.CACHE_NAME, /const CACHE_NAME = "([^"]+)"/.exec(sw)[1]);
    assert.equal(M.version_matrix.index_html_query_v, (idx.match(/<script src="[^"?]+\?v=3\.17\.0"/g) || []).length);
    assert.deepEqual([M.version_matrix.index_html_query_v, M.version_matrix.sw_shell_query_v, M.version_matrix.sw_shell_total], [21, 20, 25]);
    assert.equal(M.version_matrix.panel_tecnico, "3.17.0");
    assert.equal(M.version_matrix.sync_db_version, 2);
    assert.equal(Number(/var VERSION = (\d+);/.exec(fs.readFileSync(path.join(R, "taller-demo/sync-db.js"), "utf8"))[1]), 2);
  });
  test("el alcance dice la verdad: cambian la base de datos y el backend (ya no «backend de 3.15.0 sin cambios»)", () => {
    assert.match(M.scope, /base de datos \+ backend \+ frontends/); assert.match(M.scope, /sync-17a-parte-b\.sql/); assert.match(M.scope, /pin\.ts/);
    assert.doesNotMatch(M.scope, /sin cambios/);
    assert.match(M.version_matrix.backend, /^CAMBIA/);
  });
  test("runtime_files = TODO lo del repositorio en taller-demo/ salvo supabase/ y la documentación; database_files = los dos SQL de 17a", () => {
    const esperado = delRepo("taller-demo").filter((p) => !p.startsWith("taller-demo/supabase/") && !/^taller-demo\/(README|CHANGELOG)\.md$/.test(p));
    assert.deepEqual(M.runtime_files.map((e) => e.path), esperado);
    assert.deepEqual(M.documentation_files.map((e) => e.path), ["taller-demo/CHANGELOG.md", "taller-demo/README.md"]);
    assert.deepEqual(M.database_files.map((e) => e.path), ["taller-demo/supabase/sync/sync-17a-parte-b.sql", "taller-demo/supabase/sync/sync-17a-rollback.sql"]);
  });
  test("respecto de 3.16.1 (faee512): ningún archivo nuevo en el runtime; cambian EXACTAMENTE estos; migraciones y backend: solo 17a y pin.ts", () => {
    const base = raiz3161();
    const nuevos = M.runtime_files.filter((e) => !fs.existsSync(path.join(base, e.path))).map((e) => e.path);
    assert.deepEqual(nuevos, []);
    const cambian = M.runtime_files.filter((e) => sha(path.join(base, e.path)) !== e.sha256).map((e) => e.path.replace("taller-demo/", ""));
    assert.deepEqual(cambian.sort(), ["app.js", "index.html", "panel-tecnico.html", "pin-ui.js", "sw.js", "sync-db.js", "sync-engine.js", "sync-finanzas.js", "sync-mappers.js"]);
    const db = (p) => fs.readdirSync(path.join(p, "taller-demo/supabase/sync")).sort();
    assert.deepEqual(db(R).filter((f) => !db(base).includes(f)), ["sync-17a-parte-b.sql", "sync-17a-rollback.sql"], "3.17.0 añade solo la migración 17a");
    assert.deepEqual(db(base).filter((f) => !db(R).includes(f)), [], "3.17.0 no quita migraciones");
    assert.deepEqual(git("diff", "--name-only", BASE, COMMIT_3170, "--", "taller-demo/supabase").sort(), ["taller-demo/supabase/sync/sync-17a-parte-b.sql", "taller-demo/supabase/sync/sync-17a-rollback.sql"]);
    assert.deepEqual(git("diff", "--name-only", BASE, COMMIT_3170, "--", "api-server"), ["api-server/src/lib/pin.ts"]);
    assert.deepEqual(M.backend_files.map((e) => e.path), ["api-server/src/lib/pin.ts"]);
    assert.match(fs.readFileSync(path.join(R, "api-server/src/lib/pin.ts"), "utf8"), /reabrir_orden: \{ entidad: "ordenes", roles: \["cajero", "admin"\], destructiva: true \}/);
    assert.equal(archivosDe3161("api-server/src/lib/pin.ts").length, 1);
  });
  test("la lista del Taller es la del build y no publica nada técnico (3.17.0 no añade archivos públicos)", () => {
    const build = fs.readFileSync(path.join(R, "taller-demo/hacer-build-taller.sh"), "utf8");
    const lista = /^PUBLICAR=\(([\s\S]*?)\)/m.exec(build)[1].split(/\s+/).filter((x) => /\.(html|json|js|png)$/.test(x)).sort();
    assert.deepEqual(M.publicacion.taller_lista, lista); assert.equal(lista.length, 29);
    assert.ok(!M.publicacion.taller_lista.some((f) => /panel-tecnico|config-local|hacer-build|build-mecanicos|README|CHANGELOG|supabase\//.test(f)));
  });
  test("el orden de publicación pone la base de datos ANTES que el backend y los clientes, y la vuelta atrás es la build 3.16.2-vuelta", () => {
    const o = M.publicacion.orden, i = (t) => o.indexOf(t);
    for (const t of ["respaldo", "SQL sync-17a", "backend", "Taller", "Mi Trabajo", "tag v3.17.0"]) assert.ok(i(t) >= 0, t);
    assert.ok(i("respaldo") < i("SQL sync-17a") && i("SQL sync-17a") < i("backend") && i("backend") < i("Taller") && i("Taller") < i("Mi Trabajo") && i("Mi Trabajo") < i("tag v3.17.0"));
    assert.match(M.publicacion.vuelta_atras, /3\.16\.2-vuelta/); assert.match(M.publicacion.vuelta_atras, /no borrar datos del sitio/);
    for (const x of ["respaldo_produccion", "sql_supabase", "backend_main", "publicacion_taller", "netlify", "tag", "merge_a_main"]) assert.ok(M.no_ejecutado.includes(x), x);
  });
  test("las pruebas de release de 3.17.0 están en la lista y ninguna falta en disco", () => {
    const t = M.test_files.map((e) => e.path);
    for (const f of ["pruebas/multiusuario/01-pwa-3.17.0.test.mjs", "pruebas/multiusuario/16h-alcance-3.17.0.test.mjs", "pruebas/multiusuario/26g-manifest-3.17.0.test.mjs",
      "pruebas/multiusuario/helpers/usar-3161.mjs", "pruebas/multiusuario/helpers/congelado-3.16.1.mjs",
      "pruebas/sync/node/b17-parte-b.test.mjs", "pruebas/sync/browser/b17-parte-b-app-real.test.mjs", "pruebas/sync/sql/17a-entrada.test.sql",
      "pruebas/sync/sql/17a-reabrir.test.sql", "pruebas/sync/sql/17a-trabajos-rapidos.test.sql", "pruebas/sync/correr-sql.sh", "pruebas/ui-telefono/t10_entrada.py"]) assert.ok(t.includes(f), f);
    for (const f of t) assert.ok(fs.existsSync(path.join(R, f)), f);
  });
  test("estado real y alcance limpio: los pendientes siguen declarados; nada de laboratorio, respaldos ni privados; sin secretos", () => {
    assert.ok(M.pendiente_conocido.some((x) => /^PHONE_RESCUE: DEFERRED/.test(x))); assert.ok(M.pendiente_conocido.some((x) => /protección TEMPORAL/.test(x)));
    for (const p of [...M.runtime_files, ...M.documentation_files, ...M.test_files, ...M.database_files, ...M.backend_files].map((e) => e.path)) {
      assert.match(p, /^(taller-demo|pruebas|api-server\/src)\//, p);
      assert.doesNotMatch(p, /respaldo-20|prerelease-lab|record119|privado|captura|lector|salida\/|node_modules|__pycache__|config-local\.js$|\.env$|\.dump$|\.log$|pgpass|pg_service/i, p);
    }
    assert.ok(!/eyJ[A-Za-z0-9_-]{10,}\.|sb_secret_|sb_publishable_|service_role"\s*:\s*"[^"]{10}|supabase\.co/.test(JSON.stringify(M)));
  });
});
