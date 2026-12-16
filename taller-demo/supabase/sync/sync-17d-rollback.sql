-- ENTIMOTORS OS 3.17.2 · ROLLBACK de sync-17d-rendimiento-mecanico.sql · NO EJECUTADO EN PRODUCCIÓN
-- Solo quita la función de lectura: no hay datos que perder. Una app 3.17.2 sin la función muestra «no disponible» en Mi rendimiento.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.mi_rendimiento(date,date);
DELETE FROM public.sync_fases WHERE fase = '17d';
DO $post$
BEGIN
  IF to_regprocedure('public.mi_rendimiento(date,date)') IS NOT NULL THEN RAISE EXCEPTION 'SYNC-17D ROLLBACK STOP: la función sigue'; END IF;
  RAISE NOTICE 'SYNC-17D ROLLBACK: listo.';
END
$post$;
COMMIT;
