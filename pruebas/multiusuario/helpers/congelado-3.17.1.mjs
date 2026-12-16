// INSTANTÁNEA INMUTABLE DE 3.17.1 (release PUBLICADA: tag v3.17.1 → 55c4e14, más el hotfix del servidor 42f5062 y el arnés de la auditoría 98d1926, sin cambios de la app) para su contrato. Desde 3.17.2 el
// árbol de trabajo cambia a propósito, así que su contrato se comprueba contra ESA copia (`git archive`, solo lectura, a un temporal).
// Mismo diseño que congelado-3.17.0.mjs. Falla CERRADO: si el commit no existe en este clon, o su manifest no es el de 3.17.1, es un error.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const COMMIT_3171 = "98d1926710afa38088e7e488ca09701974f4756e";
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const GRANDE = 512 * 1024 * 1024;

let cache = null;
export function raiz3171() {
  if (cache) return cache;
  const git = (...a) => spawnSync("git", ["-C", REPO, ...a], { maxBuffer: GRANDE });
  const r = git("rev-parse", "--verify", "--quiet", `${COMMIT_3171}^{commit}`);
  if (r.status !== 0 || r.stdout.toString().trim() !== COMMIT_3171) throw new Error(`Falta el commit ${COMMIT_3171} (release 3.17.1) en este clon: sin él no se puede comprobar la integridad de 3.17.1.`);
  const a = git("archive", "--format=tar", COMMIT_3171);
  if (a.status !== 0) throw new Error(`git archive falló: ${a.stderr.toString().trim()}`);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "entimotors-v3.17.1-"));
  const t = spawnSync("tar", ["-x", "-C", d], { input: a.stdout, maxBuffer: GRANDE });
  if (t.status !== 0) throw new Error(`tar falló: ${t.stderr.toString().trim()}`);
  process.on("exit", () => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ya no está */ } });
  const version = JSON.parse(fs.readFileSync(path.join(d, "pruebas/multiusuario/release-3.17.1-manifest.json"), "utf8")).version;
  if (version !== "3.17.1") throw new Error(`El commit ${COMMIT_3171} no trae el manifest de 3.17.1 (version ${version}).`);
  return (cache = d);
}

/** Rutas versionadas en el commit del release (equivale a `git ls-files` sobre ese commit). */
export function archivosDe3171(prefijo) {
  const r = spawnSync("git", ["-C", REPO, "ls-tree", "-r", "--name-only", COMMIT_3171, "--", prefijo], { encoding: "utf8", maxBuffer: GRANDE });
  if (r.status !== 0) throw new Error(`git ls-tree falló: ${r.stderr.trim()}`);
  return r.stdout.split("\n").filter(Boolean);
}
