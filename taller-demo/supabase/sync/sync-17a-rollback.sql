-- ENTIMOTORS OS 3.17.0 · PARTE B · ROLLBACK de sync-17a-parte-b.sql · NO EJECUTADO EN PRODUCCIÓN
-- SE NIEGA si ya existen movimientos 'entrada' (el ledger solo se agrega: no se borran ni se reetiquetan). Quita la RPC y devuelve el
-- CHECK de tipos al de SYNC-1. Va ANTES de los rollbacks de 15x.
-- Sin ruta sync.forzar_rollback para las entradas: el CHECK original no se puede restaurar mientras existan filas tipo entrada, y el ledger
-- es append-only (borrarlas falsificaría el historial de inventario). Las tareas siguientes añaden aquí sus propias negativas.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';

DO $pre$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.inventario_movimientos WHERE tipo = 'entrada';
  IF n > 0 THEN RAISE EXCEPTION 'SYNC-17A ROLLBACK STOP: hay % movimiento(s) de entrada de mercancía en el ledger (solo se agrega); no se puede quitar el tipo', n; END IF;
END
$pre$;

DROP FUNCTION IF EXISTS public.registrar_entrada_stock(uuid,uuid,numeric,numeric,text,timestamptz,text);
ALTER TABLE public.inventario_movimientos DROP CONSTRAINT IF EXISTS inventario_movimientos_tipo_check;
ALTER TABLE public.inventario_movimientos ADD CONSTRAINT inventario_movimientos_tipo_check CHECK (tipo IN ('apertura','venta','credito','orden_item','devolucion',
    'reverso_venta','reverso_credito','reverso_item_orden','ajuste','importacion'));
DELETE FROM public.sync_fases WHERE fase = '17a';
COMMIT;
