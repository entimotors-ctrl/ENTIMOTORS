-- ENTIMOTORS OS 3.17.0 · PARTE B · ROLLBACK de sync-17a-parte-b.sql · NO EJECUTADO EN PRODUCCIÓN
-- SE NIEGA si ya existen movimientos 'entrada' (el ledger solo se agrega: no se borran ni se reetiquetan) o si alguna orden se reabrió.
-- Si no, quita lo de 17a y deja el esquema como la cadena + 15g. Va ANTES de los rollbacks de 15x.
--
-- Sin ruta sync.forzar_rollback, en ninguno de los dos casos:
--  · ENTRADAS: el CHECK original no se puede restaurar mientras existan filas tipo entrada, y el ledger es append-only (borrarlas
--    falsificaría el historial de inventario).
--  · REAPERTURAS: no hay ninguna orden reabierta para la que volver a 15e sea seguro. El ingreso original queda en caja (compensado) y la
--    reapertura deja un reverso tipo 'orden' (detalle.modo = 'reabrir'); con eso, en cada orden reabierta se cumple al menos una:
--      (1) se volvió a cobrar de contado → 2 ingresos vivos: caja_un_ingreso_por_orden (15e) no se puede crear;
--      (2) está abierta tras reabrirse con un ingreso compensado → con el índice de 15e ya no se podría volver a cobrar nunca;
--      (3) tiene su reverso de reapertura → con reversos_unico_total_uidx de SYNC-1 la orden ya no se podría anular nunca (anular_orden
--          insertaría un segundo reverso tipo 'orden'), y si ya se anuló, ese índice no se puede restaurar.
--    Borrar reversos o movimientos de caja para «hacer sitio» falsearía el dinero. Volver atrás con reaperturas exige trabajo manual.
-- Las tareas siguientes añaden aquí sus propias negativas.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';

DO $pre$
DECLARE n int; m int := 0;
BEGIN
  SELECT count(*) INTO n FROM public.inventario_movimientos WHERE tipo = 'entrada';
  IF n > 0 THEN RAISE EXCEPTION 'SYNC-17A ROLLBACK STOP: hay % movimiento(s) de entrada de mercancía en el ledger (solo se agrega); no se puede quitar el tipo', n; END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ordenes' AND column_name = 'reaperturas') THEN
    EXECUTE 'SELECT count(*) FROM public.ordenes WHERE reaperturas > 0' INTO m;
  END IF;
  SELECT count(*) INTO n FROM public.reversos WHERE tipo = 'orden' AND detalle->>'modo' = 'reabrir';
  IF n > 0 OR m > 0 THEN
    RAISE EXCEPTION 'SYNC-17A ROLLBACK STOP: hay % orden(es) reabierta(s) (% reverso(s) de reapertura); su dinero ya no cabe en «un ingreso y un reverso por orden» de 15e/SYNC-1', m, n;
  END IF;
END
$pre$;

-- ═══ REABRIR ORDEN COBRADA ═══
DROP FUNCTION IF EXISTS public.reabrir_orden(uuid,uuid,text,uuid,text);
-- la garantía de 15e vuelve ANTES de quitar la de 17a (sin reaperturas, cada orden tiene como mucho un ingreso vivo)
CREATE UNIQUE INDEX IF NOT EXISTS caja_un_ingreso_por_orden ON public.caja_movimientos (orden_id) WHERE orden_id IS NOT NULL AND reverso_de IS NULL AND tipo = 'ingreso';
DROP INDEX IF EXISTS public.caja_un_ingreso_por_orden_cobro;
DROP TRIGGER IF EXISTS caja_orden_cobro_asignar ON public.caja_movimientos;
DROP FUNCTION IF EXISTS public.caja_orden_cobro_asignar();
ALTER TABLE public.caja_movimientos DROP COLUMN IF EXISTS orden_cobro;
ALTER TABLE public.ordenes DROP COLUMN IF EXISTS reaperturas;
-- reversos_unico_total_uidx: la definición de SYNC-1, literal
DROP INDEX IF EXISTS public.reversos_unico_total_uidx;
CREATE UNIQUE INDEX IF NOT EXISTS reversos_unico_total_uidx ON public.reversos (entidad, registro_id, tipo)
  WHERE tipo IN ('venta','abono','credito','caja','orden');
-- la matriz de destructivas vuelve a la de 15e, literal (md5(prosrc) igual)
CREATE OR REPLACE FUNCTION public.sync_accion_destructiva(p_accion text)
 RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $function$
  SELECT p_accion = ANY (ARRAY['reversar_venta', 'reversar_credito', 'reversar_abono', 'reversar_caja', 'anular_orden', 'eliminar_usuario', 'restaurar_respaldo'])
$function$;
REVOKE EXECUTE ON FUNCTION public.sync_accion_destructiva(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_accion_destructiva(text) TO authenticated, service_role;

-- ═══ ENTRADA DE MERCANCÍA ═══
DROP FUNCTION IF EXISTS public.registrar_entrada_stock(uuid,uuid,numeric,numeric,text,timestamptz,text);
ALTER TABLE public.inventario_movimientos DROP CONSTRAINT IF EXISTS inventario_movimientos_tipo_check;
ALTER TABLE public.inventario_movimientos ADD CONSTRAINT inventario_movimientos_tipo_check CHECK (tipo IN ('apertura','venta','credito','orden_item','devolucion',
    'reverso_venta','reverso_credito','reverso_item_orden','ajuste','importacion'));
DELETE FROM public.sync_fases WHERE fase = '17a';
COMMIT;
