-- ENTIMOTORS OS 3.17.1 · sync-17c · TIPO DE RENGLÓN EN VENTAS Y CRÉDITOS + PROVEEDORES Y COMPRAS · NO EJECUTADO EN PRODUCCIÓN
-- Va DESPUÉS de sync-17b. Idempotente (×2). Vuelta atrás: sync-17c-rollback.sql.
--   · venta_items.tipo / credito_items.tipo: mano_obra | repuesto_inventario | repuesto_manual; NULL = sin clasificar (lo anterior no se adivina).
--     registrar_venta_v2, registrar_credito y finalizar_orden son las vigentes (SYNC-3 / 15b) con UN cambio: guardan el tipo. El cliente
--     que no lo manda (3.17.0 y anteriores) sigue igual.
--   · trabajos_rapidos_resumen deja de contar como trabajo del mecánico un «producto fuera de inventario».
--   · registrar_entrada_stock gana p_proveedor (último, opcional): busca o crea el proveedor por nombre y anota la compra. El costo del
--     producto sigue siendo el ÚLTIMO (decisión del usuario, 2026-12-14).
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';
DO $pre$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sync_fases WHERE fase = '17b') THEN RAISE EXCEPTION 'SYNC-17C STOP: falta sync-17b'; END IF;
END
$pre$;

-- ═══ TIPO DE RENGLÓN ═══
ALTER TABLE public.venta_items ADD COLUMN IF NOT EXISTS tipo text;
ALTER TABLE public.credito_items ADD COLUMN IF NOT EXISTS tipo text;
DO $chk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venta_items_tipo_chk') THEN
    ALTER TABLE public.venta_items ADD CONSTRAINT venta_items_tipo_chk CHECK (tipo IS NULL OR tipo IN ('mano_obra', 'repuesto_inventario', 'repuesto_manual'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credito_items_tipo_chk') THEN
    ALTER TABLE public.credito_items ADD CONSTRAINT credito_items_tipo_chk CHECK (tipo IS NULL OR tipo IN ('mano_obra', 'repuesto_inventario', 'repuesto_manual'));
  END IF;
END
$chk$;

CREATE OR REPLACE FUNCTION public.registrar_venta_v2(p_op uuid, p_cliente_id uuid, p_cliente_nombre text, p_metodo_pago text,
    p_efectivo numeric, p_items jsonb, p_occurred_at timestamptz DEFAULT NULL, p_offline boolean DEFAULT false,
    p_device text DEFAULT NULL, p_venta_id uuid DEFAULT NULL, p_mecanico_id uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_prev jsonb; v_hash text; v_id uuid; v_total numeric := 0; v_occ timestamptz; v_off boolean;
  r record; v_saldo numeric; v_neg jsonb := '[]'::jsonb; v_mec text; v_res jsonb;
BEGIN
  IF NOT public.puede_cobrar() THEN RAISE EXCEPTION 'Este usuario no tiene permiso para cobrar' USING ERRCODE = '42501'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'La venta no tiene renglones' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(btrim(p_metodo_pago), '') = '' THEN RAISE EXCEPTION 'Falta el método de pago' USING ERRCODE = '22023'; END IF;
  v_hash := md5(jsonb_build_array(p_cliente_id, p_cliente_nombre, p_metodo_pago, p_efectivo, p_items, p_occurred_at, p_offline, p_venta_id, p_mecanico_id)::text);
  v_prev := public.sync_op_iniciar(p_op, 'registrar_venta_v2', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;

  v_occ := LEAST(COALESCE(p_occurred_at, clock_timestamp()), clock_timestamp());
  -- el servidor no puede verificar que fue offline: solo se acepta stock negativo si el hecho es anterior a la recepción
  v_off := COALESCE(p_offline, false) AND v_occ < clock_timestamp() - interval '20 seconds';

  FOR r IN SELECT * FROM jsonb_to_recordset(p_items) AS x(item_id uuid, inventario_id uuid, nombre text, cantidad numeric, precio numeric) LOOP
    IF r.cantidad IS NULL OR r.cantidad <= 0 OR r.precio IS NULL OR r.precio < 0 THEN
      RAISE EXCEPTION 'Renglón inválido: cantidad y precio deben ser positivos' USING ERRCODE = '22023';
    END IF;
    IF r.inventario_id IS NULL AND COALESCE(btrim(r.nombre), '') = '' THEN RAISE EXCEPTION 'Renglón sin nombre' USING ERRCODE = '22023'; END IF;
    v_total := v_total + r.cantidad * r.precio;
  END LOOP;
  v_total := round(v_total, 2);
  SELECT p.nombre INTO v_mec FROM public.perfiles p WHERE p.id = COALESCE(p_mecanico_id, auth.uid());
  v_id := COALESCE(p_venta_id, gen_random_uuid());

  INSERT INTO public.ventas (id, cliente_id, cliente_nombre, metodo_pago, total, efectivo_recibido, cambio, mecanico, mecanico_id,
      dispositivo, occurred_at, op_id, capturada_offline)
  VALUES (v_id, p_cliente_id, p_cliente_nombre, p_metodo_pago, v_total, p_efectivo, GREATEST(0, COALESCE(p_efectivo, 0) - v_total),
      v_mec, COALESCE(p_mecanico_id, auth.uid()), p_device, v_occ, p_op, COALESCE(p_offline, false));

  -- stock: un movimiento por producto, en orden fijo para evitar interbloqueos
  FOR r IN SELECT x.inventario_id AS inv, sum(x.cantidad) AS cant
             FROM jsonb_to_recordset(p_items) AS x(inventario_id uuid, cantidad numeric)
            WHERE x.inventario_id IS NOT NULL GROUP BY x.inventario_id ORDER BY x.inventario_id LOOP
    v_saldo := public.sync_stock_mover(r.inv, -r.cant, 'venta', p_op, v_off, v_occ, v_id);
    IF v_saldo < 0 THEN v_neg := v_neg || jsonb_build_object('inventario_id', r.inv, 'saldo', v_saldo); END IF;
  END LOOP;

  INSERT INTO public.venta_items (id, venta_id, inventario_id, nombre, cantidad, precio, costo_unitario, costo_estimado, tipo)
  SELECT COALESCE(x.item_id, gen_random_uuid()), v_id, x.inventario_id, COALESCE(NULLIF(btrim(x.nombre), ''), i.nombre),
         x.cantidad, x.precio, COALESCE(i.costo_compra, 0), false, public.sync_tipo_renglon(x.tipo, x.inventario_id)
    FROM jsonb_to_recordset(p_items) AS x(item_id uuid, inventario_id uuid, nombre text, cantidad numeric, precio numeric, tipo text)
    LEFT JOIN public.inventario i ON i.id = x.inventario_id;

  PERFORM public.sync_caja('ingreso', 'Venta mostrador', v_total, p_metodo_pago, 'Venta #' || substr(v_id::text, 1, 8), v_occ, p_op, v_id);
  PERFORM public.sync_auditar('venta', 'ventas', v_id::text, 'Total ' || v_total, p_op, p_device);
  IF jsonb_array_length(v_neg) > 0 THEN
    PERFORM public.sync_auditar('stock_negativo', 'inventario', v_id::text, 'Venta offline dejó stock negativo: ' || v_neg::text, p_op, p_device, NULL, 'revision');
  END IF;

  v_res := jsonb_build_object('venta_id', v_id, 'total', v_total, 'stock_negativo', v_neg, 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'registrar_venta_v2', v_hash, p_device, v_res);
END
$function$;

CREATE OR REPLACE FUNCTION public.registrar_credito(p_op uuid, p_cliente_id uuid, p_cliente_nombre text, p_cliente_telefono text,
    p_items jsonb, p_vencimiento date DEFAULT NULL, p_nota text DEFAULT NULL, p_abono_inicial numeric DEFAULT 0,
    p_abono_metodo text DEFAULT NULL, p_occurred_at timestamptz DEFAULT NULL, p_offline boolean DEFAULT false,
    p_device text DEFAULT NULL, p_credito_id uuid DEFAULT NULL, p_origen text DEFAULT NULL, p_orden_id uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_prev jsonb; v_hash text; v_id uuid; v_total numeric := 0; v_occ timestamptz; v_off boolean; r record;
  v_neg jsonb := '[]'::jsonb; v_saldo numeric; v_res jsonb; v_ab jsonb;
BEGIN
  IF NOT public.puede_cobrar() THEN RAISE EXCEPTION 'Este usuario no tiene permiso para registrar créditos' USING ERRCODE = '42501'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Agrega al menos un repuesto o servicio' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(btrim(p_cliente_nombre), '') = '' THEN RAISE EXCEPTION 'Falta el cliente' USING ERRCODE = '22023'; END IF;
  v_hash := md5(jsonb_build_array(p_cliente_id, p_cliente_nombre, p_cliente_telefono, p_items, p_vencimiento, p_nota, p_abono_inicial,
                                  p_abono_metodo, p_occurred_at, p_offline, p_credito_id, p_origen, p_orden_id)::text);
  v_prev := public.sync_op_iniciar(p_op, 'registrar_credito', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;

  v_occ := LEAST(COALESCE(p_occurred_at, clock_timestamp()), clock_timestamp());
  v_off := COALESCE(p_offline, false) AND v_occ < clock_timestamp() - interval '20 seconds';
  FOR r IN SELECT * FROM jsonb_to_recordset(p_items) AS x(cantidad numeric, precio numeric) LOOP
    IF r.cantidad IS NULL OR r.cantidad <= 0 OR r.precio IS NULL OR r.precio < 0 THEN
      RAISE EXCEPTION 'Renglón inválido: cantidad y precio deben ser positivos' USING ERRCODE = '22023';
    END IF;
    v_total := v_total + r.cantidad * r.precio;
  END LOOP;
  v_total := round(v_total, 2);
  IF COALESCE(p_abono_inicial, 0) > v_total + 0.01 THEN RAISE EXCEPTION 'La entrada supera el total del crédito' USING ERRCODE = '23514'; END IF;
  v_id := COALESCE(p_credito_id, gen_random_uuid());

  INSERT INTO public.creditos (id, cliente_id, cliente_nombre, cliente_telefono, total, abonado, saldo, estado, origen, orden_id,
      nota, vencimiento, mecanico, mecanico_id, dispositivo, occurred_at, op_id)
  VALUES (v_id, p_cliente_id, p_cliente_nombre, p_cliente_telefono, v_total, 0, v_total, 'pendiente', p_origen, p_orden_id, p_nota,
      p_vencimiento, (SELECT p.nombre FROM public.perfiles p WHERE p.id = auth.uid()), auth.uid(), p_device, v_occ, p_op);

  FOR r IN SELECT x.inventario_id AS inv, sum(x.cantidad) AS cant
             FROM jsonb_to_recordset(p_items) AS x(inventario_id uuid, cantidad numeric)
            WHERE x.inventario_id IS NOT NULL GROUP BY x.inventario_id ORDER BY x.inventario_id LOOP
    v_saldo := public.sync_stock_mover(r.inv, -r.cant, 'credito', p_op, v_off, v_occ, NULL, v_id);
    IF v_saldo < 0 THEN v_neg := v_neg || jsonb_build_object('inventario_id', r.inv, 'saldo', v_saldo); END IF;
  END LOOP;
  INSERT INTO public.credito_items (id, credito_id, inventario_id, nombre, cantidad, precio, costo_unitario, tipo)
  SELECT COALESCE(x.item_id, gen_random_uuid()), v_id, x.inventario_id, COALESCE(NULLIF(btrim(x.nombre), ''), i.nombre),
         x.cantidad, x.precio, COALESCE(i.costo_compra, x.costo_unitario, 0), public.sync_tipo_renglon(x.tipo, x.inventario_id)
    FROM jsonb_to_recordset(p_items) AS x(item_id uuid, inventario_id uuid, nombre text, cantidad numeric, precio numeric, costo_unitario numeric, tipo text)
    LEFT JOIN public.inventario i ON i.id = x.inventario_id;

  IF COALESCE(p_abono_inicial, 0) > 0 THEN
    v_ab := public.sync_abonar(v_id, p_abono_inicial, COALESCE(p_abono_metodo, 'efectivo'), v_occ, NULL, p_op::text || ':ini');
  END IF;
  PERFORM public.sync_auditar('credito', 'creditos', v_id::text, 'Total ' || v_total, p_op, p_device);
  IF jsonb_array_length(v_neg) > 0 THEN
    PERFORM public.sync_auditar('stock_negativo', 'inventario', v_id::text, 'Crédito offline dejó stock negativo: ' || v_neg::text, p_op, p_device, NULL, 'revision');
  END IF;
  v_res := jsonb_build_object('credito_id', v_id, 'total', v_total, 'saldo', COALESCE((v_ab->>'saldo')::numeric, v_total), 'stock_negativo', v_neg, 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'registrar_credito', v_hash, p_device, v_res);
END
$function$;

CREATE OR REPLACE FUNCTION public.finalizar_orden(p_op uuid, p_orden_id uuid, p_tipo_cobro text, p_metodo_pago text DEFAULT NULL,
    p_abono numeric DEFAULT 0, p_abono_metodo text DEFAULT NULL, p_vencimiento date DEFAULT NULL,
    p_occurred_at timestamptz DEFAULT NULL, p_device text DEFAULT NULL, p_credito_id uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_prev jsonb; v_hash text; o record; v_total numeric; v_costo numeric; v_margen numeric; v_occ timestamptz;
  v_credito uuid; v_cli record; v_res jsonb; v_ab jsonb;
BEGIN
  IF NOT public.puede_cobrar() THEN RAISE EXCEPTION 'Este usuario no tiene permiso para cobrar' USING ERRCODE = '42501'; END IF;
  IF p_tipo_cobro NOT IN ('contado', 'credito') THEN RAISE EXCEPTION 'tipo_cobro debe ser contado o credito' USING ERRCODE = '22023'; END IF;
  v_hash := md5(jsonb_build_array(p_orden_id, p_tipo_cobro, p_metodo_pago, p_abono, p_abono_metodo, p_vencimiento, p_occurred_at, p_credito_id)::text);
  v_prev := public.sync_op_iniciar(p_op, 'finalizar_orden', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;

  SELECT * INTO o FROM public.ordenes WHERE id = p_orden_id FOR UPDATE;
  IF NOT FOUND OR o.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'La orden no existe' USING ERRCODE = '23503'; END IF;
  IF o.finalizada THEN RAISE EXCEPTION 'Esta orden ya estaba finalizada: no se vuelve a cobrar' USING ERRCODE = '22000'; END IF;
  IF o.anulada THEN RAISE EXCEPTION 'La orden está anulada' USING ERRCODE = '22000'; END IF;
  IF o.estado <> 'entregado' THEN RAISE EXCEPTION 'La orden debe estar entregada para finalizarla' USING ERRCODE = '22000'; END IF;
  IF o.presupuesto_estado = 'rechazado' THEN RAISE EXCEPTION 'El presupuesto de esta orden está rechazado: no se cobra' USING ERRCODE = '22000'; END IF;
  v_occ := LEAST(COALESCE(p_occurred_at, clock_timestamp()), clock_timestamp());

  -- 3.15: entregar y cobrar implica que los repuestos se usaron. Un presupuesto que nunca se aprobó se aprueba aquí (vía «entrega») y sus
  -- repuestos salen exactamente una vez; si falta existencia, no se cobra nada (la excepción deshace todo).
  IF o.presupuesto_estado <> 'aprobado' THEN
    UPDATE public.ordenes SET presupuesto_estado = 'aprobado', aprobado_en = clock_timestamp(), aprobado_por = auth.uid(), aprobacion_via = 'entrega' WHERE id = p_orden_id;
  END IF;
  PERFORM public.sync_reconciliar_orden(p_orden_id, p_op, NULL, 'Orden entregada y cobrada');

  SELECT COALESCE(sum(cantidad * precio), 0), COALESCE(sum(CASE WHEN inventario_id IS NOT NULL THEN costo_unitario * cantidad ELSE 0 END), 0)
    INTO v_total, v_costo FROM public.orden_items WHERE orden_id = p_orden_id;
  v_total := round(v_total, 2);
  v_margen := CASE WHEN v_total > 0 THEN round(((v_total - v_costo) / v_total) * 100, 2) END;

  IF v_total > 0 AND p_tipo_cobro = 'credito' THEN
    SELECT c.nombre, c.telefono INTO v_cli FROM public.clientes c WHERE c.id = o.cliente_id;
    IF LEAST(COALESCE(p_abono, 0), v_total) > 0 AND COALESCE(p_abono, 0) > v_total + 0.01 THEN
      RAISE EXCEPTION 'La entrada supera el total' USING ERRCODE = '23514';
    END IF;
    v_credito := COALESCE(p_credito_id, gen_random_uuid());
    INSERT INTO public.creditos (id, cliente_id, cliente_nombre, cliente_telefono, total, abonado, saldo, estado, origen, orden_id, nota,
        vencimiento, mecanico, mecanico_id, occurred_at, op_id)
    VALUES (v_credito, o.cliente_id, COALESCE(v_cli.nombre, 'Cliente'), v_cli.telefono, v_total, 0, v_total, 'pendiente', 'orden', p_orden_id,
        'Orden de taller #' || substr(p_orden_id::text, 1, 8), p_vencimiento, (SELECT p.nombre FROM public.perfiles p WHERE p.id = auth.uid()), auth.uid(), v_occ, p_op);
    INSERT INTO public.credito_items (credito_id, inventario_id, nombre, cantidad, precio, costo_unitario, tipo)
    SELECT v_credito, NULL, nombre, cantidad, precio, costo_unitario, tipo FROM public.orden_items WHERE orden_id = p_orden_id;
    IF COALESCE(p_abono, 0) > 0 THEN
      v_ab := public.sync_abonar(v_credito, LEAST(p_abono, v_total), COALESCE(p_abono_metodo, 'efectivo'), v_occ, NULL, p_op::text || ':ini');
    END IF;
  ELSIF v_total > 0 THEN
    PERFORM public.sync_caja('ingreso', 'Servicio taller', v_total, COALESCE(p_metodo_pago, 'efectivo'),
                             'Orden de taller #' || substr(p_orden_id::text, 1, 8), v_occ, p_op, NULL, NULL, p_orden_id);
  END IF;

  UPDATE public.ordenes SET finalizada = true, finalizado_en = v_occ, entregado_en = COALESCE(entregado_en, v_occ),
         margen = v_margen, tipo_cobro = p_tipo_cobro, metodo_pago = COALESCE(p_metodo_pago, 'efectivo'), abono_inicial = p_abono,
         abono_metodo = COALESCE(p_abono_metodo, 'efectivo'), credito_id = v_credito, last_op_id = p_op
   WHERE id = p_orden_id;
  PERFORM public.sync_auditar('finalizar', 'ordenes', p_orden_id::text, 'Total ' || v_total || ' · ' || p_tipo_cobro, p_op, p_device);
  v_res := jsonb_build_object('orden_id', p_orden_id, 'total', v_total, 'margen', v_margen, 'credito_id', v_credito, 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'finalizar_orden', v_hash, p_device, v_res);
END
$function$;

CREATE OR REPLACE FUNCTION public.trabajos_rapidos_resumen(p_desde date, p_hasta date)
 RETURNS TABLE (mecanico_id uuid, mecanico text, trabajos integer, total numeric, por_confirmar integer, por_confirmar_total numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  z CONSTANT text := 'America/Tegucigalpa';
  v_hoy date := (clock_timestamp() AT TIME ZONE 'America/Tegucigalpa')::date;
  v_desde date; v_hasta date; i_r timestamptz; f_r timestamptz;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.ve_todo_el_taller() THEN
    RAISE EXCEPTION 'Solo el administrador o el cajero ven el resumen de trabajos' USING ERRCODE = '42501';
  END IF;
  v_desde := COALESCE(p_desde, v_hoy);
  v_hasta := COALESCE(p_hasta, v_hoy);
  IF v_hasta < v_desde THEN RAISE EXCEPTION 'El rango está al revés' USING ERRCODE = '22023'; END IF;
  IF v_hasta - v_desde > 3660 THEN RAISE EXCEPTION 'Rango demasiado largo (máximo 10 años)' USING ERRCODE = '22023'; END IF;
  i_r := v_desde::timestamp AT TIME ZONE z;
  f_r := (v_hasta + 1)::timestamp AT TIME ZONE z;
  RETURN QUERY
  WITH hechos AS (
    -- lo devuelto de cada renglón (registrar_devolucion: reversos tipo 'devolucion', detalle.items, como finanzas_resumen) se descuenta
    -- del renglón; un renglón devuelto entero no cuenta como trabajo
    SELECT v.mecanico_id AS mid, NULL::text AS nombre_guardado, CASE WHEN vi.cantidad - d.qty > 0 THEN 1 ELSE 0 END AS n,
           round(GREATEST(vi.cantidad - d.qty, 0) * vi.precio, 2) AS monto, 0 AS np, 0::numeric AS mp
      FROM public.ventas v
      JOIN public.venta_items vi ON vi.venta_id = v.id AND vi.inventario_id IS NULL AND vi.tipo IS DISTINCT FROM 'repuesto_manual'   -- 3.17.1: un producto fuera de inventario no es un trabajo
      JOIN public.perfiles pm ON pm.id = v.mecanico_id AND pm.rol = 'mecanico'
      CROSS JOIN LATERAL (
        SELECT COALESCE(sum(z.cantidad), 0) AS qty
          FROM public.reversos r2, jsonb_to_recordset(r2.detalle->'items') AS z(venta_item_id uuid, cantidad numeric)
         WHERE r2.entidad = 'ventas' AND r2.registro_id = v.id AND r2.tipo = 'devolucion' AND z.venta_item_id = vi.id) d
     WHERE NOT v.anulada AND COALESCE(v.occurred_at, v.creado_en) >= i_r AND COALESCE(v.occurred_at, v.creado_en) < f_r
    UNION ALL
    SELECT tr.mecanico_id, tr.mecanico_nombre, 0, 0::numeric, 1, tr.precio
      FROM public.trabajos_rapidos tr
     WHERE tr.estado = 'por_confirmar' AND tr.occurred_at >= i_r AND tr.occurred_at < f_r
  )
  SELECT h.mid, COALESCE(max(p.nombre), max(h.nombre_guardado), '—'),
         sum(h.n)::integer, COALESCE(sum(h.monto), 0)::numeric, sum(h.np)::integer, COALESCE(sum(h.mp), 0)::numeric
    FROM hechos h LEFT JOIN public.perfiles p ON p.id = h.mid
   GROUP BY h.mid, CASE WHEN h.mid IS NULL THEN h.nombre_guardado END
   ORDER BY 4 DESC, 2;
END
$function$;

-- ═══ PROVEEDORES Y COMPRAS ═══
CREATE TABLE IF NOT EXISTS public.proveedores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  creado_por uuid REFERENCES public.perfiles(id) ON DELETE SET NULL,
  creado_en timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS proveedores_nombre_uidx ON public.proveedores (lower(nombre));
CREATE TABLE IF NOT EXISTS public.inventario_compras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inventario_id uuid NOT NULL REFERENCES public.inventario(id),
  proveedor_id uuid REFERENCES public.proveedores(id),
  proveedor_nombre text,
  cantidad numeric NOT NULL CHECK (cantidad > 0),
  costo numeric CHECK (costo IS NULL OR costo >= 0),
  costo_anterior numeric,
  nota text,
  occurred_at timestamptz NOT NULL,
  op_id uuid NOT NULL UNIQUE,
  usuario_id uuid REFERENCES public.perfiles(id) ON DELETE SET NULL,
  creado_en timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS inventario_compras_producto_idx ON public.inventario_compras (inventario_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS inventario_compras_proveedor_idx ON public.inventario_compras (proveedor_id);
ALTER TABLE public.proveedores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventario_compras ENABLE ROW LEVEL SECURITY;
-- se escriben SOLO desde registrar_entrada_stock; el mecánico no ve costos ni proveedores
REVOKE ALL ON public.proveedores, public.inventario_compras FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.proveedores, public.inventario_compras TO authenticated;
GRANT ALL ON public.proveedores, public.inventario_compras TO service_role;
DROP POLICY IF EXISTS proveedores_lee ON public.proveedores;
CREATE POLICY proveedores_lee ON public.proveedores AS PERMISSIVE FOR SELECT TO authenticated USING ((SELECT public.ve_todo_el_taller()));
DROP POLICY IF EXISTS inventario_compras_lee ON public.inventario_compras;
CREATE POLICY inventario_compras_lee ON public.inventario_compras AS PERMISSIVE FOR SELECT TO authenticated USING ((SELECT public.ve_todo_el_taller()));

DROP FUNCTION IF EXISTS public.registrar_entrada_stock(uuid,uuid,numeric,numeric,text,timestamptz,text);
CREATE OR REPLACE FUNCTION public.registrar_entrada_stock(p_op uuid, p_inventario_id uuid, p_cantidad numeric, p_costo numeric DEFAULT NULL,
    p_nota text DEFAULT NULL, p_occurred_at timestamptz DEFAULT NULL, p_device text DEFAULT NULL, p_proveedor text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prev jsonb; v_hash text; v_occ timestamptz; v_motivo text; v_costo_ant numeric; v_saldo numeric; v_det text; v_res jsonb;
  v_prov text := NULLIF(regexp_replace(btrim(COALESCE(p_proveedor, '')), '\s+', ' ', 'g'), ''); v_prov_id uuid;
BEGIN
  IF NOT public.puede_cobrar() THEN RAISE EXCEPTION 'Este usuario no tiene permiso para registrar entradas de mercancía' USING ERRCODE = '42501'; END IF;
  IF p_cantidad IS NULL OR p_cantidad <= 0 THEN RAISE EXCEPTION 'La cantidad debe ser mayor a cero' USING ERRCODE = '22023'; END IF;
  IF p_costo IS NOT NULL AND p_costo < 0 THEN RAISE EXCEPTION 'El costo no puede ser negativo' USING ERRCODE = '22023'; END IF;
  IF length(v_prov) > 80 THEN RAISE EXCEPTION 'El nombre del proveedor es demasiado largo' USING ERRCODE = '22023'; END IF;
  -- sin proveedor, la misma huella que en 17a: un reintento encolado por la 3.17.0 se sigue reconociendo
  v_hash := CASE WHEN v_prov IS NULL THEN md5(jsonb_build_array(p_inventario_id, p_cantidad, p_costo, p_nota)::text)
                 ELSE md5(jsonb_build_array(p_inventario_id, p_cantidad, p_costo, p_nota, v_prov)::text) END;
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
  IF v_prov IS NOT NULL THEN
    INSERT INTO public.proveedores (nombre, creado_por) VALUES (v_prov, auth.uid()) ON CONFLICT (lower(nombre)) DO NOTHING;
    SELECT p.id, p.nombre INTO v_prov_id, v_prov FROM public.proveedores p WHERE lower(p.nombre) = lower(v_prov);
  END IF;
  IF p_costo IS NOT NULL OR v_prov_id IS NOT NULL THEN
    INSERT INTO public.inventario_compras (inventario_id, proveedor_id, proveedor_nombre, cantidad, costo, costo_anterior, nota, occurred_at, op_id, usuario_id)
    VALUES (p_inventario_id, v_prov_id, v_prov, p_cantidad, p_costo, v_costo_ant, NULLIF(btrim(p_nota), ''), v_occ, p_op, auth.uid());
  END IF;
  v_det := v_motivo || ' · +' || trim_scale(p_cantidad)::text
        || CASE WHEN p_costo IS NOT NULL THEN ' · costo ' || COALESCE(trim_scale(v_costo_ant)::text, '—') || ' → ' || trim_scale(p_costo)::text ELSE '' END
        || COALESCE(' · de ' || v_prov, '');
  PERFORM public.sync_auditar('entrada-stock', 'inventario', p_inventario_id::text, v_det, p_op, p_device);
  v_res := jsonb_build_object('inventario_id', p_inventario_id, 'cantidad', p_cantidad, 'saldo', v_saldo,
                              'costo_anterior', v_costo_ant, 'costo', COALESCE(p_costo, v_costo_ant), 'proveedor', v_prov, 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'registrar_entrada_stock', v_hash, p_device, v_res);
END
$function$;
REVOKE EXECUTE ON FUNCTION public.registrar_entrada_stock(uuid,uuid,numeric,numeric,text,timestamptz,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_entrada_stock(uuid,uuid,numeric,numeric,text,timestamptz,text,text) TO authenticated, service_role;

-- 3.17.1: permisos explícitos de las funciones reemplazadas aquí (iguales a los que ya tenían: nadie anónimo, solo con sesión)
REVOKE EXECUTE ON FUNCTION public.registrar_venta_v2(uuid,uuid,text,text,numeric,jsonb,timestamptz,boolean,text,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_venta_v2(uuid,uuid,text,text,numeric,jsonb,timestamptz,boolean,text,uuid,uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.registrar_credito(uuid,uuid,text,text,jsonb,date,text,numeric,text,timestamptz,boolean,text,uuid,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_credito(uuid,uuid,text,text,jsonb,date,text,numeric,text,timestamptz,boolean,text,uuid,text,uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.finalizar_orden(uuid,uuid,text,text,numeric,text,date,timestamptz,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalizar_orden(uuid,uuid,text,text,numeric,text,date,timestamptz,text,uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.trabajos_rapidos_resumen(date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trabajos_rapidos_resumen(date,date) TO authenticated, service_role;

INSERT INTO public.sync_fases (fase) VALUES ('17c') ON CONFLICT (fase) DO NOTHING;
DO $post$
BEGIN
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'registrar_entrada_stock') <> 1 THEN
    RAISE EXCEPTION 'SYNC-17C STOP: registrar_entrada_stock quedó duplicada';
  END IF;
  IF has_function_privilege('anon', 'public.registrar_entrada_stock(uuid,uuid,numeric,numeric,text,timestamptz,text,text)', 'EXECUTE')
     OR has_function_privilege('anon', (SELECT oid FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'registrar_venta_v2'), 'EXECUTE')
     OR has_function_privilege('anon', (SELECT oid FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'registrar_credito'), 'EXECUTE')
     OR has_function_privilege('anon', (SELECT oid FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'finalizar_orden'), 'EXECUTE') THEN
    RAISE EXCEPTION 'SYNC-17C STOP: anon ejecuta una RPC de dinero o inventario';
  END IF;
  IF has_table_privilege('anon', 'public.proveedores', 'SELECT') OR has_table_privilege('anon', 'public.inventario_compras', 'SELECT')
     OR has_table_privilege('authenticated', 'public.inventario_compras', 'INSERT') OR has_table_privilege('authenticated', 'public.proveedores', 'INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'SYNC-17C STOP: proveedores o compras con permisos de más';
  END IF;
  RAISE NOTICE 'SYNC-17C: tipo de renglón, proveedores y compras listos.';
END
$post$;
COMMIT;
