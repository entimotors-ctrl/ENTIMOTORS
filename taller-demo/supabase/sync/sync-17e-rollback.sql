-- ENTIMOTORS OS 3.17.2 · ROLLBACK de sync-17e-inventario-cajero.sql · NO EJECUTADO EN PRODUCCIÓN
-- Vuelve a «solo el administrador crea y edita productos y categorías» (sync-2 / sync-7a). Los productos que el cajero ya creó se quedan
-- (son datos del negocio). Va ANTES del rollback de 17d.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS inventario_guardia_cajero ON public.inventario;
DROP FUNCTION IF EXISTS public.inventario_guardia_cajero();
DROP POLICY IF EXISTS inventario_crea ON public.inventario;
DROP POLICY IF EXISTS inventario_admin_crea ON public.inventario;
CREATE POLICY inventario_admin_crea ON public.inventario AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (public.es_admin());
DROP POLICY IF EXISTS inventario_edita ON public.inventario;
DROP POLICY IF EXISTS inventario_admin_edita ON public.inventario;
CREATE POLICY inventario_admin_edita ON public.inventario AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.es_admin()) WITH CHECK (public.es_admin());
DROP POLICY IF EXISTS categorias_crea ON public.categorias_inv;
DROP POLICY IF EXISTS categorias_admin_crea ON public.categorias_inv;
CREATE POLICY categorias_admin_crea ON public.categorias_inv AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (public.es_admin());

CREATE OR REPLACE FUNCTION public.registrar_stock_inicial(p_op uuid, p_inventario_id uuid, p_cantidad numeric, p_device text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prev jsonb; v_hash text; v_saldo numeric; v_res jsonb;
BEGIN
  IF NOT public.es_admin() THEN
    RAISE EXCEPTION 'Solo el administrador da de alta el stock inicial de un repuesto' USING ERRCODE = '42501';
  END IF;
  IF p_cantidad IS NULL OR p_cantidad < 0 THEN
    RAISE EXCEPTION 'La cantidad inicial no puede ser negativa' USING ERRCODE = '22023';
  END IF;

  v_hash := md5(jsonb_build_array(p_inventario_id, p_cantidad)::text);
  v_prev := public.sync_op_iniciar(p_op, 'registrar_stock_inicial', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;

  IF NOT EXISTS (SELECT 1 FROM public.inventario i WHERE i.id = p_inventario_id AND i.deleted_at IS NULL FOR UPDATE) THEN
    RAISE EXCEPTION 'El repuesto no existe' USING ERRCODE = '23503';
  END IF;
  -- contrato de migración (SYNC-9, ver cabecera del archivo): como máximo una apertura por producto, para
  -- siempre, sin importar el operation_id.
  IF EXISTS (SELECT 1 FROM public.inventario_movimientos m WHERE m.inventario_id = p_inventario_id AND m.tipo = 'apertura') THEN
    RAISE EXCEPTION 'Este repuesto ya tiene un stock de apertura registrado' USING ERRCODE = '22000';
  END IF;

  v_saldo := public.sync_stock_mover(p_inventario_id, p_cantidad, 'apertura', p_op, false, clock_timestamp(),
      NULL, NULL, NULL, NULL, NULL, 'Stock inicial al crear el repuesto');
  PERFORM public.sync_auditar('stock-apertura', 'inventario', p_inventario_id::text, 'Apertura de ' || COALESCE(p_cantidad, 0), p_op, p_device);
  v_res := jsonb_build_object('inventario_id', p_inventario_id, 'cantidad', p_cantidad, 'saldo', COALESCE(v_saldo, 0), 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'registrar_stock_inicial', v_hash, p_device, v_res);
END
$function$;
REVOKE EXECUTE ON FUNCTION public.registrar_stock_inicial(uuid, uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_stock_inicial(uuid, uuid, numeric, text) TO authenticated, service_role;

DELETE FROM public.sync_fases WHERE fase = '17e';
DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname IN ('inventario_crea', 'inventario_edita', 'categorias_crea')) THEN
    RAISE EXCEPTION 'SYNC-17E ROLLBACK STOP: quedaron políticas de 17e';
  END IF;
  RAISE NOTICE 'SYNC-17E ROLLBACK: listo (solo el administrador crea productos).';
END
$post$;
COMMIT;
