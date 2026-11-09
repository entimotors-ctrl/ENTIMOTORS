// Importar PRIMERO en una prueba del contrato de 3.16.0: desde aquí, helpers/entorno.mjs (RUNTIME, leer, existe, el vm) apunta a la
// instantánea inmutable del release 3.16.0 (tag v3.16.0 → commit d991c05, helpers/congelado-3.16.0.mjs: git archive a un temporal, falla
// cerrado si el commit no está o no es el de 3.16.0). El contrato vigente de 3.16.1 está en los archivos hermanos (01-pwa-3.16.1, 16g, 26f).
import { raiz3160 } from "./congelado-3.16.0.mjs";
process.env.ENTIMOTORS_RUNTIME_RAIZ = raiz3160();
process.env.ENTIMOTORS_RUNTIME_RELEASE = "3.16.0";
