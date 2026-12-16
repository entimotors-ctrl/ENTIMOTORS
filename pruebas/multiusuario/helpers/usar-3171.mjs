// Importar PRIMERO en una prueba del contrato de 3.17.1: helpers/entorno.mjs (RUNTIME, leer, existe, el vm) apunta a la instantánea inmutable
// de la release 3.17.1 (commit 98d1926, helpers/congelado-3.17.1.mjs). El contrato vigente de 3.17.2 está en 01-pwa-3.17.2, 16j y 26i.
import { raiz3171 } from "./congelado-3.17.1.mjs";
process.env.ENTIMOTORS_RUNTIME_RAIZ = raiz3171();
process.env.ENTIMOTORS_RUNTIME_RELEASE = "3.17.1";
