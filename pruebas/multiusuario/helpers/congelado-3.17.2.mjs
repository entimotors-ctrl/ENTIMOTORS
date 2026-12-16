// INSTANTÁNEA INMUTABLE DE 3.17.2 (release PUBLICADA: tag v3.17.2 → 2a159e2) para su contrato. Desde 3.17.3 el árbol de trabajo cambia a
// propósito, así que su contrato se comprueba contra ESA copia (`git archive`, solo lectura, a un temporal).
// Mismo diseño que congelado-3.17.1.mjs. Falla CERRADO: si el commit no existe en este clon, o su manifest no es el de 3.17.2, es un error.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const COMMIT_3172 = "2a159e290f99fa9609734dddda158e8561eb8727";
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const GRANDE = 512 * 1024 * 1024;

let cache = null;
export function raiz3172() {
  if (cache) return cache;
  const git = (...a) => spawnSync("git", ["-C", REPO, ...a], { maxBuffer: GRANDE });
  const r = git("rev-parse", "--verify", "--quiet", `${COMMIT_3172}^{commit}`);
  if (r.status !== 0 || r.stdout.toString().trim() !== COMMIT_3172) throw new Error(`Falta el commit ${COMMIT_3172} (release 3.17.2) en este clon: sin él no se puede comprobar la integridad de 3.17.2.`);
  const a = git("archive", "--format=tar", COMMIT_3172);
  if (a.status !== 0) throw new Error(`git archive falló: ${a.stderr.toString().trim()}`);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "entimotors-v3.17.2-"));
  const t = spawnSync("tar", ["-x", "-C", d], { input: a.stdout, maxBuffer: GRANDE });
  if (t.status !== 0) throw new Error(`tar falló: ${t.stderr.toString().trim()}`);
  process.on("exit", () => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ya no está */ } });
  const version = JSON.parse(fs.readFileSync(path.join(d, "pruebas/multiusuario/release-3.17.2-manifest.json"), "utf8")).version;
  if (version !== "3.17.2") throw new Error(`El commit ${COMMIT_3172} no trae el manifest de 3.17.2 (version ${version}).`);
  return (cache = d);
}

/** Rutas versionadas en el commit del release (equivale a `git ls-files` sobre ese commit). */
export function archivosDe3172(prefijo) {
  const r = spawnSync("git", ["-C", REPO, "ls-tree", "-r", "--name-only", COMMIT_3172, "--", prefijo], { encoding: "utf8", maxBuffer: GRANDE });
  if (r.status !== 0) throw new Error(`git ls-tree falló: ${r.stderr.trim()}`);
  return r.stdout.split("\n").filter(Boolean);
}
