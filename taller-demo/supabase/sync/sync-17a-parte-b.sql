-- ENTIMOTORS OS 3.17.0 · PARTE B · NO EJECUTADO EN PRODUCCIÓN
-- NO EJECUTAR EN PRODUCCIÓN SIN AUTORIZACIÓN EXPLÍCITA. Requiere la cadena SYNC 1..10 + SEC-1C + 15a..15g. Idempotente.
-- Secciones: ENTRADA DE MERCANCÍA, REABRIR ORDEN COBRADA y las que añadan las tareas siguientes de la parte B.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sync_fases WHERE fase = '15g') THEN RAISE EXCEPTION 'SYNC-17A STOP: falta sync-15g'; END IF;
END
$pre$;

-- ═══ ENTRADA DE MERCANCÍA ═══
-- Una entrada SUMA stock sin pedir motivo ni PIN (es la operación normal de recibir mercancía). Admin y cajero (puede_cobrar()).
ALTER TABLE public.inventario_movimientos DROP CONSTRAINT IF EXISTS inventario_movimientos_tipo_check;
ALTER TABLE public.inventario_movimientos ADD CONSTRAINT inventario_movimientos_tipo_check CHECK (tipo IN ('apertura','venta','credito','orden_item','devolucion',
    'reverso_venta','reverso_credito','reverso_item_orden','ajuste','importacion','entrada'));

CREATE OR REPLACE FUNCTION public.registrar_entrada_stock(p_op uuid, p_inventario_id uuid, p_cantidad numeric, p_costo numeric DEFAULT NULL,
    p_nota text DEFAULT NULL, p_occurred_at timestamptz DEFAULT NULL, p_device text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prev jsonb; v_hash text; v_occ timestamptz; v_motivo text; v_costo_ant numeric; v_saldo numeric; v_det text; v_res jsonb;
BEGIN
  IF NOT public.puede_cobrar() THEN RAISE EXCEPTION 'Este usuario no tiene permiso para registrar entradas de mercancía' USING ERRCODE = '42501'; END IF;
  IF p_cantidad IS NULL OR p_cantidad <= 0 THEN RAISE EXCEPTION 'La cantidad debe ser mayor a cero' USING ERRCODE = '22023'; END IF;
  IF p_costo IS NOT NULL AND p_costo < 0 THEN RAISE EXCEPTION 'El costo no puede ser negativo' USING ERRCODE = '22023'; END IF;
  v_hash := md5(jsonb_build_array(p_inventario_id, p_cantidad, p_costo, p_nota)::text);
  v_prev := public.sync_op_iniciar(p_op, 'registrar_entrada_stock', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;
  SELECT i.costo_compra INTO v_costo_ant FROM public.inventario i WHERE i.id = p_inventario_id AND i.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El repuesto no existe' USING ERRCODE = '23503'; END IF;
  v_occ := LEAST(COALESCE(p_occurred_at, clock_timestamp()), clock_timestamp());
  v_motivo := 'Entrada de mercancía' || CASE WHEN COALESCE(btrim(p_nota), '') <> '' THEN ': ' || btrim(p_nota) ELSE '' END;
  v_saldo := public.sync_stock_mover(p_inventario_id, p_cantidad, 'entrada', p_op, false, v_occ, NULL, NULL, NULL, NULL, NULL, v_motivo);
  IF p_costo IS NOT NULL THEN
    UPDATE public.inventario SET costo_compra = p_costo WHERE id = p_inventario_id;
  END IF;
  -- una entrada que deja el stock en orden resuelve la revisión pendiente (igual que ajustar_stock)
  IF v_saldo >= 0 THEN
    UPDATE public.inventario SET requiere_revision = false, revision_motivo = NULL, revision_desde = NULL WHERE id = p_inventario_id AND requiere_revision;
  END IF;
  v_det := v_motivo || ' · +' || trim_scale(p_cantidad)::text
        || CASE WHEN p_costo IS NOT NULL THEN ' · costo ' || COALESCE(trim_scale(v_costo_ant)::text, '—') || ' → ' || trim_scale(p_costo)::text ELSE '' END;
  PERFORM public.sync_auditar('entrada-stock', 'inventario', p_inventario_id::text, v_det, p_op, p_device);
  v_res := jsonb_build_object('inventario_id', p_inventario_id, 'cantidad', p_cantidad, 'saldo', v_saldo,
                              'costo_anterior', v_costo_ant, 'costo', COALESCE(p_costo, v_costo_ant), 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'registrar_entrada_stock', v_hash, p_device, v_res);
END
$function$;
REVOKE EXECUTE ON FUNCTION public.registrar_entrada_stock(uuid,uuid,numeric,numeric,text,timestamptz,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_entrada_stock(uuid,uuid,numeric,numeric,text,timestamptz,text) TO authenticated, service_role;

-- ═══ REABRIR ORDEN COBRADA ═══
-- Reabrir deshace el COBRO (no el trabajo): el ingreso de caja se compensa con un egreso (reverso_de), el crédito de la orden se anula con
-- sus abonos compensados, y la orden vuelve a «entregada sin cobrar» con sus renglones y su stock intactos para corregirla y cobrarla otra
-- vez con finalizar_orden. DESTRUCTIVA: PIN del propietario para todos, también el admin (sync_accion_destructiva). El dinero solo se
-- mueve por reverso: el ingreso original queda en caja, compensado.
-- Por eso «un ingreso por orden» (15e) pasa a «un ingreso por COBRO de la orden»: cada ingreso lleva orden_cobro = reaperturas + 1 de su
-- orden, que pone un trigger (finalizar_orden y sync_caja no cambian de firma). Sigue imposible cobrar dos veces el MISMO cobro.
ALTER TABLE public.ordenes ADD COLUMN IF NOT EXISTS reaperturas integer NOT NULL DEFAULT 0;
ALTER TABLE public.caja_movimientos ADD COLUMN IF NOT EXISTS orden_cobro smallint NOT NULL DEFAULT 1;

CREATE OR REPLACE FUNCTION public.caja_orden_cobro_asignar()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  -- solo el ingreso de una orden (no sus compensaciones): el número lo decide la base, nunca quien inserta. La orden ya está bloqueada
  -- (FOR UPDATE) por finalizar_orden / reabrir_orden, así que reaperturas no cambia mientras se lee.
  IF NEW.tipo = 'ingreso' AND NEW.orden_id IS NOT NULL AND NEW.reverso_de IS NULL THEN
    NEW.orden_cobro := COALESCE((SELECT o.reaperturas + 1 FROM public.ordenes o WHERE o.id = NEW.orden_id), 1);
  END IF;
  RETURN NEW;
END
$function$;
REVOKE EXECUTE ON FUNCTION public.caja_orden_cobro_asignar() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.caja_orden_cobro_asignar() TO service_role;
DROP TRIGGER IF EXISTS caja_orden_cobro_asignar ON public.caja_movimientos;
CREATE TRIGGER caja_orden_cobro_asignar BEFORE INSERT ON public.caja_movimientos FOR EACH ROW EXECUTE FUNCTION public.caja_orden_cobro_asignar();

-- la garantía nueva se crea ANTES de quitar la de 15e (misma transacción: nunca hay un instante sin garantía). Los ingresos ya existentes
-- tienen orden_cobro = 1 (DEFAULT) y la de 15e garantizaba uno por orden, así que la nueva no puede fallar al crearse.
CREATE UNIQUE INDEX IF NOT EXISTS caja_un_ingreso_por_orden_cobro ON public.caja_movimientos (orden_id, orden_cobro)
  WHERE orden_id IS NOT NULL AND reverso_de IS NULL AND tipo = 'ingreso';
DROP INDEX IF EXISTS public.caja_un_ingreso_por_orden;

-- reversos (SYNC-1): «un reverso total por registro» seguía valiendo para las órdenes (anular/eliminar una sola vez). Una REAPERTURA es
-- repetible (como una devolución parcial): reabrir → cobrar → reabrir → … → anular deja varios reversos tipo 'orden' de la misma orden, uno
-- por reapertura (detalle.modo = 'reabrir') y como mucho UNO de anulación. El índice conserva su nombre y su garantía para todo lo demás;
-- la nueva condición es más débil que la original, así que los datos existentes la cumplen.
DO $rev$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'reversos_unico_total_uidx' AND indexdef LIKE '%reabrir%') THEN
    DROP INDEX IF EXISTS public.reversos_unico_total_uidx;
    CREATE UNIQUE INDEX reversos_unico_total_uidx ON public.reversos (entidad, registro_id, tipo)
      WHERE tipo IN ('venta','abono','credito','caja') OR (tipo = 'orden' AND (detalle->>'modo') IS DISTINCT FROM 'reabrir');
  END IF;
END
$rev$;

-- matriz de destructivas = la de 15e + reabrir_orden
CREATE OR REPLACE FUNCTION public.sync_accion_destructiva(p_accion text)
 RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $function$
  SELECT p_accion = ANY (ARRAY['reversar_venta', 'reversar_credito', 'reversar_abono', 'reversar_caja', 'anular_orden', 'eliminar_usuario', 'restaurar_respaldo',
                               'reabrir_orden'])
$function$;
REVOKE EXECUTE ON FUNCTION public.sync_accion_destructiva(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_accion_destructiva(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reabrir_orden(p_op uuid, p_orden_id uuid, p_motivo text, p_autorizacion uuid DEFAULT NULL, p_device text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prev jsonb; v_hash text; o record; a record; v_rev uuid; v_cred record; v_comp numeric := 0; v_n integer; v_res jsonb;
BEGIN
  IF NOT public.puede_cobrar() THEN RAISE EXCEPTION 'Este usuario no tiene permiso para reabrir órdenes' USING ERRCODE = '42501'; END IF;
  IF COALESCE(length(btrim(p_motivo)), 0) < 3 THEN RAISE EXCEPTION 'El motivo es obligatorio' USING ERRCODE = '22023'; END IF;
  v_hash := md5(jsonb_build_array(p_orden_id, p_motivo)::text);
  v_prev := public.sync_op_iniciar(p_op, 'reabrir_orden', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;

  SELECT * INTO o FROM public.ordenes WHERE id = p_orden_id FOR UPDATE;
  IF NOT FOUND OR o.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'La orden no existe' USING ERRCODE = '23503'; END IF;
  IF o.anulada THEN RAISE EXCEPTION 'La orden está anulada: no se reabre' USING ERRCODE = '22000'; END IF;
  IF NOT o.finalizada THEN RAISE EXCEPTION 'La orden no está cobrada' USING ERRCODE = '22000'; END IF;
  -- solo se reabre un cobro que la nube VE (caja o crédito de la orden, vivo o ya revertido; como finanzas_invariantes «orden finalizada
  -- con dinero»). Una orden cobrada con total y sin ningún rastro (p. ej. cobrada en un equipo 3.13 e importada sin su caja) no se reabre:
  -- no habría qué compensar y el cobro nuevo duplicaría ese dinero.
  IF (SELECT COALESCE(sum(oi.cantidad * oi.precio), 0) FROM public.orden_items oi WHERE oi.orden_id = p_orden_id) > 0
     AND NOT EXISTS (SELECT 1 FROM public.caja_movimientos x WHERE x.orden_id = p_orden_id AND x.tipo = 'ingreso')
     AND NOT EXISTS (SELECT 1 FROM public.creditos k WHERE k.orden_id = p_orden_id) THEN
    RAISE EXCEPTION 'No se encuentra el cobro de esta orden en caja ni en créditos: reabrirla duplicaría el dinero' USING ERRCODE = '22000';
  END IF;

  SELECT * INTO a FROM jsonb_to_record(public.sync_autorizar(p_autorizacion, 'reabrir_orden', 'ordenes', p_orden_id, p_op, NULL, p_device)) AS x(o_autorizado uuid, o_admin boolean);
  v_rev := public.sync_registrar_reverso('orden', 'ordenes', p_orden_id, p_motivo, p_op, p_device, a.o_autorizado, a.o_admin, p_autorizacion, jsonb_build_object('modo', 'reabrir'));
  -- contado: compensa el ingreso VIVO de la orden. sync_compensar_caja salta lo ya compensado (reaperturas anteriores), así que cada
  -- ingreso recibe exactamente una compensación aunque la orden se reabra varias veces o se anule después.
  v_comp := public.sync_compensar_caja('orden_id', p_orden_id, 'Reverso de orden', clock_timestamp(), 'Reapertura de orden #' || substr(p_orden_id::text, 1, 8));
  -- crédito: se anula con sus abonos compensados (el stock no vuelve: la orden sigue usando los repuestos). FOR UPDATE: un abono en curso
  -- (sync_abonar bloquea el crédito, no la orden) termina antes y su abono se ve y se compensa; nunca queda un abono vivo en un crédito anulado.
  FOR v_cred IN SELECT id FROM public.creditos WHERE orden_id = p_orden_id AND NOT anulado ORDER BY id FOR UPDATE LOOP
    v_comp := v_comp + public.sync_reversar_credito_i(v_cred.id, v_rev, p_motivo, false);
  END LOOP;

  -- vuelve a «entregada sin cobrar»: renglones, presupuesto y lo aplicado de stock no cambian. Se limpia todo lo que describía el cobro.
  UPDATE public.ordenes SET finalizada = false, finalizado_en = NULL, tipo_cobro = NULL, credito_id = NULL, margen = NULL,
         metodo_pago = NULL, abono_inicial = NULL, abono_metodo = NULL, reaperturas = reaperturas + 1, last_op_id = p_op
   WHERE id = p_orden_id
   RETURNING reaperturas INTO v_n;
  PERFORM public.sync_auditar('reabrir-orden', 'ordenes', p_orden_id::text, p_motivo || ' · compensado ' || v_comp || ' · reapertura ' || v_n,
                              p_op, p_device, a.o_autorizado);
  v_res := jsonb_build_object('orden_id', p_orden_id, 'reverso_id', v_rev, 'compensado', v_comp, 'reaperturas', v_n, 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'reabrir_orden', v_hash, p_device, v_res);
END
$function$;
REVOKE EXECUTE ON FUNCTION public.reabrir_orden(uuid,uuid,text,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reabrir_orden(uuid,uuid,text,uuid,text) TO authenticated, service_role;

-- anular_orden: la de 15b, IDÉNTICA salvo el FOR UPDATE de su bucle de créditos: misma carrera que en reabrir_orden con
-- un abono concurrente (abono vivo en un crédito anulado). El rollback devuelve la de 15b literal (md5(prosrc) igual).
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
    FOR v_cred IN SELECT id FROM public.creditos WHERE orden_id = p_orden_id AND NOT anulado FOR UPDATE LOOP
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

INSERT INTO public.sync_fases (fase) VALUES ('17a') ON CONFLICT (fase) DO NOTHING;
DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.registrar_entrada_stock(uuid,uuid,numeric,numeric,text,timestamptz,text)', 'EXECUTE') THEN RAISE EXCEPTION 'SYNC-17A STOP: anon ejecuta registrar_entrada_stock'; END IF;
  IF has_function_privilege('anon', 'public.reabrir_orden(uuid,uuid,text,uuid,text)', 'EXECUTE') THEN RAISE EXCEPTION 'SYNC-17A STOP: anon ejecuta reabrir_orden'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'caja_un_ingreso_por_orden_cobro')
     OR EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'caja_un_ingreso_por_orden') THEN
    RAISE EXCEPTION 'SYNC-17A STOP: la garantía de un ingreso por cobro de orden no quedó en su sitio';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'caja_orden_cobro_asignar' AND tgrelid = 'public.caja_movimientos'::regclass AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'SYNC-17A STOP: falta el trigger caja_orden_cobro_asignar';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'reversos_unico_total_uidx' AND indexdef LIKE '%reabrir%') THEN
    RAISE EXCEPTION 'SYNC-17A STOP: reversos_unico_total_uidx no admite reaperturas repetidas';
  END IF;
  IF NOT public.sync_accion_destructiva('reabrir_orden') THEN RAISE EXCEPTION 'SYNC-17A STOP: reabrir_orden no es destructiva'; END IF;
  RAISE NOTICE 'SYNC-17A: entrada de mercancía y reabrir orden cobrada listas.';
END
$post$;
COMMIT;
