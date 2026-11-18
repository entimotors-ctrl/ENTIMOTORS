-- ENTIMOTORS OS 3.17.0 · PARTE B · NO EJECUTADO EN PRODUCCIÓN
-- NO EJECUTAR EN PRODUCCIÓN SIN AUTORIZACIÓN EXPLÍCITA. Requiere la cadena SYNC 1..10 + SEC-1C + 15a..15g. Idempotente.
-- Secciones: ENTRADA DE MERCANCÍA (esta) y las que añadan las tareas siguientes de la parte B.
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

INSERT INTO public.sync_fases (fase) VALUES ('17a') ON CONFLICT (fase) DO NOTHING;
DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.registrar_entrada_stock(uuid,uuid,numeric,numeric,text,timestamptz,text)', 'EXECUTE') THEN RAISE EXCEPTION 'SYNC-17A STOP: anon ejecuta registrar_entrada_stock'; END IF;
  RAISE NOTICE 'SYNC-17A: entrada de mercancía lista.';
END
$post$;
COMMIT;
