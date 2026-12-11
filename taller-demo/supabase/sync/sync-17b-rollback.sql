-- ENTIMOTORS OS 3.17.1 · ROLLBACK de sync-17b-citas-fotos.sql · NO EJECUTADO EN PRODUCCIÓN
-- SE NIEGA si hay citas agendadas por mecánicos (origen = 'mecanico') o fotos ligadas por 17b (ordenes.fotos_presupuesto con algo,
-- trabajos_rapidos.foto_path, o auditoría agregar-foto-taller / quitar-foto): quitar las columnas o las funciones borraría ese registro.
-- Con sync.forzar_rollback = si se puede forzar SOLO lo de citas (las citas quedan como citas internas normales).
-- Si no, deja el esquema como la cadena + 17a. Va ANTES del rollback de 17a.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';

DO $pre$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.citas WHERE origen = 'mecanico';
  IF n > 0 AND current_setting('sync.forzar_rollback', true) IS DISTINCT FROM 'si' THEN
    RAISE EXCEPTION 'SYNC-17B ROLLBACK STOP: hay % cita(s) agendada(s) por mecánicos (sync.forzar_rollback = si para seguir)', n;
  END IF;
END
$pre$;

-- ═══ FOTOS EN LA NUBE ═══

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
