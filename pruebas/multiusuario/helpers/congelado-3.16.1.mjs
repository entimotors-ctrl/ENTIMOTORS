// INSTANTÁNEA INMUTABLE DE 3.16.1 (release publicado: tag v3.16.1 → faee512) para su contrato. Desde 3.17.0 el árbol de trabajo cambia a propósito
// (parte B: entradas, reabrir orden, trabajos rápidos + versión), así que el contrato de 3.16.1 ya no se puede comprobar contra el árbol de trabajo. Se exporta su
// commit (`git archive`, solo lectura, no toca el árbol ni el índice) a un directorio temporal y las pruebas se ejecutan contra ESA copia.
// Mismo diseño que congelado-3.16.0.mjs.
// Falla CERRADO: si el commit no existe en este clon, o si su manifest no es el de 3.16.1, es un error (no un «se omite»).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const COMMIT_3161 = "faee512a4ef639976d87a7db4f5c345f4e2e6f6d";
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const GRANDE = 512 * 1024 * 1024;

let cache = null;
export function raiz3161() {
  if (cache) return cache;
  const git = (...a) => spawnSync("git", ["-C", REPO, ...a], { maxBuffer: GRANDE });
  const r = git("rev-parse", "--verify", "--quiet", `${COMMIT_3161}^{commit}`);
  if (r.status !== 0 || r.stdout.toString().trim() !== COMMIT_3161) throw new Error(`Falta el commit ${COMMIT_3161} (release 3.16.1) en este clon: sin él no se puede comprobar la integridad de 3.16.1.`);
  const a = git("archive", "--format=tar", COMMIT_3161);
  if (a.status !== 0) throw new Error(`git archive falló: ${a.stderr.toString().trim()}`);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "entimotors-v3.16.1-"));
  const t = spawnSync("tar", ["-x", "-C", d], { input: a.stdout, maxBuffer: GRANDE });
  if (t.status !== 0) throw new Error(`tar falló: ${t.stderr.toString().trim()}`);
  process.on("exit", () => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ya no está */ } });
  const version = JSON.parse(fs.readFileSync(path.join(d, "pruebas/multiusuario/release-3.16.1-manifest.json"), "utf8")).version;
  if (version !== "3.16.1") throw new Error(`El commit ${COMMIT_3161} no trae el manifest de 3.16.1 (version ${version}).`);
  return (cache = d);
}

/** Rutas versionadas en el commit del release (equivale a `git ls-files` sobre ese commit). */
export function archivosDe3161(prefijo) {
  const r = spawnSync("git", ["-C", REPO, "ls-tree", "-r", "--name-only", COMMIT_3161, "--", prefijo], { encoding: "utf8", maxBuffer: GRANDE });
  if (r.status !== 0) throw new Error(`git ls-tree falló: ${r.stderr.trim()}`);
  return r.stdout.split("\n").filter(Boolean);
}
