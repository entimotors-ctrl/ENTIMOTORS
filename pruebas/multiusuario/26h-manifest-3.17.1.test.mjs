// MANIFEST DE RELEASE 3.17.1 (árbol de trabajo): LISTA CERRADA con SHA-256 y tamaño de la fuente que se confirma. Base: la 3.17.0 terminada
// (b8f414e), que no se publicó sola: 3.17.1 la incluye, así que el orden de publicación lleva 17a, 17b, 17c y el backend de 3.17.0.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { RAIZ } from "./helpers/entorno.mjs";
import { raiz3170, COMMIT_3170 } from "./helpers/congelado-3.17.0.mjs";
// 3.17.2: este freeze se comprueba contra la 3.17.1 TERMINADA (commit 98d1926). Las aserciones no cambian: solo de DÓNDE se leen los archivos.
import { raiz3171, archivosDe3171, COMMIT_3171 } from "./helpers/congelado-3.17.1.mjs";
const R = raiz3171();

const F = "pruebas/multiusuario/release-3.17.1-manifest.json";
const M = JSON.parse(fs.readFileSync(path.join(R, F), "utf8"));
const leerR = (p) => fs.readFileSync(path.join(R, p), "utf8");
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const git = (...a) => spawnSync("git", ["-C", RAIZ, ...a], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
const delRepo = (x) => archivosDe3171(x).sort();
const SQL = ["17b-citas-fotos", "17b-rollback", "17c-inventario-tipos", "17c-rollback"].map((f) => `taller-demo/supabase/sync/sync-${f}.sql`);

describe("release 3.17.1 · manifest cerrado de la fuente", () => {
  test("MATCH: cada archivo listado existe con su SHA-256 y su tamaño", () => {
    const r = spawnSync(process.execPath, [path.join(RAIZ, "pruebas/multiusuario/verificar-backend-manifest.mjs"), "--raiz", R, "--manifest", F], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /^MATCH \d+ archivos/m);
    for (const e of M.database_files) assert.ok(sha(path.join(R, e.path)) === e.sha256, e.path);
  });
  test("versión, base (b8f414e) y matriz = lo que dice el código; la base local del navegador NO cambia respecto de 3.17.0", () => {
    assert.equal(M.version, "3.17.1"); assert.equal(M.base_commit, COMMIT_3170);
    assert.deepEqual([M.version_matrix.VERSION_APP, M.version_matrix.CACHE_NAME, M.version_matrix.panel_tecnico], ["3.17.1", "entimotors-v3.17.1", "3.17.1"]);
    assert.deepEqual([M.version_matrix.index_html_query_v, M.version_matrix.sw_shell_query_v, M.version_matrix.sw_shell_total, M.version_matrix.sync_db_version], [23, 22, 27, 2]);
    assert.equal(sha(path.join(R, "taller-demo/sync-db.js")), sha(path.join(raiz3170(), "taller-demo/sync-db.js")), "la vuelta atrás 3.16.2 sigue sirviendo");
  });
  test("runtime_files = todo taller-demo/ salvo supabase/ y documentación; nuevos: solo citas-mecanico.js y fotos-migrar.js", () => {
    assert.deepEqual(M.runtime_files.map((e) => e.path), delRepo("taller-demo").filter((p) => !p.startsWith("taller-demo/supabase/") && !/^taller-demo\/(README|CHANGELOG)\.md$/.test(p)));
    assert.deepEqual(M.runtime_files.filter((e) => !fs.existsSync(path.join(raiz3170(), e.path))).map((e) => e.path), ["taller-demo/citas-mecanico.js", "taller-demo/fotos-migrar.js"]);
  });
  test("base de datos: solo 17b y 17c (17a intacta); backend: el código de 3.17.0 + dist recompilado (55c4e14) + el enlace a prueba de vistas previas", () => {
    assert.deepEqual(M.database_files.map((e) => e.path), SQL);
    assert.deepEqual(git("diff", "--name-only", COMMIT_3170, COMMIT_3171, "--", "taller-demo/supabase").sort(), SQL);
    /* Publicación 2026-12-14: el dist versionado de 3.17.0 no traía reabrir_orden y se recompiló (55c4e14, lo que corre en Render).
       Hotfix 2026-12-15: el enlace para la contraseña lo gastaba la vista previa de WhatsApp → solo routes/admin-usuarios.ts (y su dist). */
    const backend = git("diff", "--name-only", COMMIT_3170, COMMIT_3171, "--", "api-server");
    assert.ok(backend.every((p) => p.startsWith("api-server/dist/") || p === "api-server/src/routes/admin-usuarios.ts"), backend.join(", "));
    assert.deepEqual(git("diff", "--name-only", COMMIT_3170, COMMIT_3171, "--", "api-server/src").filter((p) => p !== "api-server/src/routes/admin-usuarios.ts"), [], "nada más del código del servidor cambia");
  });
  test("la lista del Taller es la del build (31) y no publica nada técnico", () => {
    const lista = /^PUBLICAR=\(([\s\S]*?)\)/m.exec(leerR("taller-demo/hacer-build-taller.sh"))[1].split(/\s+/).filter((x) => /\.(html|json|js|png)$/.test(x)).sort();
    assert.deepEqual(M.publicacion.taller_lista, lista); assert.equal(lista.length, 31);
    assert.ok(!lista.some((f) => /panel-tecnico|config-local|hacer-build|README|CHANGELOG|supabase\//.test(f)));
  });
  test("orden: respaldo → 17a → 17b → 17c → backend → Taller → Mi Trabajo → tag; nada ejecutado", () => {
    const pos = ["respaldo", "sync-17a", "sync-17b", "sync-17c", "backend", "Taller", "Mi Trabajo", "tag v3.17.1"].map((t) => M.publicacion.orden.indexOf(t));
    assert.ok(pos.every((x, i) => x >= 0 && (i === 0 || x > pos[i - 1])), JSON.stringify(pos));
    assert.match(M.publicacion.vuelta_atras, /3\.16\.2-vuelta/);
    for (const x of ["respaldo_produccion", "sql_supabase", "backend_main", "publicacion_taller", "netlify", "tag", "merge_a_main"]) assert.ok(M.no_ejecutado.includes(x), x);
  });
  test("pruebas de la release en la lista, sin privados ni secretos", () => {
    const t = M.test_files.map((e) => e.path);
    for (const f of ["multiusuario/01-pwa-3.17.1.test.mjs", "multiusuario/16i-alcance-3.17.1.test.mjs", "multiusuario/26h-manifest-3.17.1.test.mjs", "multiusuario/helpers/congelado-3.17.0.mjs",
      "sync/browser/b17b-citas-app-real.test.mjs", "sync/browser/b17b-fotos-app-real.test.mjs", "sync/browser/b17c-cobro-cierre-app-real.test.mjs", "sync/browser/b17c-inventario-app-real.test.mjs",
      "sync/node/b17b-fotos-migrar.test.mjs", "sync/sql/17b-fotos.test.sql", "sync/sql/17c-inventario-tipos.test.sql"]) assert.ok(t.includes("pruebas/" + f), f);
    for (const p of [...M.runtime_files, ...M.documentation_files, ...M.test_files, ...M.database_files].map((e) => e.path)) assert.doesNotMatch(p, /respaldo-20|privado|captura|node_modules|__pycache__|config-local\.js$|\.env$|\.dump$|\.log$/i, p);
    assert.ok(!/eyJ[A-Za-z0-9_-]{10,}\.|sb_secret_|sb_publishable_|supabase\.co/.test(JSON.stringify(M)));
  });
});
