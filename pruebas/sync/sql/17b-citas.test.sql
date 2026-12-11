-- 3.17.1 · citas del mecánico (sync-17b). Con 00-prelude.sql + 15c-realtime-stub.sql + 15d-auth-stub.sql + cadena hasta 17b.
-- Cuentas: 1 admin · 2 cajero · 3 mecánico M1 · 4 mecánico M2 · 6 mecánico inactivo. Ids de datos: pg_temp.id(41xx..44xx).
-- falla_como: cambia de usuario y espera el error en UNA sentencia (pg_temp.como vale solo dentro de la transacción)
CREATE OR REPLACE FUNCTION pg_temp.falla_como(n int, nombre text, sentencia text, patron text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_temp.como(n); PERFORM pg_temp.falla(nombre, sentencia, patron); PERFORM pg_temp.fin(); END $$;
CREATE FUNCTION pg_temp.hoy() RETURNS date LANGUAGE sql AS $$ SELECT (clock_timestamp() AT TIME ZONE 'America/Tegucigalpa')::date $$;

-- datos: una cita de M2 (creada por el admin), una sin asignar del admin, y citas que NO deben salir en la agenda
DO $$
BEGIN
  INSERT INTO public.citas (id, nombre_tmp, telefono_tmp, fecha, hora, motivo, origen, mecanico, mecanico_id) VALUES
    (pg_temp.id(4101), 'Cliente de M2', '9999-0001', pg_temp.hoy() + 1, '09:00', 'Frenos', 'interna', 'Usuario 4', pg_temp.uid(4)),
    (pg_temp.id(4102), 'Cliente libre', '9999-0002', pg_temp.hoy() + 2, '10:00', 'Aceite', 'interna', NULL, NULL),
    (pg_temp.id(4103), 'Ayer', '9999-0003', pg_temp.hoy() - 1, '10:00', 'Pasada', 'interna', NULL, NULL),
    (pg_temp.id(4104), 'Lejana', '9999-0004', pg_temp.hoy() + 31, '10:00', 'Lejos', 'interna', NULL, NULL),
    (pg_temp.id(4105), 'Atendida', '9999-0005', pg_temp.hoy() + 1, '11:00', 'Ya', 'interna', NULL, NULL),
    (pg_temp.id(4106), 'Cancelada', '9999-0006', pg_temp.hoy() + 1, '12:00', 'No', 'interna', NULL, NULL),
    (pg_temp.id(4107), 'Cita de M1 del admin', '9999-0007', pg_temp.hoy() + 3, '10:00', 'Revisión', 'interna', 'Usuario 3', pg_temp.uid(3));
  UPDATE public.citas SET estado = 'atendida' WHERE id = pg_temp.id(4105);
  UPDATE public.citas SET estado = 'cancelada' WHERE id = pg_temp.id(4106);
  DELETE FROM realtime.messages;
END $$;

SELECT pg_temp.t('esquema: anon no ejecuta ninguna de las 4 funciones de citas del mecánico',
  NOT has_function_privilege('anon', 'public.citas_agenda_mecanico()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.agendar_cita_mecanico(uuid,uuid,date,text,text,text,text,boolean,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.mover_cita_mecanico(uuid,uuid,date,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.cancelar_cita_mecanico(uuid,uuid,text,text)', 'EXECUTE'));

-- ── agenda ───────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE r record; n int;
BEGIN
  PERFORM pg_temp.como(3);
  SELECT * INTO r FROM public.citas_agenda_mecanico() a WHERE a.id = pg_temp.id(4101);
  PERFORM pg_temp.t('A1 M1 ve la cita de M2 sin teléfono y no es suya',
    r.id IS NOT NULL AND r.cliente_telefono IS NULL AND r.es_mia = false AND r.mecanico_id = pg_temp.uid(4) AND r.cliente_nombre = 'Cliente de M2');
  SELECT * INTO r FROM public.citas_agenda_mecanico() a WHERE a.id = pg_temp.id(4102);
  PERFORM pg_temp.t('A2 la cita sin asignar trae teléfono y no es suya (no la creó él)', r.cliente_telefono = '9999-0002' AND r.es_mia = false);
  SELECT * INTO r FROM public.citas_agenda_mecanico() a WHERE a.id = pg_temp.id(4107);
  PERFORM pg_temp.t('A3 su propia cita trae teléfono y es suya; agendada_por NULL (la creó el admin)',
    r.cliente_telefono = '9999-0007' AND r.es_mia AND r.agendada_por IS NULL);
  SELECT count(*) INTO n FROM public.citas_agenda_mecanico() a WHERE a.id IN (pg_temp.id(4103), pg_temp.id(4104), pg_temp.id(4105), pg_temp.id(4106));
  PERFORM pg_temp.t('A4 no salen: de ayer, de dentro de 31 días, atendida ni cancelada', n = 0);
  PERFORM pg_temp.fin();
END $$;
SELECT pg_temp.falla_como(1, 'A5 el admin no usa la agenda del mecánico', 'SELECT count(*) FROM public.citas_agenda_mecanico()', 'mecánico');
SELECT pg_temp.falla_como(2, 'A6 el cajero tampoco', 'SELECT count(*) FROM public.citas_agenda_mecanico()', 'mecánico');
SELECT pg_temp.falla_como(6, 'A7 un mecánico inactivo tampoco', 'SELECT count(*) FROM public.citas_agenda_mecanico()', 'mecánico');

-- ── agendar ──────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE r jsonb; r2 jsonb; c record; a record;
BEGIN
  PERFORM pg_temp.como(3);
  r := public.agendar_cita_mecanico(pg_temp.id(4201), pg_temp.id(4301), pg_temp.hoy() + 4, '08:30', ' Cambio de llantas ', ' Ana ', ' 9911-2233 ', true, 'tel-m1');
  r2 := public.agendar_cita_mecanico(pg_temp.id(4201), pg_temp.id(4301), pg_temp.hoy() + 4, '08:30', ' Cambio de llantas ', ' Ana ', ' 9911-2233 ', true, 'tel-m1');
  SELECT * INTO a FROM public.citas_agenda_mecanico() x WHERE x.id = pg_temp.id(4301);
  PERFORM pg_temp.fin();
  SELECT * INTO c FROM public.citas WHERE id = pg_temp.id(4301);
  PERFORM pg_temp.t('B1 M1 agenda para sí: asignada a M1, origen mecanico, autor M1, datos limpios',
    c.mecanico_id = pg_temp.uid(3) AND c.mecanico = 'Usuario 3' AND c.origen = 'mecanico' AND c.created_by = pg_temp.uid(3)
    AND c.motivo = 'Cambio de llantas' AND c.nombre_tmp = 'Ana' AND c.telefono_tmp = '9911-2233' AND c.hora = '08:30' AND c.last_op_id = pg_temp.id(4201)
    AND (r->>'cita_id')::uuid = pg_temp.id(4301) AND (r->>'repetida')::boolean = false);
  PERFORM pg_temp.t('B2 mismo op otra vez → repetida, una sola cita', (r2->>'repetida')::boolean AND (SELECT count(*) FROM public.citas WHERE id = pg_temp.id(4301)) = 1);
  PERFORM pg_temp.t('B3 en la agenda: suya y «agendada por Usuario 3»', a.es_mia AND a.agendada_por = 'Usuario 3');
  PERFORM pg_temp.t('B4 auditoría «agendar-cita»', EXISTS (SELECT 1 FROM public.auditoria WHERE accion = 'agendar-cita' AND entidad_id = pg_temp.id(4301)::text));
  PERFORM pg_temp.t('B5 aviso en vivo a M1 y a M2 (todos ven la agenda)',
    EXISTS (SELECT 1 FROM realtime.messages WHERE topic = 'mt:' || pg_temp.uid(3) AND payload->>'id' = pg_temp.id(4301)::text)
    AND EXISTS (SELECT 1 FROM realtime.messages WHERE topic = 'mt:' || pg_temp.uid(4) AND payload->>'id' = pg_temp.id(4301)::text));
END $$;
SELECT pg_temp.falla_como(3, 'B6 mismo op con otra hora → OP_ID_REUTILIZADO',
  format('SELECT public.agendar_cita_mecanico(%L, %L, %L::date, ''09:30'', ''Cambio de llantas'', ''Ana'', ''9911-2233'', true)', pg_temp.id(4201), pg_temp.id(4301), pg_temp.hoy() + 4), 'OP_ID_REUTILIZADO');

DO $$
DECLARE c record;
BEGIN
  PERFORM pg_temp.como(3);
  PERFORM public.agendar_cita_mecanico(pg_temp.id(4202), pg_temp.id(4302), pg_temp.hoy() + 5, '15:00', 'Revisión general', 'Luis', NULL, false);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(4);
  PERFORM public.agendar_cita_mecanico(pg_temp.id(4203), pg_temp.id(4303), pg_temp.hoy() + 5, '15:00', 'Revisión general', 'Marta', NULL, false);
  PERFORM pg_temp.fin();
  SELECT * INTO c FROM public.citas WHERE id = pg_temp.id(4302);
  PERFORM pg_temp.t('B7 «sin asignar»: sin mecánico; dos sin asignar a la misma hora no chocan',
    c.mecanico_id IS NULL AND c.mecanico IS NULL AND c.created_by = pg_temp.uid(3) AND EXISTS (SELECT 1 FROM public.citas WHERE id = pg_temp.id(4303)));
  PERFORM pg_temp.como(3);
  PERFORM pg_temp.t('B8 la sin asignar que agendó M1 es suya en la agenda', (SELECT es_mia FROM public.citas_agenda_mecanico() x WHERE x.id = pg_temp.id(4302)));
  PERFORM pg_temp.t('B9 la sin asignar que agendó M2 no es de M1', NOT (SELECT es_mia FROM public.citas_agenda_mecanico() x WHERE x.id = pg_temp.id(4303)));
  PERFORM pg_temp.fin();
END $$;

SELECT pg_temp.falla_como(3, 'B10 Review Focus: M1 para sí a una hora que ya tiene (la que le dio el admin) → horario ocupado',
  format('SELECT public.agendar_cita_mecanico(%L, %L, %L::date, ''10:00'', ''Otra'', ''Pedro'', NULL, true)', pg_temp.id(4204), pg_temp.id(4304), pg_temp.hoy() + 3), 'Ese horario ya está ocupado');
SELECT pg_temp.falla_como(3, 'B11 fecha pasada', format('SELECT public.agendar_cita_mecanico(%L, %L, %L::date, ''10:00'', ''Otra'', ''Pedro'', NULL, true)', pg_temp.id(4205), pg_temp.id(4305), pg_temp.hoy() - 1), 'La fecha ya pasó');
SELECT pg_temp.falla_como(3, 'B12 hora mal escrita', format('SELECT public.agendar_cita_mecanico(%L, %L, %L::date, ''25:00'', ''Otra'', ''Pedro'', NULL, true)', pg_temp.id(4206), pg_temp.id(4306), pg_temp.hoy() + 1), 'hora');
SELECT pg_temp.falla_como(3, 'B13 motivo corto', format('SELECT public.agendar_cita_mecanico(%L, %L, %L::date, ''10:30'', ''ab'', ''Pedro'', NULL, true)', pg_temp.id(4207), pg_temp.id(4307), pg_temp.hoy() + 1), 'motivo');
SELECT pg_temp.falla_como(3, 'B14 sin nombre del cliente', format('SELECT public.agendar_cita_mecanico(%L, %L, %L::date, ''10:30'', ''Revisión'', ''  '', NULL, true)', pg_temp.id(4208), pg_temp.id(4308), pg_temp.hoy() + 1), 'nombre del cliente');
SELECT pg_temp.falla_como(1, 'B15 el admin no usa agendar del mecánico', format('SELECT public.agendar_cita_mecanico(%L, %L, %L::date, ''10:30'', ''Revisión'', ''Pedro'', NULL, true)', pg_temp.id(4209), pg_temp.id(4309), pg_temp.hoy() + 1), 'mecánico');
SELECT pg_temp.falla_como(2, 'B16 el cajero tampoco', format('SELECT public.agendar_cita_mecanico(%L, %L, %L::date, ''10:30'', ''Revisión'', ''Pedro'', NULL, true)', pg_temp.id(4210), pg_temp.id(4310), pg_temp.hoy() + 1), 'mecánico');

-- ── mover ────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE c record; r jsonb;
BEGIN
  PERFORM pg_temp.como(3);
  r := public.mover_cita_mecanico(pg_temp.id(4401), pg_temp.id(4301), pg_temp.hoy() + 6, '11:00', 'tel-m1');
  PERFORM pg_temp.fin();
  SELECT * INTO c FROM public.citas WHERE id = pg_temp.id(4301);
  PERFORM pg_temp.t('C1 M1 mueve la suya: fecha y hora nuevas y una reprogramación con de/a',
    c.fecha = pg_temp.hoy() + 6 AND c.hora = '11:00' AND jsonb_array_length(c.reprogramaciones) = 1
    AND c.reprogramaciones->0->'de'->>'hora' = '08:30' AND c.reprogramaciones->0->'a'->>'hora' = '11:00' AND (r->>'repetida')::boolean = false);
  PERFORM pg_temp.t('C2 auditoría «mover-cita»', EXISTS (SELECT 1 FROM public.auditoria WHERE accion = 'mover-cita' AND entidad_id = pg_temp.id(4301)::text));
  PERFORM pg_temp.como(3);
  PERFORM public.mover_cita_mecanico(pg_temp.id(4402), pg_temp.id(4302), pg_temp.hoy() + 7, '16:00');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('C3 M1 mueve la sin asignar que agendó', (SELECT hora FROM public.citas WHERE id = pg_temp.id(4302)) = '16:00');
END $$;
SELECT pg_temp.falla_como(3, 'C4 M1 no mueve una de M2', format('SELECT public.mover_cita_mecanico(%L, %L, %L::date, ''13:00'')', pg_temp.id(4403), pg_temp.id(4101), pg_temp.hoy() + 1), 'Esa cita ya no es tuya');
SELECT pg_temp.falla_como(3, 'C5 M1 no mueve una sin asignar que no agendó', format('SELECT public.mover_cita_mecanico(%L, %L, %L::date, ''13:00'')', pg_temp.id(4404), pg_temp.id(4102), pg_temp.hoy() + 1), 'Esa cita ya no es tuya');
SELECT pg_temp.falla_como(3, 'C6 mover a una hora ocupada por otra suya', format('SELECT public.mover_cita_mecanico(%L, %L, %L::date, ''10:00'')', pg_temp.id(4405), pg_temp.id(4301), pg_temp.hoy() + 3), 'Ese horario ya está ocupado');
-- Review Focus: el admin reasigna a M2 la cita de M1 y después llega el «mover» de M1 (estaba sin señal)
UPDATE public.citas SET mecanico_id = pg_temp.uid(4), mecanico = 'Usuario 4' WHERE id = pg_temp.id(4107);
SELECT pg_temp.falla_como(3, 'C7 Review Focus: la cita reasignada a M2 ya no la mueve M1', format('SELECT public.mover_cita_mecanico(%L, %L, %L::date, ''13:00'')', pg_temp.id(4406), pg_temp.id(4107), pg_temp.hoy() + 1), 'Esa cita ya no es tuya');

-- ── cancelar ─────────────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.falla_como(3, 'D1 cancelar sin motivo', format('SELECT public.cancelar_cita_mecanico(%L, %L, ''  '')', pg_temp.id(4501), pg_temp.id(4301)), 'motivo');
SELECT pg_temp.falla_como(3, 'D2 cancelar una de M2', format('SELECT public.cancelar_cita_mecanico(%L, %L, ''No puede'')', pg_temp.id(4502), pg_temp.id(4101)), 'Esa cita ya no es tuya');
DO $$
DECLARE c record; n int;
BEGIN
  PERFORM pg_temp.como(3);
  PERFORM public.cancelar_cita_mecanico(pg_temp.id(4503), pg_temp.id(4301), 'El cliente no puede', 'tel-m1');
  SELECT count(*) INTO n FROM public.citas_agenda_mecanico() x WHERE x.id = pg_temp.id(4301);
  PERFORM pg_temp.fin();
  SELECT * INTO c FROM public.citas WHERE id = pg_temp.id(4301);
  PERFORM pg_temp.t('D3 cancelada, con hora de cierre, sale de la agenda y queda en la auditoría con el motivo',
    c.estado = 'cancelada' AND c.cerrada_en IS NOT NULL AND n = 0
    AND EXISTS (SELECT 1 FROM public.auditoria WHERE accion = 'cancelar-cita' AND entidad_id = pg_temp.id(4301)::text AND detalle LIKE '%El cliente no puede%'));
END $$;
SELECT pg_temp.falla_como(3, 'D4 mover una cita ya cancelada', format('SELECT public.mover_cita_mecanico(%L, %L, %L::date, ''13:00'')', pg_temp.id(4504), pg_temp.id(4301), pg_temp.hoy() + 1), 'ya se cerró');

-- el candado de 4C sigue: un mecánico NO actualiza citas directamente (ni con la tabla a la vista)
DO $$
BEGIN
  PERFORM pg_temp.como(3);
  BEGIN UPDATE public.citas SET hora = '07:00' WHERE id = pg_temp.id(4302); EXCEPTION WHEN OTHERS THEN NULL; END;
  PERFORM pg_temp.fin();
END $$;
SELECT pg_temp.t('E1 un UPDATE directo del mecánico no cambia la cita (sigue a las 16:00)', (SELECT hora FROM public.citas WHERE id = pg_temp.id(4302)) = '16:00');
