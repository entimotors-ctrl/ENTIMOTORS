-- 3.17.0 · Parte B · reabrir una orden cobrada (sync-17a). Con 00-prelude.sql + 15d-auth-stub.sql + cadena hasta 17a.
-- Cuentas: 1 admin · 2 cajero · 3 mecánico. Ids de datos: pg_temp.id(176x..19xx). reabrir_orden es DESTRUCTIVA: PIN del propietario para
-- todos (admin incluido). Las autorizaciones se emiten como el api-server (service_role) tras verificar el PIN; sin sesión de Auth.
CREATE FUNCTION pg_temp.aut(sol int, accion text, registro uuid, dev text DEFAULT 'dev-1') RETURNS uuid LANGUAGE sql AS $$
  SELECT ((public.pin_emitir_autorizacion(pg_temp.uid(sol), (SELECT rol FROM public.perfiles WHERE id = pg_temp.uid(sol)), pg_temp.uid(1), accion, 'ordenes',
          registro, dev, (SELECT version FROM public.admin_pin WHERE perfil_id = pg_temp.uid(1)), NULL, 90, NULL))->>'autorizacion_id')::uuid $$;
-- dinero vivo de una orden en caja: ingresos − sus compensaciones (las compensaciones no llevan orden_id: se cruzan por reverso_de)
CREATE FUNCTION pg_temp.neto(o uuid) RETURNS numeric LANGUAGE sql AS $$
  SELECT COALESCE(sum(x.monto), 0) - COALESCE((SELECT sum(c.monto) FROM public.caja_movimientos c JOIN public.caja_movimientos x2 ON x2.id = c.reverso_de
                                               WHERE x2.orden_id = o AND x2.tipo = 'ingreso'), 0)
    FROM public.caja_movimientos x WHERE x.orden_id = o AND x.tipo = 'ingreso' AND x.reverso_de IS NULL $$;

DO $$
BEGIN
  PERFORM public.pin_guardar(pg_temp.uid(1), 'scrypt$32768$8$1$c2FsLXNhbC1zYWw=$aGFzaA==', pg_temp.uid(1), 'inicial');
  INSERT INTO public.inventario (id, nombre, precio_venta, costo_compra, cantidad) VALUES (pg_temp.id(1760), 'Aceite 17a', 100, 40, 0);
  INSERT INTO public.inventario_movimientos (inventario_id, tipo, cantidad, motivo) VALUES (pg_temp.id(1760), 'apertura', 10, 'apertura');
  -- A: contado 500 (mano de obra 300 + 2 aceites a 100) · B: contado 250 · C: sin cobrar · D: anulada · E: crédito 1000 · F: ciclo doble 300
  INSERT INTO public.ordenes (id, estado, falla) VALUES (pg_temp.id(1761), 'entregado', 'A'), (pg_temp.id(1762), 'entregado', 'B'),
    (pg_temp.id(1763), 'entregado', 'C'), (pg_temp.id(1765), 'entregado', 'E'), (pg_temp.id(1766), 'entregado', 'F');
  INSERT INTO public.ordenes (id, estado, falla, finalizada, anulada, tipo_cobro) VALUES (pg_temp.id(1764), 'entregado', 'D', true, true, 'contado');
  -- G: cobrada en un equipo 3.13 e importada SIN su caja (legado: local_id), total 300
  INSERT INTO public.ordenes (id, estado, falla, finalizada, local_id, dispositivo) VALUES (pg_temp.id(1767), 'entregado', 'G', true, 17, 'legado-17a');
  INSERT INTO public.orden_items (id, orden_id, nombre, cantidad, precio, tipo, inventario_id) VALUES
    (pg_temp.id(1771), pg_temp.id(1761), 'Mano de obra A', 1, 300, 'mano_obra', NULL),
    (pg_temp.id(1772), pg_temp.id(1761), 'Aceite 17a', 2, 100, 'repuesto_inventario', pg_temp.id(1760)),
    (pg_temp.id(1773), pg_temp.id(1762), 'Mano de obra B', 1, 250, 'mano_obra', NULL),
    (pg_temp.id(1774), pg_temp.id(1763), 'Mano de obra C', 1, 100, 'mano_obra', NULL),
    (pg_temp.id(1775), pg_temp.id(1765), 'Mano de obra E', 1, 1000, 'mano_obra', NULL),
    (pg_temp.id(1776), pg_temp.id(1766), 'Mano de obra F', 1, 300, 'mano_obra', NULL),
    (pg_temp.id(1777), pg_temp.id(1767), 'Mano de obra G', 1, 300, 'mano_obra', NULL);
  PERFORM pg_temp.como(2);
  PERFORM public.finalizar_orden(pg_temp.id(1801), pg_temp.id(1761), 'contado', 'efectivo');
  PERFORM public.finalizar_orden(pg_temp.id(1802), pg_temp.id(1762), 'contado', 'efectivo');
  PERFORM public.finalizar_orden(pg_temp.id(1805), pg_temp.id(1765), 'credito', NULL, 200, 'efectivo');
  PERFORM pg_temp.fin();
END $$;

SELECT pg_temp.t('esquema: índice caja_un_ingreso_por_orden_cobro existe y caja_un_ingreso_por_orden ya no',
  EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'caja_un_ingreso_por_orden_cobro' AND indexdef LIKE '%(orden_id, orden_cobro)%')
  AND NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'caja_un_ingreso_por_orden'));
SELECT pg_temp.t('esquema: reabrir_orden es destructiva (PIN también para el admin)', public.sync_accion_destructiva('reabrir_orden') AND public.sync_accion_destructiva('anular_orden'));
SELECT pg_temp.t('el primer cobro de una orden lleva orden_cobro = 1', (SELECT orden_cobro FROM public.caja_movimientos WHERE orden_id = pg_temp.id(1761) AND tipo = 'ingreso') = 1);

-- ── admin con PIN reabre la orden de contado A (L 500) ─────────────────────────────────────────────
DO $$
DECLARE a uuid; r jsonb; r2 jsonb; o record; ing uuid; n_led int; st numeric; it_antes text; it_despues text;
BEGIN
  SELECT count(*) INTO n_led FROM public.inventario_movimientos WHERE inventario_id = pg_temp.id(1760);
  SELECT cantidad INTO st FROM public.inventario WHERE id = pg_temp.id(1760);
  SELECT string_agg(id || ':' || cantidad || ':' || precio || ':' || cantidad_aplicada, ',' ORDER BY id) INTO it_antes FROM public.orden_items WHERE orden_id = pg_temp.id(1761);
  SELECT id INTO ing FROM public.caja_movimientos WHERE orden_id = pg_temp.id(1761) AND tipo = 'ingreso';
  a := pg_temp.aut(1, 'reabrir_orden', pg_temp.id(1761));
  PERFORM pg_temp.como(1);
  r := public.reabrir_orden(pg_temp.id(1811), pg_temp.id(1761), 'El cliente pidió otro repuesto', a, 'dev-1');
  r2 := public.reabrir_orden(pg_temp.id(1811), pg_temp.id(1761), 'El cliente pidió otro repuesto', a, 'dev-1');
  PERFORM pg_temp.fin();
  SELECT * INTO o FROM public.ordenes WHERE id = pg_temp.id(1761);
  PERFORM pg_temp.t('A reabierta: finalizada = false, estado entregado, reaperturas = 1',
    NOT o.finalizada AND o.estado = 'entregado' AND o.reaperturas = 1 AND NOT o.anulada);
  PERFORM pg_temp.t('A: finalizado_en, tipo_cobro, credito_id y margen en NULL',
    o.finalizado_en IS NULL AND o.tipo_cobro IS NULL AND o.credito_id IS NULL AND o.margen IS NULL);
  PERFORM pg_temp.t('A: respuesta {orden_id, reverso_id, compensado 500, reaperturas 1, repetida false}',
    (r->>'orden_id')::uuid = pg_temp.id(1761) AND (r->>'reverso_id') IS NOT NULL AND (r->>'compensado')::numeric = 500
    AND (r->>'reaperturas')::int = 1 AND (r->>'repetida')::boolean = false);
  PERFORM pg_temp.t('A: un egreso con reverso_de = el ingreso, por 500',
    (SELECT count(*) FROM public.caja_movimientos WHERE reverso_de = ing AND tipo = 'egreso' AND monto = 500) = 1 AND pg_temp.neto(pg_temp.id(1761)) = 0);
  SELECT string_agg(id || ':' || cantidad || ':' || precio || ':' || cantidad_aplicada, ',' ORDER BY id) INTO it_despues FROM public.orden_items WHERE orden_id = pg_temp.id(1761);
  PERFORM pg_temp.t('A: renglones iguales (cantidad, precio y lo aplicado)', it_antes = it_despues);
  PERFORM pg_temp.t('A: stock y ledger iguales (no vuelve ni sale nada)',
    (SELECT cantidad FROM public.inventario WHERE id = pg_temp.id(1760)) = st AND st = 8
    AND (SELECT count(*) FROM public.inventario_movimientos WHERE inventario_id = pg_temp.id(1760)) = n_led);
  PERFORM pg_temp.t('A: auditoría reabrir-orden con quién autorizó',
    EXISTS (SELECT 1 FROM public.auditoria WHERE operation_id = pg_temp.id(1811) AND accion = 'reabrir-orden' AND entidad = 'ordenes'
            AND entidad_id = pg_temp.id(1761)::text AND autorizado_por = pg_temp.uid(1)));
  PERFORM pg_temp.t('A: reverso tipo orden con detalle modo = reabrir',
    EXISTS (SELECT 1 FROM public.reversos WHERE id = (r->>'reverso_id')::uuid AND tipo = 'orden' AND registro_id = pg_temp.id(1761) AND detalle->>'modo' = 'reabrir'));
  PERFORM pg_temp.t('A: la autorización quedó consumida', (SELECT consumida_en IS NOT NULL AND consumida_op = pg_temp.id(1811) FROM public.autorizaciones_admin WHERE id = a));
  PERFORM pg_temp.t('mismo p_op dos veces: repetida = true y una sola reapertura',
    (r2->>'repetida')::boolean AND (r2->>'reverso_id') = (r->>'reverso_id') AND o.reaperturas = 1
    AND (SELECT count(*) FROM public.reversos WHERE registro_id = pg_temp.id(1761) AND detalle->>'modo' = 'reabrir') = 1
    AND (SELECT count(*) FROM public.caja_movimientos WHERE reverso_de = ing) = 1);
END $$;

-- ── rechazos ────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE c text; m text;
BEGIN
  PERFORM pg_temp.como(2);
  PERFORM pg_temp.falla('cajero SIN autorización → PIN requerido', format($f$SELECT public.reabrir_orden(%L, %L, 'motivo x', NULL, 'dev-1')$f$, pg_temp.id(1820), pg_temp.id(1762)), 'AUTORIZACION_REQUERIDA');
  PERFORM pg_temp.fin(); PERFORM pg_temp.como(1);
  PERFORM pg_temp.falla('admin SIN autorización → PIN requerido (destructiva)', format($f$SELECT public.reabrir_orden(%L, %L, 'motivo x', NULL, 'dev-1')$f$, pg_temp.id(1821), pg_temp.id(1762)), 'AUTORIZACION_REQUERIDA');
  PERFORM pg_temp.falla('orden sin cobrar → «La orden no está cobrada»', format($f$SELECT public.reabrir_orden(%L, %L, 'motivo x', NULL, 'dev-1')$f$, pg_temp.id(1822), pg_temp.id(1763)), 'La orden no está cobrada');
  BEGIN PERFORM public.reabrir_orden(pg_temp.id(1823), pg_temp.id(1763), 'motivo x', NULL, 'dev-1'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('orden sin cobrar → SQLSTATE 22000', c = '22000'); c := NULL;
  BEGIN PERFORM public.reabrir_orden(pg_temp.id(1824), pg_temp.id(1764), 'motivo x', NULL, 'dev-1'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; m := SQLERRM; END;
  PERFORM pg_temp.t('orden anulada → SQLSTATE 22000 (' || COALESCE(m, '') || ')', c = '22000' AND m ~* 'anulada'); c := NULL;
  BEGIN PERFORM public.reabrir_orden(pg_temp.id(1819), pg_temp.id(1767), 'motivo x', NULL, 'dev-1'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; m := SQLERRM; END;
  PERFORM pg_temp.t('cobrada sin rastro en caja ni créditos (legado) → 22000, no se duplica el dinero (' || COALESCE(m, '') || ')', c = '22000' AND m ~* 'duplicaría'); c := NULL;
  BEGIN PERFORM public.reabrir_orden(pg_temp.id(1825), pg_temp.id(1762), 'ab', NULL, 'dev-1'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('motivo de menos de 3 letras → SQLSTATE 22023', c = '22023'); c := NULL;
  BEGIN PERFORM public.reabrir_orden(pg_temp.id(1826), pg_temp.id(1762), '   ', NULL, 'dev-1'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('motivo en blanco → SQLSTATE 22023', c = '22023'); c := NULL;
  PERFORM pg_temp.fin(); PERFORM pg_temp.como(3);
  BEGIN PERFORM public.reabrir_orden(pg_temp.id(1827), pg_temp.id(1762), 'motivo x', NULL, 'dev-1'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('mecánico → SQLSTATE 42501', c = '42501'); c := NULL;
  PERFORM pg_temp.fin(); PERFORM pg_temp.como(0);
  PERFORM pg_temp.falla('anon no puede ejecutar', format($f$SELECT public.reabrir_orden(%L, %L, 'motivo x')$f$, pg_temp.id(1828), pg_temp.id(1762)), 'permission denied');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('los rechazos no tocaron B (sigue cobrada, sin reaperturas ni compensación)',
    (SELECT finalizada AND reaperturas = 0 FROM public.ordenes WHERE id = pg_temp.id(1762)) AND pg_temp.neto(pg_temp.id(1762)) = 250
    AND NOT EXISTS (SELECT 1 FROM public.sync_ops WHERE op_id BETWEEN pg_temp.id(1820) AND pg_temp.id(1828)));
END $$;
-- una autorización para OTRA acción u otra orden no sirve
DO $$
DECLARE a uuid;
BEGIN
  a := pg_temp.aut(2, 'anular_orden', pg_temp.id(1762));
  PERFORM pg_temp.como(2);
  PERFORM pg_temp.falla('cajero con autorización de ANULAR → no sirve para reabrir', format($f$SELECT public.reabrir_orden(%L, %L, 'motivo x', %L, 'dev-1')$f$, pg_temp.id(1829), pg_temp.id(1762), a), 'AUTORIZACION_INVALIDA');
  PERFORM pg_temp.fin();
END $$;

-- ── cajero con PIN reabre B ────────────────────────────────────────────────────────────────────────
DO $$
DECLARE a uuid; r jsonb;
BEGIN
  a := pg_temp.aut(2, 'reabrir_orden', pg_temp.id(1762));
  PERFORM pg_temp.como(2);
  r := public.reabrir_orden(pg_temp.id(1830), pg_temp.id(1762), 'Se cobró de más', a, 'dev-1');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('cajero con PIN: B reabierta, compensado 250, autorizado por el admin',
    (r->>'compensado')::numeric = 250 AND (SELECT NOT finalizada AND reaperturas = 1 FROM public.ordenes WHERE id = pg_temp.id(1762)) AND pg_temp.neto(pg_temp.id(1762)) = 0
    AND (SELECT autorizado_por FROM public.reversos WHERE id = (r->>'reverso_id')::uuid) = pg_temp.uid(1));
END $$;

-- ── tras reabrir: corregir y volver a cobrar A ───────────────────────────────────────────────────────
DO $$
DECLARE r jsonb; f jsonb;
BEGIN
  PERFORM pg_temp.como(2);
  r := public.actualizar_item_orden(pg_temp.id(1840), pg_temp.id(1771), 1, 400, NULL, NULL, 'mano_obra');
  f := public.finalizar_orden(pg_temp.id(1841), pg_temp.id(1761), 'contado', 'efectivo');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('reabierta: actualizar_item_orden sube la mano de obra (total 600)', (r->>'repetida')::boolean = false
    AND (SELECT sum(cantidad * precio) FROM public.orden_items WHERE orden_id = pg_temp.id(1761)) = 600);
  PERFORM pg_temp.t('finalizar_orden otra vez: total 600 y orden cobrada', (f->>'total')::numeric = 600
    AND (SELECT finalizada AND tipo_cobro = 'contado' AND reaperturas = 1 FROM public.ordenes WHERE id = pg_temp.id(1761)));
  PERFORM pg_temp.t('segundo ingreso de L 600 con orden_cobro = 2 (el primero sigue con 1)',
    (SELECT count(*) FROM public.caja_movimientos WHERE orden_id = pg_temp.id(1761) AND tipo = 'ingreso' AND orden_cobro = 2 AND monto = 600) = 1
    AND (SELECT count(*) FROM public.caja_movimientos WHERE orden_id = pg_temp.id(1761) AND tipo = 'ingreso' AND orden_cobro = 1 AND monto = 500) = 1
    AND pg_temp.neto(pg_temp.id(1761)) = 600);
  PERFORM pg_temp.t('volver a cobrar no saca el repuesto otra vez (stock 8)', (SELECT cantidad FROM public.inventario WHERE id = pg_temp.id(1760)) = 8);
END $$;
SELECT pg_temp.falla('un segundo ingreso vivo del MISMO cobro se rechaza en la base',
  format($f$INSERT INTO public.caja_movimientos (tipo, categoria, monto, orden_id) VALUES ('ingreso', 'Servicio taller', 600, %L)$f$, pg_temp.id(1761)), 'caja_un_ingreso_por_orden_cobro');
SELECT pg_temp.falla('…aunque intente elegir otro número de cobro (lo pone el trigger)',
  format($f$INSERT INTO public.caja_movimientos (tipo, categoria, monto, orden_id, orden_cobro) VALUES ('ingreso', 'Servicio taller', 600, %L, 9)$f$, pg_temp.id(1761)), 'caja_un_ingreso_por_orden_cobro');

-- ── a crédito con abono de L 200 ───────────────────────────────────────────────────────────────────
DO $$
DECLARE a uuid; r jsonb; k1 uuid; k2 uuid; ab_caja uuid; f jsonb;
BEGIN
  SELECT credito_id INTO k1 FROM public.ordenes WHERE id = pg_temp.id(1765);
  SELECT x.id INTO ab_caja FROM public.caja_movimientos x JOIN public.abonos ab ON ab.id_abono = x.id_abono WHERE ab.credito_id = k1 AND x.reverso_de IS NULL;
  a := pg_temp.aut(1, 'reabrir_orden', pg_temp.id(1765));
  PERFORM pg_temp.como(1);
  r := public.reabrir_orden(pg_temp.id(1850), pg_temp.id(1765), 'Crédito mal registrado', a, 'dev-1');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('crédito: el crédito de la orden queda anulado', (SELECT anulado FROM public.creditos WHERE id = k1) AND k1 IS NOT NULL);
  PERFORM pg_temp.t('crédito: el abono de 200 queda anulado y compensado UNA vez', (r->>'compensado')::numeric = 200
    AND (SELECT bool_and(anulado) FROM public.abonos WHERE credito_id = k1)
    AND (SELECT count(*) FROM public.caja_movimientos WHERE reverso_de = ab_caja AND tipo = 'egreso' AND monto = 200) = 1);
  PERFORM pg_temp.t('crédito: la orden ya no apunta al crédito', (SELECT credito_id IS NULL AND tipo_cobro IS NULL AND NOT finalizada FROM public.ordenes WHERE id = pg_temp.id(1765)));
  PERFORM pg_temp.como(2);
  f := public.finalizar_orden(pg_temp.id(1851), pg_temp.id(1765), 'credito');
  PERFORM pg_temp.fin();
  k2 := (f->>'credito_id')::uuid;
  PERFORM pg_temp.t('volver a cobrar a crédito: un crédito VIVO nuevo de 1000 y la orden apunta a él',
    k2 IS NOT NULL AND k2 <> k1 AND (SELECT NOT anulado AND total = 1000 AND saldo = 1000 FROM public.creditos WHERE id = k2)
    AND (SELECT credito_id FROM public.ordenes WHERE id = pg_temp.id(1765)) = k2
    AND (SELECT count(*) FROM public.creditos WHERE orden_id = pg_temp.id(1765) AND NOT anulado) = 1);
END $$;

-- ── ciclo doble: cobrar → reabrir → cobrar → reabrir → cobrar → anular ───────────────────────────────
DO $$
DECLARE a uuid; r1 jsonb; r2 jsonb; an jsonb;
BEGIN
  PERFORM pg_temp.como(2);
  PERFORM public.finalizar_orden(pg_temp.id(1860), pg_temp.id(1766), 'contado', 'efectivo');
  PERFORM pg_temp.fin();
  a := pg_temp.aut(1, 'reabrir_orden', pg_temp.id(1766));
  PERFORM pg_temp.como(1);
  r1 := public.reabrir_orden(pg_temp.id(1861), pg_temp.id(1766), 'Primera corrección', a, 'dev-1');
  PERFORM pg_temp.fin(); PERFORM pg_temp.como(2);
  PERFORM public.finalizar_orden(pg_temp.id(1862), pg_temp.id(1766), 'contado', 'tarjeta');
  PERFORM pg_temp.fin();
  a := pg_temp.aut(1, 'reabrir_orden', pg_temp.id(1766));
  PERFORM pg_temp.como(1);
  r2 := public.reabrir_orden(pg_temp.id(1863), pg_temp.id(1766), 'Segunda corrección', a, 'dev-1');
  PERFORM pg_temp.fin(); PERFORM pg_temp.como(2);
  PERFORM public.finalizar_orden(pg_temp.id(1864), pg_temp.id(1766), 'contado', 'efectivo');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('ciclo: la segunda reapertura compensa solo el segundo cobro (300, no 600) y reaperturas = 2',
    (r1->>'compensado')::numeric = 300 AND (r2->>'compensado')::numeric = 300 AND (r2->>'reaperturas')::int = 2);
  PERFORM pg_temp.t('ciclo: tres ingresos numerados 1, 2, 3',
    (SELECT string_agg(orden_cobro::text, ',' ORDER BY orden_cobro) FROM public.caja_movimientos WHERE orden_id = pg_temp.id(1766) AND tipo = 'ingreso' AND reverso_de IS NULL) = '1,2,3'
    AND pg_temp.neto(pg_temp.id(1766)) = 300);
  a := pg_temp.aut(1, 'anular_orden', pg_temp.id(1766));
  PERFORM pg_temp.como(1);
  an := public.anular_orden(pg_temp.id(1865), pg_temp.id(1766), 'Se anula al final', false, a, 'dev-1');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('ciclo: anular_orden compensa solo el cobro vivo (300)', (an->>'compensado')::numeric = 300 AND (SELECT anulada FROM public.ordenes WHERE id = pg_temp.id(1766)));
  PERFORM pg_temp.t('ciclo: exactamente un egreso por cada ingreso y ningún ingreso vivo',
    NOT EXISTS (SELECT 1 FROM public.caja_movimientos x WHERE x.orden_id = pg_temp.id(1766) AND x.tipo = 'ingreso' AND x.reverso_de IS NULL
                 AND (SELECT count(*) FROM public.caja_movimientos c WHERE c.reverso_de = x.id AND c.tipo = 'egreso' AND c.monto = x.monto) <> 1)
    AND pg_temp.neto(pg_temp.id(1766)) = 0);
END $$;
DO $$
DECLARE a uuid;
BEGIN
  a := pg_temp.aut(1, 'reabrir_orden', pg_temp.id(1766));
  PERFORM pg_temp.como(1);
  PERFORM pg_temp.falla('ciclo: una orden anulada ya no se reabre', format($f$SELECT public.reabrir_orden(%L, %L, 'motivo x', %L, 'dev-1')$f$, pg_temp.id(1866), pg_temp.id(1766), a), 'anulada');
  PERFORM pg_temp.fin();
END $$;

SELECT pg_temp.falla('reversos: una SEGUNDA anulación de la misma orden sigue rechazada (solo las reaperturas se repiten)',
  format($f$INSERT INTO public.reversos (tipo, entidad, registro_id, motivo, solicitado_por, actuo_como_admin, operation_id, detalle)
            VALUES ('orden', 'ordenes', %L, 'otra vez', %L, true, gen_random_uuid(), '{"modo":"anular"}')$f$, pg_temp.id(1766), pg_temp.uid(1)), 'reversos_unico_total_uidx');
SELECT pg_temp.t('reversos: la orden del ciclo tiene 2 reaperturas y 1 anulación',
  (SELECT count(*) FILTER (WHERE detalle->>'modo' = 'reabrir') = 2 AND count(*) FILTER (WHERE detalle->>'modo' = 'anular') = 1
     FROM public.reversos WHERE entidad = 'ordenes' AND registro_id = pg_temp.id(1766)));

-- finanzas: lo reabierto vuelve a «entregado sin cobrar»; cobrado y facturado cuentan solo el cobro vigente
DO $$
DECLARE x jsonb;
BEGIN
  PERFORM pg_temp.como(1);
  x := public.finanzas_resumen();
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('finanzas: entregado sin cobrar = B 250 + C 100 (' || (x->>'entregado_sin_cobrar') || ')',
    (x->>'entregado_sin_cobrar')::numeric = 350 AND (x->>'ordenes_entregadas_sin_cobrar')::int = 2);
  PERFORM pg_temp.t('finanzas: cobrado hoy 600 (solo el cobro vigente de A), por cobrar 1000 (crédito nuevo de E), facturado 1600 ('
                    || (x->>'cobrado_hoy') || '/' || (x->>'por_cobrar') || '/' || (x->>'facturado') || ')',
    (x->>'cobrado_hoy')::numeric = 600 AND (x->>'por_cobrar')::numeric = 1000 AND (x->>'facturado')::numeric = 1600);
END $$;

-- invariantes (como admin) al final del escenario
DO $$
DECLARE v jsonb; f jsonb;
BEGIN
  PERFORM pg_temp.como(1);
  v := public.verificar_invariantes(); f := public.finanzas_invariantes();
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('verificar_invariantes() = [] (' || v::text || ')', v = '[]'::jsonb);
  PERFORM pg_temp.t('finanzas_invariantes() = [] (' || f::text || ')', f = '[]'::jsonb);
END $$;
