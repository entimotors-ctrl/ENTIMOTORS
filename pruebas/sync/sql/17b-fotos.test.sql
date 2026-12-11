-- 3.17.1 · fotos en la nube (sync-17b): fotos del Taller (avance y presupuesto) y foto del trabajo rápido.
-- Con 00-prelude.sql + stubs + cadena hasta 17b. Cuentas: 1 admin · 2 cajero · 3 mecánico M1 · 4 mecánico M2. Ids: pg_temp.id(45xx..49xx).
-- Los objetos de Storage se simulan con INSERT en storage.objects (como 02-seguridad), con metadata.size.
CREATE OR REPLACE FUNCTION pg_temp.falla_como(n int, nombre text, sentencia text, patron text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_temp.como(n); PERFORM pg_temp.falla(nombre, sentencia, patron); PERFORM pg_temp.fin(); END $$;
CREATE FUNCTION pg_temp.obj(ruta text, tam int DEFAULT 1000) RETURNS void LANGUAGE sql AS $$
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('entimotors-taller', ruta, jsonb_build_object('size', tam)) $$;
CREATE FUNCTION pg_temp.ruta(o int, f text) RETURNS text LANGUAGE sql AS $$ SELECT 'ordenes/' || pg_temp.id(o) || '/' || md5(f)::uuid || '.jpg' $$;
CREATE FUNCTION pg_temp.rtr(t int, f text) RETURNS text LANGUAGE sql AS $$ SELECT 'trabajos_rapidos/' || pg_temp.id(t) || '/' || md5(f)::uuid || '.jpg' $$;

DO $$
BEGIN
  INSERT INTO public.ordenes (id, estado, falla) VALUES (pg_temp.id(4501), 'diagnostico', 'fotos 17b'), (pg_temp.id(4502), 'entregado', 'entregada'),
    (pg_temp.id(4503), 'recibido', 'anulada');
  UPDATE public.ordenes SET anulada = true WHERE id = pg_temp.id(4503);
  PERFORM pg_temp.obj(pg_temp.ruta(4501, 'a1')); PERFORM pg_temp.obj(pg_temp.ruta(4501, 'p1')); PERFORM pg_temp.obj(pg_temp.ruta(4501, 'p2'));
  PERFORM pg_temp.obj(pg_temp.ruta(4501, 'vacia'), 0); PERFORM pg_temp.obj(pg_temp.ruta(4502, 'e1')); PERFORM pg_temp.obj(pg_temp.ruta(4503, 'x1'));
  PERFORM pg_temp.obj(pg_temp.ruta(4501, 'c1'));
END $$;

SELECT pg_temp.t('esquema: columnas nuevas y anon sin las 3 RPC',
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'ordenes' AND column_name = 'fotos_presupuesto')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'trabajos_rapidos' AND column_name = 'foto_path')
  AND NOT has_function_privilege('anon', 'public.agregar_foto_taller(uuid,uuid,text,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.quitar_foto_taller(uuid,uuid,text,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.agregar_foto_trabajo_rapido(uuid,uuid,text,text)', 'EXECUTE'));

-- ── fotos del Taller ─────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE r jsonb; r2 jsonb; o record;
BEGIN
  PERFORM pg_temp.como(1);
  r := public.agregar_foto_taller(pg_temp.id(4601), pg_temp.id(4501), pg_temp.ruta(4501, 'a1'), 'avance', 'tel-a');
  r2 := public.agregar_foto_taller(pg_temp.id(4601), pg_temp.id(4501), pg_temp.ruta(4501, 'a1'), 'avance', 'tel-a');
  PERFORM public.agregar_foto_taller(pg_temp.id(4602), pg_temp.id(4501), pg_temp.ruta(4501, 'p1'), 'presupuesto');
  PERFORM public.agregar_foto_taller(pg_temp.id(4603), pg_temp.id(4501), pg_temp.ruta(4501, 'a1'), 'avance');
  PERFORM public.agregar_foto_taller(pg_temp.id(4605), pg_temp.id(4502), pg_temp.ruta(4502, 'e1'), 'avance');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(2);
  PERFORM public.agregar_foto_taller(pg_temp.id(4604), pg_temp.id(4501), pg_temp.ruta(4501, 'p2'), 'presupuesto');
  PERFORM pg_temp.fin();
  SELECT * INTO o FROM public.ordenes WHERE id = pg_temp.id(4501);
  PERFORM pg_temp.t('F1 avance → ordenes.fotos; presupuesto → fotos_presupuesto (admin y cajero)',
    o.fotos = jsonb_build_array(pg_temp.ruta(4501, 'a1')) AND o.fotos_presupuesto = jsonb_build_array(pg_temp.ruta(4501, 'p1'), pg_temp.ruta(4501, 'p2'))
    AND (r->>'destino') = 'avance' AND (r->>'repetida')::boolean = false);
  PERFORM pg_temp.t('F2 Review Focus: mismo op → repetida; otro op con la misma ruta → no duplica', (r2->>'repetida')::boolean AND jsonb_array_length(o.fotos) = 1);
  PERFORM pg_temp.t('F3 una orden entregada también admite fotos del Taller', (SELECT fotos FROM public.ordenes WHERE id = pg_temp.id(4502)) ? pg_temp.ruta(4502, 'e1'));
  PERFORM pg_temp.t('F4 auditoría agregar-foto-taller', (SELECT count(*) FROM public.auditoria WHERE accion = 'agregar-foto-taller') >= 4);
END $$;
SELECT pg_temp.falla_como(1, 'F5 ruta de otra orden', format('SELECT public.agregar_foto_taller(%L, %L, %L, ''avance'')', pg_temp.id(4611), pg_temp.id(4501), pg_temp.ruta(4502, 'e1')), 'ruta');
SELECT pg_temp.falla_como(1, 'F6 objeto inexistente', format('SELECT public.agregar_foto_taller(%L, %L, %L, ''avance'')', pg_temp.id(4612), pg_temp.id(4501), pg_temp.ruta(4501, 'nada')), 'no está en el almacenamiento');
SELECT pg_temp.falla_como(1, 'F7 objeto vacío', format('SELECT public.agregar_foto_taller(%L, %L, %L, ''avance'')', pg_temp.id(4613), pg_temp.id(4501), pg_temp.ruta(4501, 'vacia')), 'vacía');
SELECT pg_temp.falla_como(1, 'F7b nombre de archivo que no es <uuid>.jpg', format('SELECT public.agregar_foto_taller(%L, %L, %L, ''avance'')', pg_temp.id(4617), pg_temp.id(4501), 'ordenes/' || pg_temp.id(4501) || '/foto.jpg'), 'ruta');
SELECT pg_temp.falla_como(1, 'F8 destino desconocido', format('SELECT public.agregar_foto_taller(%L, %L, %L, ''otro'')', pg_temp.id(4614), pg_temp.id(4501), pg_temp.ruta(4501, 'c1')), 'destino');
SELECT pg_temp.falla_como(1, 'F9 orden anulada', format('SELECT public.agregar_foto_taller(%L, %L, %L, ''avance'')', pg_temp.id(4615), pg_temp.id(4503), pg_temp.ruta(4503, 'x1')), 'anulada');
SELECT pg_temp.falla_como(3, 'F10 el mecánico no usa la función del Taller', format('SELECT public.agregar_foto_taller(%L, %L, %L, ''avance'')', pg_temp.id(4616), pg_temp.id(4501), pg_temp.ruta(4501, 'c1')), 'Taller');

-- ── quitar ───────────────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.falla_como(2, 'Q1 el cajero no quita fotos', format('SELECT public.quitar_foto_taller(%L, %L, %L, ''presupuesto'')', pg_temp.id(4621), pg_temp.id(4501), pg_temp.ruta(4501, 'p1')), 'administrador');
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.como(1);
  r := public.quitar_foto_taller(pg_temp.id(4622), pg_temp.id(4501), pg_temp.ruta(4501, 'p1'), 'presupuesto', 'tel-a');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('Q2 el admin quita una del presupuesto: sale del arreglo, el archivo se queda',
    (r->>'quitada')::boolean AND (SELECT fotos_presupuesto FROM public.ordenes WHERE id = pg_temp.id(4501)) = jsonb_build_array(pg_temp.ruta(4501, 'p2'))
    AND EXISTS (SELECT 1 FROM storage.objects WHERE name = pg_temp.ruta(4501, 'p1'))
    AND EXISTS (SELECT 1 FROM public.auditoria WHERE accion = 'quitar-foto' AND detalle LIKE '%' || md5('p1')::uuid || '.jpg%'));
END $$;

-- ── foto del trabajo rápido ──────────────────────────────────────────────────────────────────────
DO $$
DECLARE t record;
BEGIN
  PERFORM pg_temp.como(3);
  PERFORM public.registrar_trabajo_rapido(pg_temp.id(4701), pg_temp.id(4801), 'Cambio de aceite', 250, 'efectivo');
  PERFORM public.registrar_trabajo_rapido(pg_temp.id(4702), pg_temp.id(4802), 'Ajuste', 100, 'efectivo');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(4);
  PERFORM public.registrar_trabajo_rapido(pg_temp.id(4703), pg_temp.id(4803), 'Bujía', 80, 'efectivo');
  PERFORM pg_temp.fin();
  -- Storage: M1 sube a SU trabajo por confirmar; no al de M2 ni a uno que no existe
  PERFORM pg_temp.como(3);
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('entimotors-taller', pg_temp.rtr(4801, 'f1'), '{"size": 500}');
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('entimotors-taller', pg_temp.rtr(4801, 'f2'), '{"size": 500}');
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('entimotors-taller', pg_temp.rtr(4802, 'f1'), '{"size": 500}');
  PERFORM pg_temp.falla('S1 M1 no sube al trabajo de M2', format('INSERT INTO storage.objects (bucket_id, name) VALUES (''entimotors-taller'', %L)', pg_temp.rtr(4803, 'x')), 'row-level security');
  PERFORM pg_temp.falla('S2 M1 no sube a un trabajo que no existe', format('INSERT INTO storage.objects (bucket_id, name) VALUES (''entimotors-taller'', %L)', pg_temp.rtr(4899, 'x')), 'row-level security');
  PERFORM pg_temp.falla('S3 M1 sigue sin subir a una orden que no es suya', format('INSERT INTO storage.objects (bucket_id, name) VALUES (''entimotors-taller'', %L)', pg_temp.ruta(4501, 'm')), 'row-level security');
  PERFORM pg_temp.t('S4 M1 lee la foto de su trabajo', (SELECT count(*) FROM storage.objects WHERE name = pg_temp.rtr(4801, 'f1')) = 1);
  PERFORM public.agregar_foto_trabajo_rapido(pg_temp.id(4711), pg_temp.id(4801), pg_temp.rtr(4801, 'f1'), 'tel-m1');
  PERFORM public.agregar_foto_trabajo_rapido(pg_temp.id(4711), pg_temp.id(4801), pg_temp.rtr(4801, 'f1'), 'tel-m1');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(4);
  PERFORM pg_temp.t('S5 M2 no lee la foto del trabajo de M1', (SELECT count(*) FROM storage.objects WHERE name = pg_temp.rtr(4801, 'f1')) = 0);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(2);
  PERFORM pg_temp.t('S6 el cajero sí la lee', (SELECT count(*) FROM storage.objects WHERE name = pg_temp.rtr(4801, 'f1')) = 1);
  PERFORM pg_temp.fin();
  SELECT * INTO t FROM public.trabajos_rapidos WHERE id = pg_temp.id(4801);
  PERFORM pg_temp.t('T1 M1 liga la foto a su trabajo (el reintento con el mismo op no falla)', t.foto_path = pg_temp.rtr(4801, 'f1'));
END $$;
SELECT pg_temp.falla_como(4, 'T2 M2 no liga fotos al trabajo de M1', format('SELECT public.agregar_foto_trabajo_rapido(%L, %L, %L)', pg_temp.id(4712), pg_temp.id(4801), pg_temp.rtr(4801, 'f2')), 'no es tuyo');
SELECT pg_temp.falla_como(3, 'T3 segunda foto en el mismo trabajo', format('SELECT public.agregar_foto_trabajo_rapido(%L, %L, %L)', pg_temp.id(4713), pg_temp.id(4801), pg_temp.rtr(4801, 'f2')), 'ya tiene foto');
SELECT pg_temp.falla_como(3, 'T4 ruta de otro trabajo', format('SELECT public.agregar_foto_trabajo_rapido(%L, %L, %L)', pg_temp.id(4714), pg_temp.id(4802), pg_temp.rtr(4801, 'f2')), 'ruta');
DO $$
BEGIN
  PERFORM pg_temp.como(2);
  PERFORM public.confirmar_trabajo_rapido(pg_temp.id(4721), pg_temp.id(4802));
  PERFORM pg_temp.fin();
END $$;
SELECT pg_temp.falla_como(3, 'T5 trabajo ya confirmado', format('SELECT public.agregar_foto_trabajo_rapido(%L, %L, %L)', pg_temp.id(4715), pg_temp.id(4802), pg_temp.rtr(4802, 'f1')), 'ya se decidió');
SELECT pg_temp.falla_como(3, 'T6 M1 ya no sube a un trabajo confirmado', format('INSERT INTO storage.objects (bucket_id, name) VALUES (''entimotors-taller'', %L)', pg_temp.rtr(4802, 'f9')), 'row-level security');
DO $$
BEGIN
  PERFORM pg_temp.como(2);
  PERFORM public.confirmar_trabajo_rapido(pg_temp.id(4722), pg_temp.id(4801));
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('T7 el trabajo confirmado conserva su foto', (SELECT foto_path FROM public.trabajos_rapidos WHERE id = pg_temp.id(4801)) = pg_temp.rtr(4801, 'f1'));
END $$;

-- las reglas de SYNC-2/SYNC-9 siguen: el mecánico sube y liga evidencia en SU orden; el admin sube fotos de motos
DO $$
BEGIN
  INSERT INTO public.ordenes (id, estado, falla, mecanico_id, mecanico) VALUES (pg_temp.id(4504), 'diagnostico', 'de M1', pg_temp.uid(3), 'Usuario 3');
  PERFORM pg_temp.como(3);
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('entimotors-taller', pg_temp.ruta(4504, 'm1'), '{"size": 700}');
  PERFORM public.agregar_foto_orden(pg_temp.id(4731), pg_temp.id(4504), pg_temp.ruta(4504, 'm1'));
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(1);
  INSERT INTO storage.objects (bucket_id, name) VALUES ('entimotors-taller', 'motos/' || gen_random_uuid() || '/a.jpg');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('R1 SYNC-9 sigue: M1 sube y liga evidencia en su orden; el admin sube fotos de motos',
    (SELECT fotos FROM public.ordenes WHERE id = pg_temp.id(4504)) = jsonb_build_array(pg_temp.ruta(4504, 'm1')));
END $$;
