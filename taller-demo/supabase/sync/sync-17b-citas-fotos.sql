-- ENTIMOTORS OS 3.17.1 · CITAS DEL MECÁNICO Y FOTOS EN LA NUBE · NO EJECUTADO EN PRODUCCIÓN
-- NO EJECUTAR EN PRODUCCIÓN SIN AUTORIZACIÓN EXPLÍCITA. Requiere la cadena SYNC 1..10 + SEC-1C + 15a..15g + 17a. Idempotente.
-- Secciones: CITAS DEL MECÁNICO y FOTOS EN LA NUBE.
-- REGLA: tras aplicar 17b no se vuelve a ejecutar 15c (redefine sync_rt_citas sin avisar a todos los mecánicos). Si hiciera falta,
--   se vuelve a ejecutar ESTE archivo después.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sync_fases WHERE fase = '17a') THEN RAISE EXCEPTION 'SYNC-17B STOP: falta sync-17a'; END IF;
END
$pre$;

-- ═══ CITAS DEL MECÁNICO ═══
-- El mecánico sigue SIN acceso directo a la tabla citas (SYNC-2): lee la agenda y escribe solo por estas RPC (SECURITY DEFINER).
-- El candado de 4C (citas_mecanico_avance → mecanico_solo_avance_tecnico: «Un mecánico no modifica citas») se conserva para todo
-- UPDATE directo; solo estas RPC lo saltan, marcando la transacción con entimotors.cita_rpc = 'si' (set_config local). La función de
-- 4C no se toca (su md5 es el de producción); solo se añade una condición WHEN al trigger. Un mecánico no puede fijar ese ajuste por
-- PostgREST, y aunque pudiera, RLS no le da UPDATE sobre citas.
DROP TRIGGER IF EXISTS citas_mecanico_avance ON public.citas;
CREATE TRIGGER citas_mecanico_avance BEFORE UPDATE ON public.citas FOR EACH ROW
  WHEN (current_setting('entimotors.cita_rpc', true) IS DISTINCT FROM 'si')
  EXECUTE FUNCTION public.mecanico_solo_avance_tecnico();

CREATE OR REPLACE FUNCTION public.citas_hoy_negocio() RETURNS date LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$ SELECT (clock_timestamp() AT TIME ZONE 'America/Tegucigalpa')::date $function$;

-- Agenda del taller para Mi Trabajo: citas abiertas de hoy a 30 días. El teléfono, solo en las suyas y en las «sin asignar».
CREATE OR REPLACE FUNCTION public.citas_agenda_mecanico()
 RETURNS TABLE (id uuid, fecha date, hora text, motivo text, estado text, mecanico text, mecanico_id uuid, confirmada boolean,
   cliente_nombre text, cliente_telefono text, agendada_por text, es_mia boolean, updated_at timestamptz, rev integer, deleted_at timestamptz)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_yo uuid := auth.uid(); v_hoy date := public.citas_hoy_negocio();
BEGIN
  IF NOT public.es_mecanico_activo() THEN RAISE EXCEPTION 'La agenda del taller es para la cuenta de un mecánico activo' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT c.id, c.fecha, c.hora, c.motivo, c.estado, c.mecanico, c.mecanico_id, c.confirmada,
         COALESCE(cl.nombre, NULLIF(c.nombre_tmp, '')),
         CASE WHEN c.mecanico_id IS NULL OR c.mecanico_id = v_yo THEN COALESCE(cl.telefono, NULLIF(c.telefono_tmp, '')) END,
         CASE WHEN autor.rol = 'mecanico' THEN autor.nombre END,
         COALESCE(c.mecanico_id = v_yo OR (c.mecanico_id IS NULL AND c.created_by = v_yo), false),
         c.updated_at, c.rev, c.deleted_at
    FROM public.citas c
    LEFT JOIN public.clientes cl ON cl.id = c.cliente_id
    LEFT JOIN public.perfiles autor ON autor.id = c.created_by
   WHERE c.deleted_at IS NULL AND c.orden_id IS NULL
     AND COALESCE(c.estado, '') NOT IN ('atendida', 'ausente', 'cancelada')
     AND c.fecha BETWEEN v_hoy AND v_hoy + 30
   ORDER BY c.fecha, c.hora;
END
$function$;

-- choque: el mecánico ya tiene otra cita abierta a esa fecha y hora (solo si la cita está asignada)
CREATE OR REPLACE FUNCTION public.cita_choca(p_mecanico uuid, p_fecha date, p_hora text, p_excluir uuid)
 RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT p_mecanico IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.citas c
     WHERE c.mecanico_id = p_mecanico AND c.fecha = p_fecha AND c.hora = p_hora AND c.id IS DISTINCT FROM p_excluir
       AND c.deleted_at IS NULL AND c.orden_id IS NULL AND COALESCE(c.estado, '') NOT IN ('atendida', 'ausente', 'cancelada'))
$function$;

CREATE OR REPLACE FUNCTION public.cita_validar(p_fecha date, p_hora text)
 RETURNS void LANGUAGE plpgsql STABLE SET search_path TO 'public'
AS $function$
BEGIN
  IF p_fecha IS NULL THEN RAISE EXCEPTION 'Falta la fecha' USING ERRCODE = '22023'; END IF;
  IF p_fecha < public.citas_hoy_negocio() THEN RAISE EXCEPTION 'La fecha ya pasó' USING ERRCODE = '22023'; END IF;
  IF p_fecha > public.citas_hoy_negocio() + 365 THEN RAISE EXCEPTION 'La fecha está a más de un año' USING ERRCODE = '22023'; END IF;
  IF p_hora IS NULL OR p_hora !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'La hora debe ser HH:MM (por ejemplo 09:30)' USING ERRCODE = '22023'; END IF;
END
$function$;

CREATE OR REPLACE FUNCTION public.agendar_cita_mecanico(p_op uuid, p_id uuid, p_fecha date, p_hora text, p_motivo text, p_nombre text,
    p_telefono text, p_para_mi boolean, p_device text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prev jsonb; v_hash text; v_motivo text; v_nombre text; v_tel text; v_yo uuid := auth.uid(); v_mi_nombre text; v_mec uuid; v_res jsonb;
BEGIN
  IF NOT public.es_mecanico_activo() THEN RAISE EXCEPTION 'Solo un mecánico activo agenda desde Mi Trabajo' USING ERRCODE = '42501'; END IF;
  IF p_id IS NULL THEN RAISE EXCEPTION 'Falta el identificador de la cita' USING ERRCODE = '22023'; END IF;
  PERFORM public.cita_validar(p_fecha, p_hora);
  v_motivo := btrim(p_motivo);
  IF COALESCE(length(v_motivo), 0) NOT BETWEEN 3 AND 200 THEN RAISE EXCEPTION 'Escribe el motivo (de 3 a 200 letras)' USING ERRCODE = '22023'; END IF;
  v_nombre := btrim(p_nombre);
  IF COALESCE(length(v_nombre), 0) NOT BETWEEN 2 AND 80 THEN RAISE EXCEPTION 'Escribe el nombre del cliente' USING ERRCODE = '22023'; END IF;
  v_tel := NULLIF(btrim(p_telefono), '');
  IF length(v_tel) > 20 THEN RAISE EXCEPTION 'El teléfono admite hasta 20 caracteres' USING ERRCODE = '22023'; END IF;
  v_hash := md5(jsonb_build_array(p_id, p_fecha, p_hora, p_motivo, p_nombre, p_telefono, p_para_mi)::text);
  v_prev := public.sync_op_iniciar(p_op, 'agendar_cita_mecanico', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;
  IF EXISTS (SELECT 1 FROM public.citas WHERE id = p_id) THEN RAISE EXCEPTION 'Esa cita ya existe' USING ERRCODE = '23505'; END IF;
  v_mec := CASE WHEN COALESCE(p_para_mi, false) THEN v_yo END;
  IF v_mec IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('cita:' || v_mec::text || ':' || p_fecha::text || ':' || p_hora));
    IF public.cita_choca(v_mec, p_fecha, p_hora, NULL) THEN RAISE EXCEPTION 'Ese horario ya está ocupado' USING ERRCODE = '23505'; END IF;
    SELECT p.nombre INTO v_mi_nombre FROM public.perfiles p WHERE p.id = v_yo;
  END IF;
  INSERT INTO public.citas (id, nombre_tmp, telefono_tmp, fecha, hora, motivo, origen, mecanico, mecanico_id, recordatorio_enviado,
                            reprogramaciones, dispositivo, last_op_id)
  VALUES (p_id, v_nombre, v_tel, p_fecha, p_hora, v_motivo, 'mecanico', v_mi_nombre, v_mec, false, '[]'::jsonb, p_device, p_op);
  PERFORM public.sync_auditar('agendar-cita', 'citas', p_id::text,
    to_char(p_fecha, 'YYYY-MM-DD') || ' ' || p_hora || ' · ' || v_motivo || CASE WHEN v_mec IS NULL THEN ' · sin asignar' ELSE '' END, p_op, p_device);
  v_res := jsonb_build_object('cita_id', p_id, 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'agendar_cita_mecanico', v_hash, p_device, v_res);
END
$function$;

-- la cita que el mecánico puede mover o cancelar: asignada a él, o «sin asignar» que él mismo agendó; abierta
CREATE OR REPLACE FUNCTION public.cita_del_mecanico_bloquear(p_id uuid)
 RETURNS public.citas LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE c public.citas; v_yo uuid := auth.uid();
BEGIN
  SELECT * INTO c FROM public.citas WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR c.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'La cita no existe' USING ERRCODE = '23503'; END IF;
  IF NOT COALESCE(c.mecanico_id = v_yo OR (c.mecanico_id IS NULL AND c.created_by = v_yo), false) THEN
    RAISE EXCEPTION 'Esa cita ya no es tuya' USING ERRCODE = '42501';
  END IF;
  IF c.orden_id IS NOT NULL OR COALESCE(c.estado, '') IN ('atendida', 'ausente', 'cancelada') THEN
    RAISE EXCEPTION 'Esa cita ya se cerró' USING ERRCODE = '22000';
  END IF;
  RETURN c;
END
$function$;

CREATE OR REPLACE FUNCTION public.mover_cita_mecanico(p_op uuid, p_id uuid, p_fecha date, p_hora text, p_device text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prev jsonb; v_hash text; c public.citas; v_nombre text; v_res jsonb;
BEGIN
  IF NOT public.es_mecanico_activo() THEN RAISE EXCEPTION 'Solo un mecánico activo mueve citas desde Mi Trabajo' USING ERRCODE = '42501'; END IF;
  PERFORM public.cita_validar(p_fecha, p_hora);
  v_hash := md5(jsonb_build_array(p_id, p_fecha, p_hora)::text);
  v_prev := public.sync_op_iniciar(p_op, 'mover_cita_mecanico', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;
  c := public.cita_del_mecanico_bloquear(p_id);
  IF c.mecanico_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('cita:' || c.mecanico_id::text || ':' || p_fecha::text || ':' || p_hora));
    IF public.cita_choca(c.mecanico_id, p_fecha, p_hora, p_id) THEN RAISE EXCEPTION 'Ese horario ya está ocupado' USING ERRCODE = '23505'; END IF;
  END IF;
  SELECT p.nombre INTO v_nombre FROM public.perfiles p WHERE p.id = auth.uid();
  PERFORM set_config('entimotors.cita_rpc', 'si', true);
  UPDATE public.citas
     SET fecha = p_fecha, hora = p_hora, last_op_id = p_op,
         reprogramaciones = COALESCE(reprogramaciones, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
           'de', jsonb_build_object('fecha', c.fecha, 'hora', c.hora, 'mecanico', c.mecanico),
           'a', jsonb_build_object('fecha', p_fecha, 'hora', p_hora, 'mecanico', c.mecanico),
           'motivo', 'Movida por ' || COALESCE(v_nombre, 'el mecánico'), 'fechaISO', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'por', v_nombre))
   WHERE id = p_id;
  PERFORM set_config('entimotors.cita_rpc', '', true);
  PERFORM public.sync_auditar('mover-cita', 'citas', p_id::text,
    to_char(c.fecha, 'YYYY-MM-DD') || ' ' || c.hora || ' → ' || to_char(p_fecha, 'YYYY-MM-DD') || ' ' || p_hora, p_op, p_device);
  v_res := jsonb_build_object('cita_id', p_id, 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'mover_cita_mecanico', v_hash, p_device, v_res);
END
$function$;

CREATE OR REPLACE FUNCTION public.cancelar_cita_mecanico(p_op uuid, p_id uuid, p_motivo text, p_device text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_prev jsonb; v_hash text; c public.citas; v_motivo text; v_res jsonb;
BEGIN
  IF NOT public.es_mecanico_activo() THEN RAISE EXCEPTION 'Solo un mecánico activo cancela citas desde Mi Trabajo' USING ERRCODE = '42501'; END IF;
  v_motivo := btrim(p_motivo);
  IF COALESCE(length(v_motivo), 0) NOT BETWEEN 3 AND 200 THEN RAISE EXCEPTION 'Escribe el motivo de la cancelación' USING ERRCODE = '22023'; END IF;
  v_hash := md5(jsonb_build_array(p_id, p_motivo)::text);
  v_prev := public.sync_op_iniciar(p_op, 'cancelar_cita_mecanico', v_hash);
  IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('repetida', true); END IF;
  c := public.cita_del_mecanico_bloquear(p_id);
  PERFORM set_config('entimotors.cita_rpc', 'si', true);
  UPDATE public.citas SET estado = 'cancelada', cerrada_en = clock_timestamp(), last_op_id = p_op WHERE id = p_id;
  PERFORM set_config('entimotors.cita_rpc', '', true);
  PERFORM public.sync_auditar('cancelar-cita', 'citas', p_id::text,
    to_char(c.fecha, 'YYYY-MM-DD') || ' ' || c.hora || ' · ' || v_motivo, p_op, p_device);
  v_res := jsonb_build_object('cita_id', p_id, 'repetida', false);
  RETURN public.sync_op_guardar(p_op, 'cancelar_cita_mecanico', v_hash, p_device, v_res);
END
$function$;

-- Citas → TODOS los mecánicos activos (todos ven la agenda del taller) y el asignado/anterior aunque ya no esté activo.
CREATE OR REPLACE FUNCTION public.sync_rt_citas()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_aviso jsonb; v_m uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.fecha, NEW.hora, NEW.motivo, NEW.estado, NEW.mecanico, NEW.mecanico_id, NEW.cliente_id, NEW.nombre_tmp,
        NEW.telefono_tmp, NEW.orden_id, NEW.confirmada, NEW.deleted_at)
     IS NOT DISTINCT FROM (OLD.fecha, OLD.hora, OLD.motivo, OLD.estado, OLD.mecanico, OLD.mecanico_id, OLD.cliente_id, OLD.nombre_tmp,
        OLD.telefono_tmp, OLD.orden_id, OLD.confirmada, OLD.deleted_at) THEN
    RETURN NULL;
  END IF;
  v_aviso := jsonb_build_object('e', 'citas', 'id', NEW.id, 'rev', NEW.rev);
  FOR v_m IN
    SELECT p.id FROM public.perfiles p WHERE p.rol = 'mecanico' AND p.activo
    UNION SELECT NEW.mecanico_id WHERE NEW.mecanico_id IS NOT NULL
    UNION SELECT OLD.mecanico_id WHERE TG_OP = 'UPDATE' AND OLD.mecanico_id IS NOT NULL
  LOOP
    PERFORM public.sync_rt_aviso('mt:' || v_m::text, v_aviso);
  END LOOP;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'ENTIMOTORS aviso realtime (citas) omitido: %', SQLERRM;
  RETURN NULL;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.citas_hoy_negocio() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.citas_hoy_negocio() TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.cita_choca(uuid,date,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cita_choca(uuid,date,text,uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.cita_validar(date,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cita_validar(date,text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.cita_del_mecanico_bloquear(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cita_del_mecanico_bloquear(uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.citas_agenda_mecanico() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.citas_agenda_mecanico() TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.agendar_cita_mecanico(uuid,uuid,date,text,text,text,text,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agendar_cita_mecanico(uuid,uuid,date,text,text,text,text,boolean,text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.mover_cita_mecanico(uuid,uuid,date,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mover_cita_mecanico(uuid,uuid,date,text,text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.cancelar_cita_mecanico(uuid,uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_cita_mecanico(uuid,uuid,text,text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.sync_rt_citas() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_rt_citas() TO service_role;

-- ═══ FOTOS EN LA NUBE ═══

INSERT INTO public.sync_fases (fase) VALUES ('17b') ON CONFLICT (fase) DO NOTHING;

DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.citas_agenda_mecanico()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.agendar_cita_mecanico(uuid,uuid,date,text,text,text,text,boolean,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mover_cita_mecanico(uuid,uuid,date,text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.cancelar_cita_mecanico(uuid,uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'SYNC-17B STOP: anon ejecuta una RPC de citas del mecánico';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'citas_mecanico_avance' AND tgrelid = 'public.citas'::regclass
                   AND tgfoid = 'public.mecanico_solo_avance_tecnico()'::regprocedure AND tgqual IS NOT NULL) THEN
    RAISE EXCEPTION 'SYNC-17B STOP: el candado citas_mecanico_avance no quedó en su sitio';
  END IF;
  RAISE NOTICE 'SYNC-17B: citas del mecánico listas.';
END
$post$;
COMMIT;
