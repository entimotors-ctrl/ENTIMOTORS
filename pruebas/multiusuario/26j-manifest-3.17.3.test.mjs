// MANIFEST DE RELEASE 3.17.3 (árbol de trabajo): LISTA CERRADA con SHA-256 y tamaño de la fuente que se confirma. Base: la 3.17.2 publicada
// (instantánea 2a159e2). Solo cambian los frontends: ni la base de datos ni el backend.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { RAIZ } from "./helpers/entorno.mjs";
import { raiz3172, COMMIT_3172 } from "./helpers/congelado-3.17.2.mjs";

const F = "pruebas/multiusuario/release-3.17.3-manifest.json";
const M = JSON.parse(fs.readFileSync(path.join(RAIZ, F), "utf8"));
const leerR = (p) => fs.readFileSync(path.join(RAIZ, p), "utf8");
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const git = (...a) => spawnSync("git", ["-C", RAIZ, ...a], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);

describe("release 3.17.3 · manifest cerrado de la fuente", () => {
  test("MATCH: cada archivo listado existe con su SHA-256 y su tamaño", () => {
    const r = spawnSync(process.execPath, [path.join(RAIZ, "pruebas/multiusuario/verificar-backend-manifest.mjs"), "--raiz", RAIZ, "--manifest", F], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /^MATCH \d+ archivos/m);
  });
  test("versión, base (2a159e2) y matriz = lo que dice el código; la base local del navegador NO cambia respecto de 3.17.2", () => {
    assert.equal(M.version, "3.17.3"); assert.equal(M.base_commit, COMMIT_3172);
    assert.deepEqual([M.version_matrix.VERSION_APP, M.version_matrix.CACHE_NAME, M.version_matrix.panel_tecnico], ["3.17.3", "entimotors-v3.17.3", "3.17.3"]);
    assert.deepEqual([M.version_matrix.index_html_query_v, M.version_matrix.sw_shell_query_v, M.version_matrix.sw_shell_total, M.version_matrix.sync_db_version], [23, 22, 27, 2]);
    assert.equal(sha(path.join(RAIZ, "taller-demo/sync-db.js")), sha(path.join(raiz3172(), "taller-demo/sync-db.js")), "volver a la 3.17.2 sigue sirviendo");
  });
  test("runtime_files = todo taller-demo/ salvo supabase/ y documentación; sin archivos nuevos respecto de 3.17.2", () => {
    assert.deepEqual(M.runtime_files.map((e) => e.path), git("ls-files", "taller-demo").filter((p) => !p.startsWith("taller-demo/supabase/") && !/^taller-demo\/(README|CHANGELOG)\.md$/.test(p)));
    assert.deepEqual(M.runtime_files.filter((e) => !fs.existsSync(path.join(raiz3172(), e.path))).map((e) => e.path), []);
  });
  test("base de datos y backend: sin cambios respecto de 3.17.2", () => {
    assert.deepEqual(M.database_files, []); assert.deepEqual(git("diff", "--name-only", COMMIT_3172, "--", "taller-demo/supabase"), []);
    assert.deepEqual(M.backend_files, []); assert.deepEqual(git("diff", "--name-only", COMMIT_3172, "--", "api-server"), []);
  });
  test("la lista del Taller es la del build (31) y no publica nada técnico", () => {
    const lista = /^PUBLICAR=\(([\s\S]*?)\)/m.exec(leerR("taller-demo/hacer-build-taller.sh"))[1].split(/\s+/).filter((x) => /\.(html|json|js|png)$/.test(x)).sort();
    assert.deepEqual(M.publicacion.taller_lista, lista); assert.equal(lista.length, 31);
    assert.ok(!lista.some((f) => /panel-tecnico|config-local|hacer-build|README|CHANGELOG|supabase\//.test(f)));
  });
  test("orden: Taller → Mi Trabajo → tag; la vuelta atrás es la 3.17.2", () => {
    const pos = ["Taller", "Mi Trabajo", "tag v3.17.3"].map((t) => M.publicacion.orden.indexOf(t));
    assert.ok(pos.every((x, i) => x >= 0 && (i === 0 || x > pos[i - 1])), JSON.stringify(pos));
    assert.match(M.publicacion.vuelta_atras, /3\.17\.2/);
  });
  test("pruebas de la release en la lista, sin privados ni secretos", () => {
    const t = M.test_files.map((e) => e.path);
    for (const f of ["multiusuario/01-pwa-3.17.3.test.mjs", "multiusuario/16k-alcance-3.17.3.test.mjs", "multiusuario/26j-manifest-3.17.3.test.mjs", "multiusuario/helpers/congelado-3.17.2.mjs",
      "multiusuario/helpers/usar-3172.mjs", "sync/browser/b21-km-entero-3173-app-real.test.mjs"]) assert.ok(t.includes("pruebas/" + f), f);
    for (const p of [...M.runtime_files, ...M.documentation_files, ...M.test_files].map((e) => e.path)) assert.doesNotMatch(p, /respaldo-20|privado|captura|node_modules|__pycache__|config-local\.js$|\.env$|\.dump$|\.log$/i, p);
    assert.ok(!/eyJ[A-Za-z0-9_-]{10,}\.|sb_secret_|sb_publishable_|supabase\.co/.test(JSON.stringify(M)));
  });
});
