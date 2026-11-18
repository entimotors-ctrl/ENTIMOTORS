-- ENTIMOTORS OS 3.17.0 · PARTE B · NO EJECUTADO EN PRODUCCIÓN
-- NO EJECUTAR EN PRODUCCIÓN SIN AUTORIZACIÓN EXPLÍCITA. Requiere la cadena SYNC 1..10 + SEC-1C + 15a..15g. Idempotente.
-- Secciones: ENTRADA DE MERCANCÍA, REABRIR ORDEN COBRADA y TRABAJOS RÁPIDOS.
-- REGLA: Tras aplicar 17a no se vuelve a ejecutar ninguna migración 15x (ni 15b, 15d, 15e): deshace protecciones de 17a
--   (15d/15e redefinen sync_accion_destructiva sin 'reabrir_orden' → el admin reabriría sin PIN; 15e devuelve el índice
--   caja_un_ingreso_por_orden; 15b devuelve anular_orden sin FOR UPDATE). Si hiciera falta, se vuelve a ejecutar ESTE archivo después.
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

-- ═══ TRABAJOS RÁPIDOS ═══
-- El mecánico anota en Mi Trabajo un trabajo cobrado al momento (sin orden): queda «por confirmar» y NO mueve dinero. El dueño o el cajero
-- (puede_cobrar()) lo confirma — y SOLO entonces nace el dinero: una venta normal por registrar_venta_v2 (renglón sin inventario, a nombre
-- del mecánico) con su ingreso de caja, reversable como cualquier venta — o lo rechaza con motivo (no se crea nada).
-- La fila guarda mecanico_nombre: si la cuenta del mecánico se elimina (eliminar_usuario, 15d) el trabajo sigue visible y confirmable.
-- Sin Realtime en 3.17.0 (ruling): baja con la descarga periódica. Lleva el sello de sincronización de SYNC-1 (updated_at, rev, …) porque
-- la descarga incremental pagina por (updated_at, id) y compara rev.
CREATE TABLE IF NOT EXISTS public.trabajos_rapidos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mecanico_id uuid REFERENCES public.perfiles (id) ON DELETE SET NULL,
  mecanico_nombre text NOT NULL,
  descripcion text NOT NULL CHECK (length(btrim(descripcion)) BETWEEN 3 AND 200),
  precio numeric(12,2) NOT NULL CHECK (precio > 0),
  metodo_pago text NOT NULL CHECK (metodo_pago IN ('efectivo','transferencia')),
  placa text CHECK (placa IS NULL OR length(placa) <= 15),
  estado text NOT NULL DEFAULT 'por_confirmar' CHECK (estado IN ('por_confirmar','confirmado','rechazado')),
  venta_id uuid REFERENCES public.ventas (id),
  decidido_por uuid REFERENCES public.perfiles (id) ON DELETE SET NULL,
  decidido_en timestamptz,
  rechazo_motivo text,
  occurred_at timestamptz NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT clock_timestamp(),
  dispositivo text,
  op_id uuid UNIQUE,
  -- sello de sincronización (mismo contrato que SYNC-1 / mensajes de 15c: lo escribe el servidor)
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  rev integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.perfiles (id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.perfiles (id) ON DELETE SET NULL,
  last_op_id uuid,
  -- coherencia del estado: confirmado ⇔ tiene venta; rechazado ⇔ tiene motivo; decidido ⇔ quién y cuándo
  CONSTRAINT trabajos_rapidos_estado_coherente CHECK (
    (estado = 'por_confirmar' AND venta_id IS NULL AND decidido_en IS NULL AND rechazo_motivo IS NULL)
    OR (estado = 'confirmado' AND venta_id IS NOT NULL AND decidido_en IS NOT NULL AND rechazo_motivo IS NULL)
    OR (estado = 'rechazado' AND venta_id IS NULL AND decidido_en IS NOT NULL AND rechazo_motivo IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_trabajos_rapidos_sync ON public.trabajos_rapidos (updated_at, id);
CREATE INDEX IF NOT EXISTS idx_trabajos_rapidos_mecanico ON public.trabajos_rapidos (mecanico_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_trabajos_rapidos_por_confirmar ON public.trabajos_rapidos (occurred_at) WHERE estado = 'por_confirmar';
CREATE UNIQUE INDEX IF NOT EXISTS trabajos_rapidos_una_venta ON public.trabajos_rapidos (venta_id) WHERE venta_id IS NOT NULL;

ALTER TABLE public.trabajos_rapidos ENABLE ROW LEVEL SECURITY;
-- solo lectura para todos: se escribe únicamente por las RPC (SECURITY DEFINER). Tampoco service_role escribe directo (como el dinero).
REVOKE ALL ON public.trabajos_rapidos FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.trabajos_rapidos TO authenticated, service_role;
DROP POLICY IF EXISTS trabajos_rapidos_lee ON public.trabajos_rapidos;
-- el mecánico ACTIVO ve los suyos (como mensajes: un JWT vigente de una cuenta desactivada no lee nada); admin y cajero ven todos
CREATE POLICY trabajos_rapidos_lee ON public.trabajos_rapidos AS PERMISSIVE FOR SELECT TO authenticated
  USING ((mecanico_id = (SELECT auth.uid()) AND (SELECT public.es_mecanico_activo())) OR (SELECT public.ve_todo_el_taller()));

-- guardia de SYNC-2: sin borrado físico; por UPDATE solo cambia la decisión, el sello y lo que la FK pone en NULL. Lo que dijo el
-- mecánico (descripción, precio, método, placa, cuándo) no se reescribe nunca.
DROP TRIGGER IF EXISTS sync_guardia_fila ON public.trabajos_rapidos;
CREATE TRIGGER sync_guardia_fila BEFORE UPDATE OR DELETE ON public.trabajos_rapidos FOR EACH ROW
  EXECUTE FUNCTION public.sync_guardia('campos', 'estado,venta_id,decidido_por,decidido_en,rechazo_motivo,mecanico_id,created_by,updated_at,rev,updated_by,last_op_id');
DROP TRIGGER IF EXISTS sync_guardia_truncate ON public.trabajos_rapidos;
CREATE TRIGGER sync_guardia_truncate BEFORE TRUNCATE ON public.trabajos_rapidos FOR EACH STATEMENT EXECUTE FUNCTION public.sync_guardia('sin_borrado');
DROP TRIGGER IF EXISTS zz_sync_sello ON public.trabajos_rapidos;
CREATE TRIGGER zz_sync_sello BEFORE INSERT OR UPDATE ON public.trabajos_rapidos FOR EACH ROW EXECUTE FUNCTION public.sync_sellar();

CREATE OR REPLACE FUNCTION public.registrar_trabajo_rapido(p_op uuid, p_id uuid, p_descripcion text, p_precio numeric, p_metodo text,
    p_placa text DEFAULT NULL, p_occurred_at timestamptz DEFAULT NULL, p_device text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prev jsonb; v_hash text; v_desc text; v_precio numeric; v_placa text; v_occ timestamptz; v_nombre text; v_res jsonb;
BEGIN
  IF NOT public.es_mecanico_activo() THEN RAISE EXCEPTION 'Solo un mecánico activo registra trabajos rápidos' USING ERRCODE = '42501'; END IF;
  IF p_id IS NULL THEN RAISE EXCEPTION 'Falta el identificador del trabajo' USING ERRCODE = '22023'; END IF;
  v_desc := btrim(p_descripcion);
  IF COALESCE(length(v_desc), 0) NOT BETWEEN 3 AND 200 THEN RAISE EXCEPTION 'La descripción debe tener de 3 a 200 letras' USING ERRCODE = '22023'; END IF;
  v_precio := round(p_precio, 2);
  IF v_precio IS NULL OR v_precio <= 0 OR v_precio >= 10000000000 THEN RAISE EXCEPTION 'El precio debe ser mayor a cero' USING ERRCODE = '22023'; END IF;
  IF p_metodo IS NULL OR p_metodo NOT IN ('efectivo', 'transferencia') THEN
    RAISE EXCEPTION 'El método de pago debe ser efectivo o transferencia' USING ERRCODE = '22023';
  END IF;
  v_placa := NULLIF(upper(btrim(p_placa)), '');
  IF length(v_placa) > 15 THEN RAISE EXCEPTION 'La placa admite hasta 15 caracteres' USING ERRCODE = '22023'; END IF;
  v_hash := md5(jsonb_build_array(p_id, p_descripcion, p_precio, p_metodo, p_placa, p_occurred_at)::text);
  v_prev := public.sync_op_iniciar(p_op, 'registrar_trabajo_rapido', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;
  IF EXISTS (SELECT 1 FROM public.trabajos_rapidos WHERE id = p_id) THEN
    RAISE EXCEPTION 'Ese trabajo ya está registrado' USING ERRCODE = '23505';
  END IF;
  v_occ := LEAST(COALESCE(p_occurred_at, clock_timestamp()), clock_timestamp());
  SELECT p.nombre INTO v_nombre FROM public.perfiles p WHERE p.id = auth.uid();
  INSERT INTO public.trabajos_rapidos (id, mecanico_id, mecanico_nombre, descripcion, precio, metodo_pago, placa, occurred_at, dispositivo, op_id, last_op_id)
  VALUES (p_id, auth.uid(), COALESCE(v_nombre, '—'), v_desc, v_precio, p_metodo, v_placa, v_occ, p_device, p_op, p_op);
  PERFORM public.sync_auditar('trabajo-rapido', 'trabajos_rapidos', p_id::text,
    v_desc || ' · L ' || trim_scale(v_precio)::text || ' · ' || p_metodo || COALESCE(' · ' || v_placa, ''), p_op, p_device);
  v_res := jsonb_build_object('trabajo_id', p_id, 'estado', 'por_confirmar', 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'registrar_trabajo_rapido', v_hash, p_device, v_res);
END
$function$;
REVOKE EXECUTE ON FUNCTION public.registrar_trabajo_rapido(uuid,uuid,text,numeric,text,text,timestamptz,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_trabajo_rapido(uuid,uuid,text,numeric,text,text,timestamptz,text) TO authenticated, service_role;

-- Confirmar = cobrar: crea la venta (y su ingreso de caja) UNA sola vez por trabajo.
--  · reintento del MISMO p_op: sync_op_iniciar devuelve el resultado guardado («repetida»); registrar_venta_v2 no se vuelve a llamar.
--  · OTRO p_op sobre el mismo trabajo (otro teléfono, doble clic): el FOR UPDATE de la fila serializa; el segundo ve «confirmado» → 22000.
--  · la venta usa un op DERIVADO (md5(p_op || ':venta')): si algo falla después, todo se deshace junto (una sola transacción).
--  · ruling 3.17.0 («Al tocar "Recibí el dinero" entra a la caja»): la venta y su ingreso llevan la fecha de la CONFIRMACIÓN
--    (p_occurred_at NULL → clock_timestamp() en registrar_venta_v2), no la del trabajo: el dinero entra cuando el dueño lo recibe y el
--    mecánico no puede fechar dinero en un día de caja ya cerrado. trabajos_rapidos.occurred_at sigue siendo la fecha del trabajo.
CREATE OR REPLACE FUNCTION public.confirmar_trabajo_rapido(p_op uuid, p_id uuid, p_device text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prev jsonb; v_hash text; t record; v_venta jsonb; v_venta_id uuid; v_res jsonb;
BEGIN
  IF NOT public.puede_cobrar() THEN RAISE EXCEPTION 'Este usuario no tiene permiso para confirmar trabajos rápidos' USING ERRCODE = '42501'; END IF;
  v_hash := md5(jsonb_build_array(p_id)::text);
  v_prev := public.sync_op_iniciar(p_op, 'confirmar_trabajo_rapido', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;
  SELECT * INTO t FROM public.trabajos_rapidos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El trabajo no existe' USING ERRCODE = '23503'; END IF;
  IF t.estado = 'confirmado' THEN RAISE EXCEPTION 'Este trabajo ya se confirmó' USING ERRCODE = '22000'; END IF;
  IF t.estado = 'rechazado' THEN RAISE EXCEPTION 'Este trabajo se rechazó: no se puede confirmar' USING ERRCODE = '22000'; END IF;
  -- sin mecánico (solo posible a mano: un perfil con trabajos no se borra) la venta quedaría a nombre de quien confirma: no se confirma
  IF t.mecanico_id IS NULL THEN
    RAISE EXCEPTION 'Este trabajo ya no tiene mecánico en el sistema: recházalo y cóbralo desde el punto de venta' USING ERRCODE = '22000';
  END IF;
  v_venta := public.registrar_venta_v2(md5(p_op::text || ':venta')::uuid, NULL, 'Trabajo rápido' || COALESCE(' · ' || t.placa, ''), t.metodo_pago, NULL,
    jsonb_build_array(jsonb_build_object('item_id', gen_random_uuid(), 'inventario_id', NULL, 'nombre', t.descripcion, 'cantidad', 1, 'precio', t.precio)),
    NULL, false, p_device, gen_random_uuid(), t.mecanico_id);
  v_venta_id := (v_venta->>'venta_id')::uuid;
  -- defensa: el op derivado no puede venir «repetido» (sería otra venta ya existente, no la de este trabajo)
  IF COALESCE((v_venta->>'repetida')::boolean, false) OR v_venta_id IS NULL THEN
    RAISE EXCEPTION 'No se pudo crear la venta del trabajo (operación repetida)' USING ERRCODE = '22000';
  END IF;
  UPDATE public.trabajos_rapidos SET estado = 'confirmado', venta_id = v_venta_id, decidido_por = auth.uid(), decidido_en = clock_timestamp(), last_op_id = p_op
   WHERE id = p_id;
  PERFORM public.sync_auditar('trabajo-rapido-confirmar', 'trabajos_rapidos', p_id::text,
    t.descripcion || ' · L ' || trim_scale(t.precio)::text || ' · ' || t.metodo_pago || ' · de ' || t.mecanico_nombre || ' · venta ' || v_venta_id, p_op, p_device);
  v_res := jsonb_build_object('trabajo_id', p_id, 'venta_id', v_venta_id, 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'confirmar_trabajo_rapido', v_hash, p_device, v_res);
END
$function$;
REVOKE EXECUTE ON FUNCTION public.confirmar_trabajo_rapido(uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirmar_trabajo_rapido(uuid,uuid,text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rechazar_trabajo_rapido(p_op uuid, p_id uuid, p_motivo text, p_device text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prev jsonb; v_hash text; t record; v_res jsonb;
BEGIN
  IF NOT public.puede_cobrar() THEN RAISE EXCEPTION 'Este usuario no tiene permiso para rechazar trabajos rápidos' USING ERRCODE = '42501'; END IF;
  IF COALESCE(length(btrim(p_motivo)), 0) < 3 THEN RAISE EXCEPTION 'El motivo es obligatorio' USING ERRCODE = '22023'; END IF;
  v_hash := md5(jsonb_build_array(p_id, p_motivo)::text);
  v_prev := public.sync_op_iniciar(p_op, 'rechazar_trabajo_rapido', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;
  SELECT * INTO t FROM public.trabajos_rapidos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El trabajo no existe' USING ERRCODE = '23503'; END IF;
  IF t.estado = 'confirmado' THEN RAISE EXCEPTION 'Este trabajo ya se confirmó' USING ERRCODE = '22000'; END IF;
  IF t.estado = 'rechazado' THEN RAISE EXCEPTION 'Este trabajo ya se rechazó' USING ERRCODE = '22000'; END IF;
  UPDATE public.trabajos_rapidos SET estado = 'rechazado', rechazo_motivo = btrim(p_motivo), decidido_por = auth.uid(), decidido_en = clock_timestamp(), last_op_id = p_op
   WHERE id = p_id;
  PERFORM public.sync_auditar('trabajo-rapido-rechazar', 'trabajos_rapidos', p_id::text,
    t.descripcion || ' · L ' || trim_scale(t.precio)::text || ' · de ' || t.mecanico_nombre || ' · motivo: ' || btrim(p_motivo), p_op, p_device);
  v_res := jsonb_build_object('trabajo_id', p_id, 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'rechazar_trabajo_rapido', v_hash, p_device, v_res);
END
$function$;
REVOKE EXECUTE ON FUNCTION public.rechazar_trabajo_rapido(uuid,uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rechazar_trabajo_rapido(uuid,uuid,text,text) TO authenticated, service_role;

-- Resumen por mecánico de un rango de días del negocio (America/Tegucigalpa, mismo criterio que finanzas_resumen: los límites de cada día
-- se convierten a instantes y se compara COALESCE(occurred_at, creado_en)).
--  · trabajos / total: renglones SIN inventario (mano de obra, servicio, trabajo rápido) de ventas NO anuladas, menos lo devuelto de cada
--    renglón (una devolución deja la venta viva; el renglón devuelto entero no es trabajo), cuyo mecanico_id es una
--    cuenta de rol mecánico (también eliminada). Cuenta igual el trabajo rápido confirmado y el «Cobrar servicio» del TPV con mecánico;
--    una venta que el cajero hace sin elegir mecánico queda a su nombre (registrar_venta_v2) y no es de ningún mecánico.
--  · por_confirmar / por_confirmar_total: trabajos rápidos aún por confirmar, ocurridos en el rango.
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
      JOIN public.venta_items vi ON vi.venta_id = v.id AND vi.inventario_id IS NULL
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
REVOKE EXECUTE ON FUNCTION public.trabajos_rapidos_resumen(date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trabajos_rapidos_resumen(date,date) TO authenticated, service_role;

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
  IF has_function_privilege('anon', 'public.registrar_trabajo_rapido(uuid,uuid,text,numeric,text,text,timestamptz,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.confirmar_trabajo_rapido(uuid,uuid,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.rechazar_trabajo_rapido(uuid,uuid,text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.trabajos_rapidos_resumen(date,date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'SYNC-17A STOP: anon ejecuta una RPC de trabajos rápidos';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.trabajos_rapidos'::regclass) THEN RAISE EXCEPTION 'SYNC-17A STOP: trabajos_rapidos sin RLS'; END IF;
  IF has_table_privilege('anon', 'public.trabajos_rapidos', 'SELECT') OR has_table_privilege('authenticated', 'public.trabajos_rapidos', 'INSERT')
     OR has_table_privilege('authenticated', 'public.trabajos_rapidos', 'UPDATE') OR has_table_privilege('authenticated', 'public.trabajos_rapidos', 'DELETE')
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'trabajos_rapidos' AND cmd <> 'SELECT') THEN
    RAISE EXCEPTION 'SYNC-17A STOP: trabajos_rapidos admite escritura directa o lectura anónima';
  END IF;
  RAISE NOTICE 'SYNC-17A: entrada de mercancía, reabrir orden cobrada y trabajos rápidos listos.';
END
$post$;
COMMIT;
