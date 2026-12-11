-- ENTIMOTORS OS 3.17.1 · ROLLBACK de sync-17b-citas-fotos.sql · NO EJECUTADO EN PRODUCCIÓN
-- SE NIEGA si hay citas agendadas por mecánicos (origen = 'mecanico') o fotos ligadas por 17b (ordenes.fotos_presupuesto con algo,
-- trabajos_rapidos.foto_path, o auditoría agregar-foto-taller / quitar-foto): quitar las columnas o las funciones borraría ese registro.
-- Con sync.forzar_rollback = si se puede forzar SOLO lo de citas (lo de fotos se niega siempre) (las citas quedan como citas internas normales).
-- Si no, deja el esquema como la cadena + 17a. Va ANTES del rollback de 17a.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';

DO $pre$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.ordenes WHERE fotos_presupuesto IS DISTINCT FROM '[]'::jsonb;
  IF n > 0 THEN RAISE EXCEPTION 'SYNC-17B ROLLBACK STOP: hay % orden(es) con fotos de presupuesto en la nube; quitar la columna las perdería', n; END IF;
  SELECT count(*) INTO n FROM public.trabajos_rapidos WHERE foto_path IS NOT NULL;
  IF n > 0 THEN RAISE EXCEPTION 'SYNC-17B ROLLBACK STOP: hay % trabajo(s) rápido(s) con foto', n; END IF;
  SELECT count(*) INTO n FROM public.auditoria WHERE accion IN ('agregar-foto-taller', 'quitar-foto');
  IF n > 0 THEN RAISE EXCEPTION 'SYNC-17B ROLLBACK STOP: el Taller ya ligó o quitó % foto(s) en la nube (agregar_foto_orden de SYNC-9 no las reconoce como suyas)', n; END IF;
  SELECT count(*) INTO n FROM public.citas WHERE origen = 'mecanico';
  IF n > 0 AND current_setting('sync.forzar_rollback', true) IS DISTINCT FROM 'si' THEN
    RAISE EXCEPTION 'SYNC-17B ROLLBACK STOP: hay % cita(s) agendada(s) por mecánicos (sync.forzar_rollback = si para seguir)', n;
  END IF;
END
$pre$;

-- ═══ FOTOS EN LA NUBE ═══
-- políticas de Storage tal como las deja SYNC-2
DROP POLICY IF EXISTS taller_lee_media ON storage.objects;
CREATE POLICY taller_lee_media ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (bucket_id = 'entimotors-taller'
     AND (public.ve_todo_el_taller()
          OR (array_length(storage.foldername(name), 1) = 2
              AND (storage.foldername(name))[1] = 'ordenes'
              AND public.mecanico_asignado_a_orden((storage.foldername(name))[2]))));
DROP POLICY IF EXISTS taller_sube_media ON storage.objects;
CREATE POLICY taller_sube_media ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'entimotors-taller'
     AND array_length(storage.foldername(name), 1) = 2
     AND ((public.ve_todo_el_taller() AND (storage.foldername(name))[1] IN ('motos', 'ordenes', 'inventario'))
          OR ((storage.foldername(name))[1] = 'ordenes'
              AND public.mecanico_asignado_a_orden((storage.foldername(name))[2]))));
DROP FUNCTION IF EXISTS public.agregar_foto_trabajo_rapido(uuid,uuid,text,text);
DROP FUNCTION IF EXISTS public.mecanico_dueno_trabajo_rapido(text,boolean);
DROP FUNCTION IF EXISTS public.quitar_foto_taller(uuid,uuid,text,text,text);
DROP FUNCTION IF EXISTS public.agregar_foto_taller(uuid,uuid,text,text,text);
DROP FUNCTION IF EXISTS public.foto_en_almacenamiento(text);
DROP TRIGGER IF EXISTS sync_guardia_fila ON public.trabajos_rapidos;
CREATE TRIGGER sync_guardia_fila BEFORE UPDATE OR DELETE ON public.trabajos_rapidos FOR EACH ROW
  EXECUTE FUNCTION public.sync_guardia('campos', 'estado,venta_id,decidido_por,decidido_en,rechazo_motivo,mecanico_id,created_by,updated_at,rev,updated_by,last_op_id');
ALTER TABLE public.trabajos_rapidos DROP CONSTRAINT IF EXISTS trabajos_rapidos_foto_path_check;
ALTER TABLE public.trabajos_rapidos DROP COLUMN IF EXISTS foto_path;
ALTER TABLE public.ordenes DROP COLUMN IF EXISTS fotos_presupuesto;

-- ═══ CITAS DEL MECÁNICO ═══
DROP FUNCTION IF EXISTS public.cancelar_cita_mecanico(uuid,uuid,text,text);
DROP FUNCTION IF EXISTS public.mover_cita_mecanico(uuid,uuid,date,text,text);
DROP FUNCTION IF EXISTS public.agendar_cita_mecanico(uuid,uuid,date,text,text,text,text,boolean,text);
DROP FUNCTION IF EXISTS public.citas_agenda_mecanico();
DROP FUNCTION IF EXISTS public.cita_del_mecanico_bloquear(uuid);
DROP FUNCTION IF EXISTS public.cita_validar(date,text);
DROP FUNCTION IF EXISTS public.cita_choca(uuid,date,text,uuid);
DROP FUNCTION IF EXISTS public.citas_hoy_negocio();

DROP TRIGGER IF EXISTS citas_mecanico_avance ON public.citas;
CREATE TRIGGER citas_mecanico_avance BEFORE UPDATE ON public.citas FOR EACH ROW EXECUTE FUNCTION public.mecanico_solo_avance_tecnico();

-- sync_rt_citas tal como la deja sync-15c (copia literal)
CREATE OR REPLACE FUNCTION public.sync_rt_citas()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_aviso jsonb;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.fecha, NEW.hora, NEW.motivo, NEW.estado, NEW.mecanico, NEW.mecanico_id, NEW.cliente_id, NEW.nombre_tmp,
        NEW.telefono_tmp, NEW.orden_id, NEW.confirmada, NEW.deleted_at)
     IS NOT DISTINCT FROM (OLD.fecha, OLD.hora, OLD.motivo, OLD.estado, OLD.mecanico, OLD.mecanico_id, OLD.cliente_id, OLD.nombre_tmp,
        OLD.telefono_tmp, OLD.orden_id, OLD.confirmada, OLD.deleted_at) THEN
    RETURN NULL;
  END IF;
  v_aviso := jsonb_build_object('e', 'citas', 'id', NEW.id, 'rev', NEW.rev);
  IF NEW.mecanico_id IS NOT NULL THEN PERFORM public.sync_rt_aviso('mt:' || NEW.mecanico_id::text, v_aviso); END IF;
  IF TG_OP = 'UPDATE' AND OLD.mecanico_id IS NOT NULL AND OLD.mecanico_id IS DISTINCT FROM NEW.mecanico_id THEN
    PERFORM public.sync_rt_aviso('mt:' || OLD.mecanico_id::text, v_aviso);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'ENTIMOTORS aviso realtime (citas) omitido: %', SQLERRM;
  RETURN NULL;
END
$function$;
REVOKE EXECUTE ON FUNCTION public.sync_rt_citas() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_rt_citas() TO service_role;

DELETE FROM public.sync_fases WHERE fase = '17b';
COMMIT;
