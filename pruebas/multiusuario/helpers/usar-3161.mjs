// Importar PRIMERO en una prueba del contrato de 3.16.1: desde aquí, helpers/entorno.mjs (RUNTIME, leer, existe, el vm) apunta a la
// instantánea inmutable del release 3.16.1 (tag v3.16.1 → commit faee512, helpers/congelado-3.16.1.mjs: git archive a un temporal, falla
// cerrado si el commit no está o no es el de 3.16.1). El contrato vigente de 3.17.0 está en los archivos hermanos (01-pwa-3.17.0, 16h, 26g).
import { raiz3161 } from "./congelado-3.16.1.mjs";
process.env.ENTIMOTORS_RUNTIME_RAIZ = raiz3161();
process.env.ENTIMOTORS_RUNTIME_RELEASE = "3.16.1";
