-- ENTIMOTORS OS 3.17.2 · sync-17d · RENDIMIENTO DEL MECÁNICO (pedido 17 del cliente) · NO EJECUTADO EN PRODUCCIÓN
-- Va DESPUÉS de sync-17c. Idempotente (×2). Vuelta atrás: sync-17d-rollback.sql. Solo AGREGA una función de lectura: no toca tablas,
-- datos, dinero ni ninguna RPC existente.
--   · mi_rendimiento(p_desde, p_hasta): lo que hizo EL MECÁNICO QUE PREGUNTA (auth.uid()) en un rango de días del negocio
--     (America/Tegucigalpa), renglón por renglón, con cantidad y precio. SOLO LECTURA: el mecánico lo ve, no lo modifica.
--     El cliente (2026-12-16): «que el mecánico vea su rendimiento, nomás verlo, no puede modificar nada, solo lo que él hizo, el precio
--     y la cantidad».
--   · Cuenta TODO su trabajo (opción por defecto aceptada por el usuario):
--       1. la mano de obra de SUS órdenes de taller cerradas (finalizada, no anuladas, no borradas, origen taller), por fecha de cierre;
--          un renglón viejo sin tipo y sin producto cuenta (era trabajo); los repuestos NO (no son trabajo suyo);
--       2. sus trabajos rápidos por confirmar o confirmados (los rechazados no), por fecha en que los hizo;
--       3. lo que la caja cobró a su nombre en venta rápida con «Cobrar servicio» (renglones sin producto que no son repuesto manual,
--          menos lo devuelto), sin repetir la venta que nació de un trabajo rápido (ya está en 2).
--   · Un mecánico NO ve ni los repuestos ni el dinero de otros; el admin y el cajero no la necesitan (tienen Finanzas). Una cuenta
--     desactivada no ve nada (es_mecanico_activo).
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';
DO $pre$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sync_fases WHERE fase = '17c') THEN RAISE EXCEPTION 'SYNC-17D STOP: falta sync-17c'; END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.mi_rendimiento(p_desde date DEFAULT NULL, p_hasta date DEFAULT NULL)
 RETURNS TABLE (origen text, ref_id uuid, placa text, descripcion text, cantidad numeric, precio numeric, monto numeric, estado text, fecha timestamptz)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  z CONSTANT text := 'America/Tegucigalpa';
  v_yo uuid := auth.uid();
  v_hoy date := (clock_timestamp() AT TIME ZONE 'America/Tegucigalpa')::date;
  v_desde date; v_hasta date; i_r timestamptz; f_r timestamptz;
BEGIN
  IF v_yo IS NULL OR NOT public.es_mecanico_activo() THEN
    RAISE EXCEPTION 'Solo un mecánico activo ve su propio rendimiento' USING ERRCODE = '42501';
  END IF;
  v_desde := COALESCE(p_desde, v_hoy);
  v_hasta := COALESCE(p_hasta, v_hoy);
  IF v_hasta < v_desde THEN RAISE EXCEPTION 'El rango está al revés' USING ERRCODE = '22023'; END IF;
  IF v_hasta - v_desde > 400 THEN RAISE EXCEPTION 'Rango demasiado largo (máximo 400 días)' USING ERRCODE = '22023'; END IF;
  i_r := v_desde::timestamp AT TIME ZONE z;
  f_r := (v_hasta + 1)::timestamp AT TIME ZONE z;
  RETURN QUERY
  -- 1. mano de obra de sus órdenes de taller cerradas
  SELECT 'orden'::text, o.id, m.placa, oi.nombre, oi.cantidad, oi.precio, round(oi.cantidad * oi.precio, 2), 'cobrada'::text, o.finalizado_en
    FROM public.ordenes o
    JOIN public.orden_items oi ON oi.orden_id = o.id
    LEFT JOIN public.motos m ON m.id = o.moto_id
   WHERE o.mecanico_id = v_yo AND o.finalizada AND NOT o.anulada AND o.deleted_at IS NULL AND o.origen_trabajo = 'taller'
     AND o.finalizado_en >= i_r AND o.finalizado_en < f_r
     AND (oi.tipo = 'mano_obra' OR (oi.tipo IS NULL AND oi.inventario_id IS NULL))
  UNION ALL
  -- 2. sus trabajos rápidos (por confirmar o confirmados)
  SELECT 'trabajo_rapido'::text, tr.id, tr.placa, tr.descripcion, 1::numeric, tr.precio, tr.precio, tr.estado, tr.occurred_at
    FROM public.trabajos_rapidos tr
   WHERE tr.mecanico_id = v_yo AND tr.estado IN ('por_confirmar', 'confirmado') AND tr.occurred_at >= i_r AND tr.occurred_at < f_r
  UNION ALL
  -- 3. lo cobrado a su nombre en venta rápida («Cobrar servicio»), menos lo devuelto; sin la venta de un trabajo rápido
  SELECT 'cobro'::text, v.id, NULL::text, vi.nombre, GREATEST(vi.cantidad - d.qty, 0), vi.precio, round(GREATEST(vi.cantidad - d.qty, 0) * vi.precio, 2),
         'cobrado'::text, COALESCE(v.occurred_at, v.creado_en)
    FROM public.ventas v
    JOIN public.venta_items vi ON vi.venta_id = v.id AND vi.inventario_id IS NULL AND vi.tipo IS DISTINCT FROM 'repuesto_manual' AND vi.tipo IS DISTINCT FROM 'repuesto_inventario'
    CROSS JOIN LATERAL (
      SELECT COALESCE(sum(x.cantidad), 0) AS qty
        FROM public.reversos r2, jsonb_to_recordset(r2.detalle->'items') AS x(venta_item_id uuid, cantidad numeric)
       WHERE r2.entidad = 'ventas' AND r2.registro_id = v.id AND r2.tipo = 'devolucion' AND x.venta_item_id = vi.id) d
   WHERE v.mecanico_id = v_yo AND NOT v.anulada
     AND COALESCE(v.occurred_at, v.creado_en) >= i_r AND COALESCE(v.occurred_at, v.creado_en) < f_r
     AND vi.cantidad - d.qty > 0
     AND NOT EXISTS (SELECT 1 FROM public.trabajos_rapidos t2 WHERE t2.venta_id = v.id)
  ORDER BY 9 DESC;
END
$function$;
REVOKE EXECUTE ON FUNCTION public.mi_rendimiento(date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mi_rendimiento(date,date) TO authenticated, service_role;

INSERT INTO public.sync_fases (fase) VALUES ('17d') ON CONFLICT (fase) DO NOTHING;
DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.mi_rendimiento(date,date)', 'EXECUTE') THEN RAISE EXCEPTION 'SYNC-17D STOP: anon ejecuta mi_rendimiento'; END IF;
  IF (SELECT provolatile FROM pg_proc WHERE oid = 'public.mi_rendimiento(date,date)'::regprocedure) <> 's' THEN RAISE EXCEPTION 'SYNC-17D STOP: mi_rendimiento debe ser de solo lectura (STABLE)'; END IF;
  RAISE NOTICE 'SYNC-17D: rendimiento del mecánico listo.';
END
$post$;
COMMIT;
