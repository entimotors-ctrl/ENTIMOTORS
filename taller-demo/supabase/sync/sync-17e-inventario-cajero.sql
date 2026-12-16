-- ENTIMOTORS OS 3.17.2 · sync-17e · EL CAJERO CREA PRODUCTOS (pedido 23 del cliente, opción A) · NO EJECUTADO EN PRODUCCIÓN
-- Va DESPUÉS de sync-17d. Idempotente (×2). Vuelta atrás: sync-17e-rollback.sql. No toca datos ni dinero.
--   Antes (sync-2, D-4): solo el administrador creaba o editaba productos y categorías. La app igual le mostraba al cajero «＋ Repuesto»:
--   el producto se guardaba en su teléfono y la nube lo RECHAZABA (en producción: 0 productos nuevos en 7 días, 2026-12-16).
--   Ahora (opción A, elegida por el usuario 2026-12-16):
--     · el cajero CREA productos (con su existencia inicial: registrar_stock_inicial) y CATEGORÍAS;
--     · el cajero EDITA los datos de un producto (nombre, modelo, categoría, mínimo, código, web, foto) pero NO su PRECIO ni su COSTO,
--       ni lo borra: eso sigue siendo solo del administrador (guardia en el servidor, no solo en la pantalla);
--     · renombrar categorías sigue siendo del administrador; la cantidad sigue entrando SOLO por el ledger (columnas sin permiso).
--   La guardia mira current_user = 'authenticated' (petición directa del cliente): las RPC SECURITY DEFINER (entrada de mercancía, que
--   anota el último costo) siguen como hoy.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';
DO $pre$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sync_fases WHERE fase = '17d') THEN RAISE EXCEPTION 'SYNC-17E STOP: falta sync-17d'; END IF;
END
$pre$;

-- ═══ POLÍTICAS ═══
DROP POLICY IF EXISTS inventario_admin_crea ON public.inventario;
DROP POLICY IF EXISTS inventario_crea ON public.inventario;
CREATE POLICY inventario_crea ON public.inventario AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (public.puede_cobrar());
DROP POLICY IF EXISTS inventario_admin_edita ON public.inventario;
DROP POLICY IF EXISTS inventario_edita ON public.inventario;
CREATE POLICY inventario_edita ON public.inventario AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.puede_cobrar()) WITH CHECK (public.puede_cobrar());
DROP POLICY IF EXISTS categorias_admin_crea ON public.categorias_inv;
DROP POLICY IF EXISTS categorias_crea ON public.categorias_inv;
CREATE POLICY categorias_crea ON public.categorias_inv AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (public.puede_cobrar());

-- ═══ GUARDIA: precio y costo de un producto existente = solo el administrador (el borrado ya lo frena la guardia de sync-2) ═══
CREATE OR REPLACE FUNCTION public.inventario_guardia_cajero()
 RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
BEGIN
  -- SECURITY INVOKER a propósito: current_user es quien hace el UPDATE ('authenticated' = petición directa del cliente;
  -- dentro de una RPC SECURITY DEFINER es el dueño y la guardia no estorba).
  IF current_user = 'authenticated' AND NOT public.es_admin() THEN
    IF NEW.precio_venta IS DISTINCT FROM OLD.precio_venta OR NEW.costo_compra IS DISTINCT FROM OLD.costo_compra THEN
      RAISE EXCEPTION 'Solo el administrador cambia el precio o el costo de un producto' USING ERRCODE = '42501';
    END IF;
    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'Solo el administrador borra un producto' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
REVOKE EXECUTE ON FUNCTION public.inventario_guardia_cajero() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS inventario_guardia_cajero ON public.inventario;
CREATE TRIGGER inventario_guardia_cajero BEFORE UPDATE ON public.inventario FOR EACH ROW EXECUTE FUNCTION public.inventario_guardia_cajero();

-- ═══ EXISTENCIA INICIAL: la misma de 7a, con UN cambio: también el cajero ═══
CREATE OR REPLACE FUNCTION public.registrar_stock_inicial(p_op uuid, p_inventario_id uuid, p_cantidad numeric, p_device text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prev jsonb; v_hash text; v_saldo numeric; v_res jsonb;
BEGIN
  IF NOT public.puede_cobrar() THEN
    RAISE EXCEPTION 'Solo el administrador o el cajero dan de alta el stock inicial de un repuesto' USING ERRCODE = '42501';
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
  -- contrato de migración (SYNC-9, ver sync-7a): como máximo una apertura por producto, para siempre, sin importar el operation_id.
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

INSERT INTO public.sync_fases (fase) VALUES ('17e') ON CONFLICT (fase) DO NOTHING;
DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.registrar_stock_inicial(uuid,uuid,numeric,text)', 'EXECUTE') THEN RAISE EXCEPTION 'SYNC-17E STOP: anon ejecuta registrar_stock_inicial'; END IF;
  IF has_table_privilege('authenticated', 'public.inventario', 'DELETE') OR has_column_privilege('authenticated', 'public.inventario', 'cantidad', 'UPDATE') THEN
    RAISE EXCEPTION 'SYNC-17E STOP: el cliente puede borrar productos o escribir la cantidad';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'inventario_guardia_cajero' AND tgrelid = 'public.inventario'::regclass AND tgenabled = 'O') THEN
    RAISE EXCEPTION 'SYNC-17E STOP: falta la guardia de precio/costo';
  END IF;
  RAISE NOTICE 'SYNC-17E: el cajero crea productos y categorías; precio, costo y borrado siguen siendo del administrador.';
END
$post$;
COMMIT;
