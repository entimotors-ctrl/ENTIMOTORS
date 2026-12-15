// Importar PRIMERO en una prueba del contrato de 3.17.0: helpers/entorno.mjs (RUNTIME, leer, existe, el vm) apunta a la instantánea inmutable
// de la release 3.17.0 (commit b8f414e, helpers/congelado-3.17.0.mjs). El contrato vigente de 3.17.1 está en 01-pwa-3.17.1, 16i y 26h.
import { raiz3170 } from "./congelado-3.17.0.mjs";
process.env.ENTIMOTORS_RUNTIME_RAIZ = raiz3170();
process.env.ENTIMOTORS_RUNTIME_RELEASE = "3.17.0";
