// Importar PRIMERO en una prueba del contrato de 3.17.2: helpers/entorno.mjs (RUNTIME, leer, existe, el vm) apunta a la instantánea inmutable
// de la release 3.17.2 (commit 2a159e2, helpers/congelado-3.17.2.mjs). El contrato vigente de 3.17.3 está en 01-pwa-3.17.3, 16k y 26j.
import { raiz3172 } from "./congelado-3.17.2.mjs";
process.env.ENTIMOTORS_RUNTIME_RAIZ = raiz3172();
process.env.ENTIMOTORS_RUNTIME_RELEASE = "3.17.2";
