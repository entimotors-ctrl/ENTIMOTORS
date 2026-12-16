// MANIFEST DE RELEASE 3.17.2 (árbol de trabajo): LISTA CERRADA con SHA-256 y tamaño de la fuente que se confirma. Base: la 3.17.1 publicada
// (instantánea 98d1926). Cambian la base de datos (17d, 17e) y los frontends; el backend no.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { RAIZ } from "./helpers/entorno.mjs";
import { raiz3171, COMMIT_3171 } from "./helpers/congelado-3.17.1.mjs";
// 3.17.3: este freeze se comprueba contra la 3.17.2 PUBLICADA (commit 2a159e2). Las aserciones no cambian: solo de DÓNDE se leen los archivos.
import { raiz3172, archivosDe3172, COMMIT_3172 } from "./helpers/congelado-3.17.2.mjs";
const R = raiz3172();

const F = "pruebas/multiusuario/release-3.17.2-manifest.json";
const M = JSON.parse(fs.readFileSync(path.join(R, F), "utf8"));
const leerR = (p) => fs.readFileSync(path.join(R, p), "utf8");
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const git = (...a) => spawnSync("git", ["-C", RAIZ, ...a], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
const SQL = ["17d-rendimiento-mecanico", "17d-rollback", "17e-inventario-cajero", "17e-rollback"].map((f) => `taller-demo/supabase/sync/sync-${f}.sql`);

describe("release 3.17.2 · manifest cerrado de la fuente", () => {
  test("MATCH: cada archivo listado existe con su SHA-256 y su tamaño", () => {
    const r = spawnSync(process.execPath, [path.join(RAIZ, "pruebas/multiusuario/verificar-backend-manifest.mjs"), "--raiz", R, "--manifest", F], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /^MATCH \d+ archivos/m);
    for (const e of M.database_files) assert.ok(sha(path.join(R, e.path)) === e.sha256, e.path);
  });
  test("versión, base (98d1926) y matriz = lo que dice el código; la base local del navegador NO cambia respecto de 3.17.1", () => {
    assert.equal(M.version, "3.17.2"); assert.equal(M.base_commit, COMMIT_3171);
    assert.deepEqual([M.version_matrix.VERSION_APP, M.version_matrix.CACHE_NAME, M.version_matrix.panel_tecnico], ["3.17.2", "entimotors-v3.17.2", "3.17.2"]);
    assert.deepEqual([M.version_matrix.index_html_query_v, M.version_matrix.sw_shell_query_v, M.version_matrix.sw_shell_total, M.version_matrix.sync_db_version], [23, 22, 27, 2]);
    assert.equal(sha(path.join(R, "taller-demo/sync-db.js")), sha(path.join(raiz3171(), "taller-demo/sync-db.js")), "volver a la 3.17.1 sigue sirviendo");
  });
  test("runtime_files = todo taller-demo/ salvo supabase/ y documentación; sin archivos nuevos respecto de 3.17.1", () => {
    assert.deepEqual(M.runtime_files.map((e) => e.path), archivosDe3172("taller-demo").sort().filter((p) => !p.startsWith("taller-demo/supabase/") && !/^taller-demo\/(README|CHANGELOG)\.md$/.test(p)));
    assert.deepEqual(M.runtime_files.filter((e) => !fs.existsSync(path.join(raiz3171(), e.path))).map((e) => e.path), []);
  });
  test("base de datos: solo 17d y 17e (lo anterior intacto); backend: sin cambios", () => {
    assert.deepEqual(M.database_files.map((e) => e.path), SQL);
    assert.deepEqual(git("diff", "--name-only", COMMIT_3171, COMMIT_3172, "--", "taller-demo/supabase").sort(), SQL);
    assert.deepEqual(M.backend_files, []); assert.deepEqual(git("diff", "--name-only", COMMIT_3171, COMMIT_3172, "--", "api-server"), []);
  });
  test("la lista del Taller es la del build (31) y no publica nada técnico", () => {
    const lista = /^PUBLICAR=\(([\s\S]*?)\)/m.exec(leerR("taller-demo/hacer-build-taller.sh"))[1].split(/\s+/).filter((x) => /\.(html|json|js|png)$/.test(x)).sort();
    assert.deepEqual(M.publicacion.taller_lista, lista); assert.equal(lista.length, 31);
    assert.ok(!lista.some((f) => /panel-tecnico|config-local|hacer-build|README|CHANGELOG|supabase\//.test(f)));
  });
  test("orden: respaldo → 17d → 17e → Taller → Mi Trabajo → tag", () => {
    const pos = ["respaldo", "sync-17d", "sync-17e", "Taller", "Mi Trabajo", "tag v3.17.2"].map((t) => M.publicacion.orden.indexOf(t));
    assert.ok(pos.every((x, i) => x >= 0 && (i === 0 || x > pos[i - 1])), JSON.stringify(pos));
    assert.match(M.publicacion.vuelta_atras, /3\.17\.1/);
  });
  test("pruebas de la release en la lista, sin privados ni secretos", () => {
    const t = M.test_files.map((e) => e.path);
    for (const f of ["multiusuario/01-pwa-3.17.2.test.mjs", "multiusuario/16j-alcance-3.17.2.test.mjs", "multiusuario/26i-manifest-3.17.2.test.mjs", "multiusuario/helpers/congelado-3.17.1.mjs",
      "multiusuario/helpers/usar-3171.mjs", "multiusuario/27-taller-negocio-3172.test.mjs", "sync/browser/b19-rendimiento-3172-app-real.test.mjs",
      "sync/browser/b20-inventario-cajero-3172-app-real.test.mjs", "sync/sql/17d-rendimiento.test.sql", "sync/sql/17e-inventario-cajero.test.sql"]) assert.ok(t.includes("pruebas/" + f), f);
    for (const p of [...M.runtime_files, ...M.documentation_files, ...M.test_files, ...M.database_files].map((e) => e.path)) assert.doesNotMatch(p, /respaldo-20|privado|captura|node_modules|__pycache__|config-local\.js$|\.env$|\.dump$|\.log$/i, p);
    assert.ok(!/eyJ[A-Za-z0-9_-]{10,}\.|sb_secret_|sb_publishable_|supabase\.co/.test(JSON.stringify(M)));
  });
});
