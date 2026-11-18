-- ENTIMOTORS OS 3.17.0 · PARTE B · ROLLBACK de sync-17a-parte-b.sql · NO EJECUTADO EN PRODUCCIÓN
-- SE NIEGA si ya existen movimientos 'entrada' (el ledger solo se agrega: no se borran ni se reetiquetan), si alguna orden se reabrió o si
-- hay algún trabajo rápido.
-- Si no, quita lo de 17a y deja el esquema como la cadena + 15g. Va ANTES de los rollbacks de 15x.
--
-- Sin ruta sync.forzar_rollback, en ninguno de los tres casos:
--  · ENTRADAS: el CHECK original no se puede restaurar mientras existan filas tipo entrada, y el ledger es append-only (borrarlas
--    falsificaría el historial de inventario).
--  · REAPERTURAS: no hay ninguna orden reabierta para la que volver a 15e sea seguro. El ingreso original queda en caja (compensado) y la
--    reapertura deja un reverso tipo 'orden' (detalle.modo = 'reabrir'); con eso, en cada orden reabierta se cumple al menos una:
--      (1) se volvió a cobrar de contado → 2 ingresos vivos: caja_un_ingreso_por_orden (15e) no se puede crear;
--      (2) está abierta tras reabrirse con un ingreso compensado → con el índice de 15e ya no se podría volver a cobrar nunca;
--      (3) tiene su reverso de reapertura → con reversos_unico_total_uidx de SYNC-1 la orden ya no se podría anular nunca (anular_orden
--          insertaría un segundo reverso tipo 'orden'), y si ya se anuló, ese índice no se puede restaurar.
--    Borrar reversos o movimientos de caja para «hacer sitio» falsearía el dinero. Volver atrás con reaperturas exige trabajo manual.
--  · TRABAJOS RÁPIDOS: quitar la tabla con filas borra el registro de quién hizo qué y cómo se decidió. Lo confirmado sobrevive como venta,
--    pero un trabajo «por confirmar» es dinero que el mecánico ya recibió y que todavía NO está en caja: borrarlo lo haría desaparecer sin
--    rastro, y un rechazado pierde su motivo. Tampoco hay forma segura de «guardarlos aparte» dentro de un rollback que deja el esquema
--    idéntico a 15g. Con cualquier trabajo rápido se niega siempre; volver atrás exige primero sacar una copia a mano.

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
  IF to_regclass('public.trabajos_rapidos') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.trabajos_rapidos' INTO n;
    IF n > 0 THEN
      RAISE EXCEPTION 'SYNC-17A ROLLBACK STOP: hay % trabajo(s) rápido(s); quitar la tabla borraría quién hizo qué (y lo «por confirmar» es dinero que aún no está en caja)', n;
    END IF;
  END IF;
END
$pre$;

-- ═══ TRABAJOS RÁPIDOS ═══
DROP FUNCTION IF EXISTS public.trabajos_rapidos_resumen(date,date);
DROP FUNCTION IF EXISTS public.rechazar_trabajo_rapido(uuid,uuid,text,text);
DROP FUNCTION IF EXISTS public.confirmar_trabajo_rapido(uuid,uuid,text);
DROP FUNCTION IF EXISTS public.registrar_trabajo_rapido(uuid,uuid,text,numeric,text,text,timestamptz,text);
DROP TABLE IF EXISTS public.trabajos_rapidos;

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
-- anular_orden vuelve a la de 15b, literal (md5(prosrc) igual)
CREATE OR REPLACE FUNCTION public.anular_orden(p_op uuid, p_orden_id uuid, p_motivo text, p_devolver_stock boolean DEFAULT false,
    p_autorizacion uuid DEFAULT NULL, p_device text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prev jsonb; v_hash text; o record; a record; v_dinero boolean; v_rev uuid; v_cred record; v_comp numeric := 0; v_res jsonb; v_modo text; v_aut uuid;
        it record; v_dev numeric := 0;
BEGIN
  IF COALESCE(length(btrim(p_motivo)), 0) < 3 THEN RAISE EXCEPTION 'El motivo es obligatorio' USING ERRCODE = '22023'; END IF;
  v_hash := md5(jsonb_build_array(p_orden_id, p_motivo, p_devolver_stock)::text);
  v_prev := public.sync_op_iniciar(p_op, 'anular_orden', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;
  SELECT * INTO o FROM public.ordenes WHERE id = p_orden_id FOR UPDATE;
  IF NOT FOUND OR o.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'La orden no existe' USING ERRCODE = '23503'; END IF;
  IF o.anulada THEN RAISE EXCEPTION 'La orden ya está anulada' USING ERRCODE = '22000'; END IF;
  v_dinero := o.finalizada OR EXISTS (SELECT 1 FROM public.caja_movimientos c WHERE c.orden_id = p_orden_id)
              OR EXISTS (SELECT 1 FROM public.creditos c WHERE c.orden_id = p_orden_id);
  IF NOT v_dinero THEN
    IF NOT public.es_admin() THEN RAISE EXCEPTION 'Solo el administrador elimina órdenes' USING ERRCODE = '42501'; END IF;
    v_modo := 'eliminar';
    v_rev := public.sync_registrar_reverso('orden', 'ordenes', p_orden_id, p_motivo, p_op, p_device, NULL, true, NULL, jsonb_build_object('modo', v_modo));
    -- 3.15: vuelve EXACTAMENTE lo aplicado de cada renglón (0 si su presupuesto nunca se aprobó); antes se devolvía la cantidad completa
    FOR it IN SELECT id FROM public.orden_items WHERE orden_id = p_orden_id AND inventario_id IS NOT NULL ORDER BY inventario_id, id LOOP
      v_dev := v_dev - public.sync_reconciliar_renglon(it.id, 0, p_op, v_rev, p_motivo);
    END LOOP;
    UPDATE public.ordenes SET deleted_at = clock_timestamp(), last_op_id = p_op WHERE id = p_orden_id;
  ELSE
    v_modo := 'anular';
    SELECT * INTO a FROM jsonb_to_record(public.sync_autorizar(p_autorizacion, 'anular_orden', 'ordenes', p_orden_id, p_op, NULL, p_device)) AS x(o_autorizado uuid, o_admin boolean);
    v_aut := a.o_autorizado;
    v_rev := public.sync_registrar_reverso('orden', 'ordenes', p_orden_id, p_motivo, p_op, p_device, a.o_autorizado, a.o_admin, p_autorizacion, jsonb_build_object('modo', v_modo, 'devolver_stock', p_devolver_stock));
    v_comp := public.sync_compensar_caja('orden_id', p_orden_id, 'Reverso de orden', clock_timestamp(), 'Anulación de orden #' || substr(p_orden_id::text, 1, 8));
    FOR v_cred IN SELECT id FROM public.creditos WHERE orden_id = p_orden_id AND NOT anulado LOOP
      v_comp := v_comp + public.sync_reversar_credito_i(v_cred.id, v_rev, p_motivo, false);
    END LOOP;
    IF p_devolver_stock THEN
      FOR it IN SELECT id FROM public.orden_items WHERE orden_id = p_orden_id AND inventario_id IS NOT NULL ORDER BY inventario_id, id LOOP
        v_dev := v_dev - public.sync_reconciliar_renglon(it.id, 0, p_op, v_rev, p_motivo);
      END LOOP;
    END IF;
    UPDATE public.ordenes SET anulada = true, anulada_en = clock_timestamp(), last_op_id = p_op WHERE id = p_orden_id;
  END IF;
  PERFORM public.sync_auditar('anular-orden', 'ordenes', p_orden_id::text, v_modo || ': ' || p_motivo || ' · devuelto al inventario ' || v_dev, p_op, p_device, v_aut);
  v_res := jsonb_build_object('reverso_id', v_rev, 'modo', v_modo, 'compensado', v_comp, 'devuelto', v_dev, 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'anular_orden', v_hash, p_device, v_res);
END
$function$;
REVOKE EXECUTE ON FUNCTION public.anular_orden(uuid,uuid,text,boolean,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.anular_orden(uuid,uuid,text,boolean,uuid,text) TO authenticated, service_role;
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
