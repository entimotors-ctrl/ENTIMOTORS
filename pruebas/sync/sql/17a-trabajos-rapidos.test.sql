-- 3.17.0 · Parte B · trabajos rápidos del mecánico (sync-17a). Con 00-prelude.sql + 15d-auth-stub.sql + cadena hasta 17a.
-- Cuentas: 1 admin · 2 cajero · 3 mecánico M1 · 4 mecánico M2 · 6 mecánico inactivo. Ids de datos: pg_temp.id(37xx..39xx).
-- Confirmar crea DINERO (venta + ingreso de caja) por registrar_venta_v2; rechazar no crea nada. eliminar_usuario y reversar_venta son
-- destructivas (PIN del propietario también para el admin): las autorizaciones se emiten como el api-server tras verificar el PIN.
CREATE FUNCTION pg_temp.aut_tr(accion text, entidad text, registro uuid) RETURNS uuid LANGUAGE sql AS $$
  SELECT ((public.pin_emitir_autorizacion(pg_temp.uid(1), 'admin', pg_temp.uid(1), accion, entidad, registro, 'dev-1',
          (SELECT version FROM public.admin_pin WHERE perfil_id = pg_temp.uid(1)), NULL, 90, NULL))->>'autorizacion_id')::uuid $$;
CREATE FUNCTION pg_temp.hoy_teg() RETURNS date LANGUAGE sql AS $$ SELECT (clock_timestamp() AT TIME ZONE 'America/Tegucigalpa')::date $$;
-- caja de una venta: ingresos vivos − sus compensaciones
CREATE FUNCTION pg_temp.caja_venta(v uuid) RETURNS numeric LANGUAGE sql AS $$
  SELECT COALESCE(sum(x.monto), 0) - COALESCE((SELECT sum(c.monto) FROM public.caja_movimientos c JOIN public.caja_movimientos x2 ON x2.id = c.reverso_de
                                               WHERE x2.venta_id = v AND x2.tipo = 'ingreso'), 0)
    FROM public.caja_movimientos x WHERE x.venta_id = v AND x.tipo = 'ingreso' AND x.reverso_de IS NULL $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_pin WHERE perfil_id = pg_temp.uid(1)) THEN
    PERFORM public.pin_guardar(pg_temp.uid(1), 'scrypt$32768$8$1$c2FsLXNhbC1zYWw=$aGFzaA==', pg_temp.uid(1), 'inicial');
  END IF;
  -- repuesto para la venta mixta del TPV: el stock entra por el ledger (apertura) para que stock = ledger
  INSERT INTO public.inventario (id, nombre, precio_venta, costo_compra, cantidad) VALUES (pg_temp.id(3790), 'Filtro TR', 60, 20, 0);
  INSERT INTO public.inventario_movimientos (inventario_id, tipo, cantidad, motivo) VALUES (pg_temp.id(3790), 'apertura', 5, 'apertura');
END $$;

SELECT pg_temp.t('esquema: trabajos_rapidos con RLS, sin escritura para authenticated',
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.trabajos_rapidos'::regclass)
  AND has_table_privilege('authenticated', 'public.trabajos_rapidos', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.trabajos_rapidos', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.trabajos_rapidos', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.trabajos_rapidos', 'DELETE')
  AND NOT has_table_privilege('anon', 'public.trabajos_rapidos', 'SELECT')
  AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'trabajos_rapidos' AND cmd <> 'SELECT'));
SELECT pg_temp.t('esquema: anon no ejecuta ninguna de las 4 RPC',
  NOT has_function_privilege('anon', 'public.registrar_trabajo_rapido(uuid,uuid,text,numeric,text,text,timestamptz,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.confirmar_trabajo_rapido(uuid,uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.rechazar_trabajo_rapido(uuid,uuid,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.trabajos_rapidos_resumen(date,date)', 'EXECUTE'));
SELECT pg_temp.t('esquema: sin publicación de Realtime para trabajos_rapidos (ruling 3.17.0)',
  NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE schemaname = 'public' AND tablename = 'trabajos_rapidos'));

-- ── el mecánico registra ─────────────────────────────────────────────────────────────────────────
DO $$
DECLARE r jsonb; r2 jsonb; t record;
BEGIN
  PERFORM pg_temp.como(3);
  r := public.registrar_trabajo_rapido(pg_temp.id(3711), pg_temp.id(3701), '  Cambio de aceite ', 250, 'efectivo', NULL, NULL, 'tel-m1');
  r2 := public.registrar_trabajo_rapido(pg_temp.id(3711), pg_temp.id(3701), '  Cambio de aceite ', 250, 'efectivo', NULL, NULL, 'tel-m1');
  PERFORM public.registrar_trabajo_rapido(pg_temp.id(3712), pg_temp.id(3702), 'Ajuste de frenos', 300, 'transferencia', ' hab-1234 ');
  PERFORM public.registrar_trabajo_rapido(pg_temp.id(3713), pg_temp.id(3703), 'Engrase de cadena', 100, 'efectivo');
  PERFORM public.registrar_trabajo_rapido(pg_temp.id(3714), pg_temp.id(3704), 'Cambio de bujía', 80, 'efectivo');
  PERFORM pg_temp.fin();
  SELECT * INTO t FROM public.trabajos_rapidos WHERE id = pg_temp.id(3701);
  PERFORM pg_temp.t('M1 registra: por_confirmar, mecanico_id = M1 y mecanico_nombre del perfil',
    t.estado = 'por_confirmar' AND t.mecanico_id = pg_temp.uid(3) AND t.mecanico_nombre = 'Usuario 3');
  PERFORM pg_temp.t('M1 registra: descripción recortada, L 250, efectivo, op_id, dispositivo, sin venta ni decisión',
    t.descripcion = 'Cambio de aceite' AND t.precio = 250 AND t.metodo_pago = 'efectivo' AND t.op_id = pg_temp.id(3711) AND t.dispositivo = 'tel-m1'
    AND t.venta_id IS NULL AND t.decidido_por IS NULL AND t.decidido_en IS NULL AND t.placa IS NULL AND t.occurred_at IS NOT NULL);
  PERFORM pg_temp.t('respuesta {trabajo_id, estado, repetida false}',
    (r->>'trabajo_id')::uuid = pg_temp.id(3701) AND r->>'estado' = 'por_confirmar' AND (r->>'repetida')::boolean = false);
  PERFORM pg_temp.t('mismo p_op → repetida = true y una sola fila',
    (r2->>'repetida')::boolean AND (r2->>'trabajo_id')::uuid = pg_temp.id(3701) AND (SELECT count(*) FROM public.trabajos_rapidos WHERE op_id = pg_temp.id(3711)) = 1);
  PERFORM pg_temp.t('placa recortada y en mayúsculas; transferencia aceptada',
    (SELECT placa = 'HAB-1234' AND metodo_pago = 'transferencia' FROM public.trabajos_rapidos WHERE id = pg_temp.id(3702)));
  PERFORM pg_temp.t('registrar no mueve dinero (sin venta ni caja)',
    NOT EXISTS (SELECT 1 FROM public.ventas WHERE mecanico_id = pg_temp.uid(3)));
  PERFORM pg_temp.t('auditoría trabajo-rapido del mecánico',
    EXISTS (SELECT 1 FROM public.auditoria WHERE operation_id = pg_temp.id(3711) AND accion = 'trabajo-rapido' AND usuario_id = pg_temp.uid(3)));
  PERFORM pg_temp.como(4);
  PERFORM public.registrar_trabajo_rapido(pg_temp.id(3715), pg_temp.id(3705), 'Lavado de carburador', 120, 'efectivo');
  PERFORM pg_temp.fin();
END $$;

-- validaciones y permisos al registrar
DO $$
DECLARE c text;
BEGIN
  PERFORM pg_temp.como(3);
  PERFORM pg_temp.falla('mismo p_op con otro precio → OP_ID_REUTILIZADO',
    format($q$SELECT public.registrar_trabajo_rapido(%L, %L, 'Cambio de aceite', 260, 'efectivo')$q$, pg_temp.id(3711), pg_temp.id(3701)), 'OP_ID_REUTILIZADO');
  PERFORM pg_temp.falla('id ya registrado con otro op → 23505',
    format($q$SELECT public.registrar_trabajo_rapido(%L, %L, 'Otro', 50, 'efectivo')$q$, pg_temp.id(3716), pg_temp.id(3701)), 'ya está registrado');
  PERFORM pg_temp.falla('descripción de 2 letras → rechazada', format($q$SELECT public.registrar_trabajo_rapido(%L, %L, ' ab ', 50, 'efectivo')$q$, pg_temp.id(3717), pg_temp.id(3780)), 'descripci');
  PERFORM pg_temp.falla('descripción de 201 letras → rechazada', format($q$SELECT public.registrar_trabajo_rapido(%L, %L, %L, 50, 'efectivo')$q$, pg_temp.id(3718), pg_temp.id(3781), repeat('x', 201)), 'descripci');
  PERFORM pg_temp.falla('precio 0 → rechazado', format($q$SELECT public.registrar_trabajo_rapido(%L, %L, 'Cambio', 0, 'efectivo')$q$, pg_temp.id(3719), pg_temp.id(3782)), 'precio');
  PERFORM pg_temp.falla('precio negativo → rechazado', format($q$SELECT public.registrar_trabajo_rapido(%L, %L, 'Cambio', -5, 'efectivo')$q$, pg_temp.id(3720), pg_temp.id(3783)), 'precio');
  PERFORM pg_temp.falla('precio que redondea a 0 → rechazado', format($q$SELECT public.registrar_trabajo_rapido(%L, %L, 'Cambio', 0.004, 'efectivo')$q$, pg_temp.id(3730), pg_temp.id(3784)), 'precio');
  PERFORM pg_temp.falla('método «tarjeta» → rechazado', format($q$SELECT public.registrar_trabajo_rapido(%L, %L, 'Cambio', 50, 'tarjeta')$q$, pg_temp.id(3731), pg_temp.id(3785)), 'efectivo o transferencia');
  PERFORM pg_temp.falla('placa de 16 → rechazada', format($q$SELECT public.registrar_trabajo_rapido(%L, %L, 'Cambio', 50, 'efectivo', %L)$q$, pg_temp.id(3732), pg_temp.id(3786), repeat('A', 16)), 'placa');
  BEGIN PERFORM public.registrar_trabajo_rapido(pg_temp.id(3733), pg_temp.id(3787), 'ab', 50, 'efectivo'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('descripción corta → SQLSTATE 22023', c = '22023'); c := NULL;
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(2);
  BEGIN PERFORM public.registrar_trabajo_rapido(pg_temp.id(3734), pg_temp.id(3788), 'Cambio', 50, 'efectivo'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('cajero registrando → 42501', c = '42501'); c := NULL;
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(1);
  BEGIN PERFORM public.registrar_trabajo_rapido(pg_temp.id(3735), pg_temp.id(3789), 'Cambio', 50, 'efectivo'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('admin registrando → 42501', c = '42501'); c := NULL;
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(6);
  BEGIN PERFORM public.registrar_trabajo_rapido(pg_temp.id(3736), pg_temp.id(3791), 'Cambio', 50, 'efectivo'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('mecánico inactivo registrando → 42501', c = '42501'); c := NULL;
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(0);
  PERFORM pg_temp.falla('anon no ejecuta registrar', format($q$SELECT public.registrar_trabajo_rapido(%L, %L, 'Cambio', 50, 'efectivo')$q$, pg_temp.id(3737), pg_temp.id(3792)), 'permission denied');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('los rechazos no dejaron filas', (SELECT count(*) FROM public.trabajos_rapidos) = 5);
END $$;

-- ── RLS ───────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE n1 int; n1o int; n2 int; nc int; na int;
BEGIN
  -- fila de un mecánico INACTIVO (sembrada como dueño): ni él la ve con su JWT viejo
  INSERT INTO public.trabajos_rapidos (id, mecanico_id, mecanico_nombre, descripcion, precio, metodo_pago, occurred_at, op_id)
  VALUES (pg_temp.id(3706), pg_temp.uid(6), 'Usuario 6', 'Trabajo viejo', 10, 'efectivo', now() - interval '40 days', pg_temp.id(3796));
  PERFORM pg_temp.como(3); SELECT count(*), count(*) FILTER (WHERE mecanico_id <> pg_temp.uid(3)) INTO n1, n1o FROM public.trabajos_rapidos; PERFORM pg_temp.fin();
  PERFORM pg_temp.como(4); SELECT count(*) INTO n2 FROM public.trabajos_rapidos WHERE mecanico_id = pg_temp.uid(3); PERFORM pg_temp.fin();
  PERFORM pg_temp.como(2); SELECT count(*) INTO nc FROM public.trabajos_rapidos; PERFORM pg_temp.fin();
  PERFORM pg_temp.como(1); SELECT count(*) INTO na FROM public.trabajos_rapidos; PERFORM pg_temp.fin();
  PERFORM pg_temp.t('RLS: M1 ve sus 4 trabajos y ninguno ajeno', n1 = 4 AND n1o = 0);
  PERFORM pg_temp.t('RLS: M2 no ve los de M1', n2 = 0);
  PERFORM pg_temp.t('RLS: cajero y admin ven todos (6)', nc = 6 AND na = 6);
  PERFORM pg_temp.como(6); SELECT count(*) INTO n1 FROM public.trabajos_rapidos; PERFORM pg_temp.fin();
  PERFORM pg_temp.t('RLS: el mecánico inactivo no ve ni los suyos', n1 = 0);
  PERFORM pg_temp.como(0);
  PERFORM pg_temp.falla('RLS: anon no lee nada', 'SELECT count(*) FROM public.trabajos_rapidos', 'permission denied');
  PERFORM pg_temp.fin();
END $$;
DO $$
DECLARE u int;
BEGIN
  FOREACH u IN ARRAY ARRAY[1, 2, 3] LOOP
    PERFORM pg_temp.como(u);
    PERFORM pg_temp.falla('directo: INSERT como usuario ' || u || ' → negado',
      format($q$INSERT INTO public.trabajos_rapidos (mecanico_id, mecanico_nombre, descripcion, precio, metodo_pago, occurred_at) VALUES (%L, 'X', 'Directo', 10, 'efectivo', now())$q$, pg_temp.uid(u)), 'permission denied');
    PERFORM pg_temp.falla('directo: UPDATE como usuario ' || u || ' → negado',
      format($q$UPDATE public.trabajos_rapidos SET estado = 'confirmado' WHERE id = %L$q$, pg_temp.id(3703)), 'permission denied');
    PERFORM pg_temp.falla('directo: DELETE como usuario ' || u || ' → negado',
      format($q$DELETE FROM public.trabajos_rapidos WHERE id = %L$q$, pg_temp.id(3703)), 'permission denied');
    PERFORM pg_temp.fin();
  END LOOP;
  -- ni el dueño de la base borra un trabajo (guardia) ni cambia lo que dijo el mecánico
  PERFORM pg_temp.falla('guardia: DELETE físico negado también al dueño', format('DELETE FROM public.trabajos_rapidos WHERE id = %L', pg_temp.id(3703)), 'No se puede borrar');
  PERFORM pg_temp.falla('guardia: el precio no se cambia por la tabla', format('UPDATE public.trabajos_rapidos SET precio = 1 WHERE id = %L', pg_temp.id(3703)), 'solo pueden cambiar');
  PERFORM pg_temp.t('…y el trabajo sigue igual', (SELECT estado = 'por_confirmar' AND precio = 100 FROM public.trabajos_rapidos WHERE id = pg_temp.id(3703)));
END $$;

-- ── el cajero confirma (Review Focus: dos op distintos sobre el mismo trabajo) ─────────────────────────
DO $$
DECLARE r jsonb; r2 jsonb; t record; v record; c text; m text; n_v int; n_c int;
BEGIN
  PERFORM pg_temp.como(2);
  r := public.confirmar_trabajo_rapido(pg_temp.id(3741), pg_temp.id(3701), 'caja-1');
  r2 := public.confirmar_trabajo_rapido(pg_temp.id(3741), pg_temp.id(3701), 'caja-1');
  PERFORM pg_temp.fin();
  SELECT * INTO t FROM public.trabajos_rapidos WHERE id = pg_temp.id(3701);
  SELECT * INTO v FROM public.ventas WHERE id = (r->>'venta_id')::uuid;
  PERFORM pg_temp.t('confirmado: estado, venta_id, decidido_por = cajero, decidido_en',
    t.estado = 'confirmado' AND t.venta_id = v.id AND t.decidido_por = pg_temp.uid(2) AND t.decidido_en IS NOT NULL AND t.rechazo_motivo IS NULL);
  PERFORM pg_temp.t('respuesta {trabajo_id, venta_id, repetida false}',
    (r->>'trabajo_id')::uuid = pg_temp.id(3701) AND (r->>'venta_id') IS NOT NULL AND (r->>'repetida')::boolean = false);
  PERFORM pg_temp.t('venta de L 250, efectivo, mecanico_id = M1 y su nombre, «Trabajo rápido», fechada al CONFIRMAR (no al registrar)',
    v.total = 250 AND v.metodo_pago = 'efectivo' AND v.mecanico_id = pg_temp.uid(3) AND v.mecanico = 'Usuario 3' AND v.cliente_nombre = 'Trabajo rápido'
    AND NOT v.anulada AND v.occurred_at > t.occurred_at AND v.occurred_at <= t.decidido_en);
  PERFORM pg_temp.t('un renglón sin inventario: «Cambio de aceite» 1 × 250',
    (SELECT count(*) FROM public.venta_items WHERE venta_id = v.id) = 1
    AND (SELECT inventario_id IS NULL AND nombre = 'Cambio de aceite' AND cantidad = 1 AND precio = 250 FROM public.venta_items WHERE venta_id = v.id));
  PERFORM pg_temp.t('un ingreso de caja de L 250 ligado a la venta',
    (SELECT count(*) FROM public.caja_movimientos WHERE venta_id = v.id AND tipo = 'ingreso' AND monto = 250 AND metodo_pago = 'efectivo') = 1
    AND (SELECT count(*) FROM public.caja_movimientos WHERE venta_id = v.id) = 1);
  PERFORM pg_temp.t('mismo p_op → repetida, misma venta, nada nuevo',
    (r2->>'repetida')::boolean AND (r2->>'venta_id') = (r->>'venta_id')
    AND (SELECT count(*) FROM public.ventas WHERE mecanico_id = pg_temp.uid(3)) = 1);
  PERFORM pg_temp.t('auditoría trabajo-rapido-confirmar del cajero',
    EXISTS (SELECT 1 FROM public.auditoria WHERE operation_id = pg_temp.id(3741) AND accion = 'trabajo-rapido-confirmar' AND usuario_id = pg_temp.uid(2)));
  -- otro teléfono (otro op) sobre el mismo trabajo
  SELECT count(*) INTO n_v FROM public.ventas; SELECT count(*) INTO n_c FROM public.caja_movimientos;
  PERFORM pg_temp.como(1);
  BEGIN PERFORM public.confirmar_trabajo_rapido(pg_temp.id(3742), pg_temp.id(3701), 'tel-dueno'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; m := SQLERRM; END;
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('otro p_op → 22000 «Este trabajo ya se confirmó»', c = '22000' AND m = 'Este trabajo ya se confirmó');
  PERFORM pg_temp.t('…sin segunda venta ni segundo ingreso', (SELECT count(*) FROM public.ventas) = n_v AND (SELECT count(*) FROM public.caja_movimientos) = n_c);
  PERFORM pg_temp.como(2);
  PERFORM pg_temp.falla('mismo p_op sobre OTRO trabajo → OP_ID_REUTILIZADO', format('SELECT public.confirmar_trabajo_rapido(%L, %L)', pg_temp.id(3741), pg_temp.id(3703)), 'OP_ID_REUTILIZADO');
  PERFORM pg_temp.falla('trabajo inexistente → no existe', format('SELECT public.confirmar_trabajo_rapido(%L, %L)', pg_temp.id(3743), pg_temp.id(3799)), 'no existe');
  PERFORM pg_temp.fin();
END $$;

-- ── rechazar ──────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE r jsonb; r2 jsonb; t record; c text; m text; n_v int; n_c int;
BEGIN
  SELECT count(*) INTO n_v FROM public.ventas; SELECT count(*) INTO n_c FROM public.caja_movimientos;
  PERFORM pg_temp.como(2);
  PERFORM pg_temp.falla('rechazar sin motivo → 22023', format($q$SELECT public.rechazar_trabajo_rapido(%L, %L, ' ab ')$q$, pg_temp.id(3750), pg_temp.id(3704)), 'motivo');
  r := public.rechazar_trabajo_rapido(pg_temp.id(3751), pg_temp.id(3704), 'No se hizo ese día', 'caja-1');
  r2 := public.rechazar_trabajo_rapido(pg_temp.id(3751), pg_temp.id(3704), 'No se hizo ese día', 'caja-1');
  PERFORM pg_temp.fin();
  SELECT * INTO t FROM public.trabajos_rapidos WHERE id = pg_temp.id(3704);
  PERFORM pg_temp.t('rechazado: estado, motivo, decidido_por = cajero, sin venta',
    t.estado = 'rechazado' AND t.rechazo_motivo = 'No se hizo ese día' AND t.decidido_por = pg_temp.uid(2) AND t.decidido_en IS NOT NULL AND t.venta_id IS NULL);
  PERFORM pg_temp.t('respuesta {trabajo_id, repetida false}; mismo p_op → repetida',
    (r->>'trabajo_id')::uuid = pg_temp.id(3704) AND (r->>'repetida')::boolean = false AND (r2->>'repetida')::boolean);
  PERFORM pg_temp.t('rechazar no crea venta ni caja', (SELECT count(*) FROM public.ventas) = n_v AND (SELECT count(*) FROM public.caja_movimientos) = n_c);
  PERFORM pg_temp.t('auditoría trabajo-rapido-rechazar', EXISTS (SELECT 1 FROM public.auditoria WHERE operation_id = pg_temp.id(3751) AND accion = 'trabajo-rapido-rechazar'));
  PERFORM pg_temp.como(1);
  BEGIN PERFORM public.confirmar_trabajo_rapido(pg_temp.id(3752), pg_temp.id(3704)); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; m := SQLERRM; END;
  PERFORM pg_temp.t('confirmar uno rechazado → 22000', c = '22000' AND m ~* 'rechaz'); c := NULL;
  BEGIN PERFORM public.rechazar_trabajo_rapido(pg_temp.id(3753), pg_temp.id(3701), 'Me equivoqué'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; m := SQLERRM; END;
  PERFORM pg_temp.t('rechazar uno confirmado → 22000 «Este trabajo ya se confirmó»', c = '22000' AND m = 'Este trabajo ya se confirmó'); c := NULL;
  BEGIN PERFORM public.rechazar_trabajo_rapido(pg_temp.id(3754), pg_temp.id(3704), 'Otra vez'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('rechazar dos veces (otro op) → 22000', c = '22000'); c := NULL;
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(3);
  BEGIN PERFORM public.confirmar_trabajo_rapido(pg_temp.id(3755), pg_temp.id(3703)); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('mecánico confirmando → 42501', c = '42501'); c := NULL;
  BEGIN PERFORM public.rechazar_trabajo_rapido(pg_temp.id(3756), pg_temp.id(3703), 'No quiero'); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('mecánico rechazando → 42501', c = '42501'); c := NULL;
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('T3 sigue por confirmar', (SELECT estado FROM public.trabajos_rapidos WHERE id = pg_temp.id(3703)) = 'por_confirmar');
END $$;

-- ── «Cobrar servicio» del TPV con mecánico, y una venta del cajero sin mecánico ────────────────────────────
DO $$
BEGIN
  PERFORM pg_temp.como(2);
  PERFORM public.registrar_venta_v2(pg_temp.id(3761), NULL, 'Cliente mostrador', 'efectivo', NULL,
    jsonb_build_array(jsonb_build_object('item_id', pg_temp.id(3762), 'inventario_id', NULL, 'nombre', 'Mano de obra', 'cantidad', 1, 'precio', 150),
                      jsonb_build_object('item_id', pg_temp.id(3763), 'inventario_id', pg_temp.id(3790), 'nombre', 'Filtro TR', 'cantidad', 1, 'precio', 60)),
    NULL, false, 'caja-1', pg_temp.id(3760), pg_temp.uid(3));
  -- el cajero vende sin elegir mecánico: la venta queda a su nombre (registrar_venta_v2) y NO es un mecánico
  PERFORM public.registrar_venta_v2(pg_temp.id(3765), NULL, 'Cliente', 'efectivo', NULL,
    jsonb_build_array(jsonb_build_object('item_id', pg_temp.id(3766), 'inventario_id', NULL, 'nombre', 'Servicio', 'cantidad', 1, 'precio', 40)),
    NULL, false, 'caja-1', pg_temp.id(3764), NULL);
  PERFORM pg_temp.fin();
END $$;

-- ── Review Focus: se elimina a M1 con trabajos por confirmar ─────────────────────────────────────────────
DO $$
DECLARE a uuid; r jsonb; t record; v record;
BEGIN
  a := pg_temp.aut_tr('eliminar_usuario', 'perfiles', pg_temp.uid(3));
  PERFORM pg_temp.como(1);
  PERFORM public.eliminar_usuario(pg_temp.id(3770), pg_temp.uid(3), a, 'dev-1', true);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('M1 eliminado (inactivo, eliminado_en)', (SELECT NOT activo AND eliminado_en IS NOT NULL FROM public.perfiles WHERE id = pg_temp.uid(3)));
  PERFORM pg_temp.falla('el perfil de M1 no se borra físicamente: tiene trabajos (historial)', format('DELETE FROM public.perfiles WHERE id = %L', pg_temp.uid(3)), 'PERFIL_CON_HISTORIAL');
  PERFORM pg_temp.t('sus trabajos siguen con mecanico_nombre', (SELECT count(*) FROM public.trabajos_rapidos WHERE mecanico_id = pg_temp.uid(3) AND mecanico_nombre = 'Usuario 3') = 4);
  PERFORM pg_temp.como(2);
  PERFORM pg_temp.t('el cajero sigue viendo el trabajo por confirmar de M1', EXISTS (SELECT 1 FROM public.trabajos_rapidos WHERE id = pg_temp.id(3702) AND estado = 'por_confirmar'));
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(1);
  r := public.confirmar_trabajo_rapido(pg_temp.id(3771), pg_temp.id(3702), 'tel-dueno');
  PERFORM pg_temp.fin();
  SELECT * INTO t FROM public.trabajos_rapidos WHERE id = pg_temp.id(3702);
  SELECT * INTO v FROM public.ventas WHERE id = (r->>'venta_id')::uuid;
  PERFORM pg_temp.t('M1 eliminado: se confirma sin error, venta de L 300 por transferencia a nombre de M1',
    t.estado = 'confirmado' AND t.mecanico_nombre = 'Usuario 3' AND t.decidido_por = pg_temp.uid(1)
    AND v.total = 300 AND v.metodo_pago = 'transferencia' AND v.mecanico_id = pg_temp.uid(3) AND v.mecanico = 'Usuario 3'
    AND v.cliente_nombre = 'Trabajo rápido · HAB-1234');
  PERFORM pg_temp.t('…con su ingreso de caja de L 300 por transferencia',
    (SELECT count(*) FROM public.caja_movimientos WHERE venta_id = v.id AND tipo = 'ingreso' AND monto = 300 AND metodo_pago = 'transferencia') = 1);
  PERFORM pg_temp.como(3);
  PERFORM pg_temp.falla('M1 eliminado ya no registra', format($q$SELECT public.registrar_trabajo_rapido(%L, %L, 'Otro', 50, 'efectivo')$q$, pg_temp.id(3772), pg_temp.id(3707)), 'mecánico');
  PERFORM pg_temp.fin();
END $$;

-- defensa: un trabajo cuyo mecánico quedó en NULL (solo posible a mano: el perfil con historial no se borra) no se confirma a nombre
-- de quien confirma; se rechaza
DO $$
DECLARE c text; m text;
BEGIN
  INSERT INTO public.trabajos_rapidos (id, mecanico_id, mecanico_nombre, descripcion, precio, metodo_pago, occurred_at, op_id)
  VALUES (pg_temp.id(3708), NULL, 'Mecánico borrado', 'Trabajo huérfano', 70, 'efectivo', now(), pg_temp.id(3798));
  PERFORM pg_temp.como(2);
  BEGIN PERFORM public.confirmar_trabajo_rapido(pg_temp.id(3773), pg_temp.id(3708)); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; m := SQLERRM; END;
  PERFORM pg_temp.t('sin mecánico → 22000, sin venta', c = '22000' AND m ~* 'mecánico' AND (SELECT estado FROM public.trabajos_rapidos WHERE id = pg_temp.id(3708)) = 'por_confirmar');
  PERFORM public.rechazar_trabajo_rapido(pg_temp.id(3774), pg_temp.id(3708), 'Sin mecánico');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('…pero se puede rechazar', (SELECT estado FROM public.trabajos_rapidos WHERE id = pg_temp.id(3708)) = 'rechazado');
END $$;

-- ── ruling: un trabajo de AYER confirmado hoy entra a la caja (y al resumen) de HOY ─────────────────────────────
DO $$
DECLARE ayer date := pg_temp.hoy_teg() - 1; m record; n int; r jsonb; v record; c record;
BEGIN
  PERFORM pg_temp.como(4);
  PERFORM public.registrar_trabajo_rapido(pg_temp.id(3846), pg_temp.id(3709), 'Revisión eléctrica', 90, 'efectivo', NULL, clock_timestamp() - interval '1 day');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(1);
  SELECT * INTO m FROM public.trabajos_rapidos_resumen(ayer, ayer) x WHERE x.mecanico_id = pg_temp.uid(4);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('ayer, antes de confirmar: M2 con 1 por confirmar de L 90 y 0 trabajos',
    m.por_confirmar = 1 AND m.por_confirmar_total = 90 AND m.trabajos = 0);
  PERFORM pg_temp.como(2);
  r := public.confirmar_trabajo_rapido(pg_temp.id(3745), pg_temp.id(3709));
  PERFORM pg_temp.fin();
  SELECT * INTO v FROM public.ventas WHERE id = (r->>'venta_id')::uuid;
  SELECT * INTO c FROM public.caja_movimientos WHERE venta_id = v.id AND tipo = 'ingreso';
  PERFORM pg_temp.t('la venta y su ingreso de L 90 quedan HOY (Tegucigalpa), el trabajo sigue fechado ayer',
    (v.occurred_at AT TIME ZONE 'America/Tegucigalpa')::date = pg_temp.hoy_teg() AND (c.occurred_at AT TIME ZONE 'America/Tegucigalpa')::date = pg_temp.hoy_teg()
    AND c.monto = 90 AND (SELECT (occurred_at AT TIME ZONE 'America/Tegucigalpa')::date FROM public.trabajos_rapidos WHERE id = pg_temp.id(3709)) = ayer);
  PERFORM pg_temp.como(1);
  SELECT count(*) INTO n FROM public.trabajos_rapidos_resumen(ayer, ayer) x WHERE x.mecanico_id = pg_temp.uid(4);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('ayer, después de confirmar: M2 ya no aparece', n = 0);
END $$;

-- ── resumen del día por mecánico ─────────────────────────────────────────────────────────────────────
DO $$
DECLARE m1 record; m2 record; n int; nc int; c text; a uuid; v uuid; r1 record;
BEGIN
  PERFORM pg_temp.como(1);
  SELECT * INTO m1 FROM public.trabajos_rapidos_resumen(pg_temp.hoy_teg(), pg_temp.hoy_teg()) x WHERE x.mecanico_id = pg_temp.uid(3);
  SELECT * INTO m2 FROM public.trabajos_rapidos_resumen(pg_temp.hoy_teg(), pg_temp.hoy_teg()) x WHERE x.mecanico_id = pg_temp.uid(4);
  SELECT count(*) INTO n FROM public.trabajos_rapidos_resumen(pg_temp.hoy_teg(), pg_temp.hoy_teg()) x WHERE x.mecanico_id IN (pg_temp.uid(1), pg_temp.uid(2));
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('resumen M1: trabajos 3, total 700, por_confirmar 1, por_confirmar_total 100 (' || concat_ws('/', m1.trabajos, m1.total, m1.por_confirmar, m1.por_confirmar_total, m1.mecanico) || ')',
    m1.trabajos = 3 AND m1.total = 700 AND m1.por_confirmar = 1 AND m1.por_confirmar_total = 100 AND m1.mecanico = 'Usuario 3');
  PERFORM pg_temp.t('resumen M2: 1 trabajo de L 90 (el de ayer, confirmado hoy) y 1 por confirmar de L 120 (' || concat_ws('/', m2.trabajos, m2.total, m2.por_confirmar, m2.por_confirmar_total, m2.mecanico) || ')',
    m2.trabajos = 1 AND m2.total = 90 AND m2.por_confirmar = 1 AND m2.por_confirmar_total = 120 AND m2.mecanico = 'Usuario 4');
  PERFORM pg_temp.t('resumen: el admin y el cajero no salen como mecánicos', n = 0);
  PERFORM pg_temp.como(2);
  SELECT count(*) INTO nc FROM public.trabajos_rapidos_resumen(pg_temp.hoy_teg(), pg_temp.hoy_teg());
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('el cajero también ve el resumen', nc >= 2);
  PERFORM pg_temp.como(1);
  SELECT count(*) INTO n FROM public.trabajos_rapidos_resumen(pg_temp.hoy_teg() - 60, pg_temp.hoy_teg() - 31) x WHERE x.mecanico_id = pg_temp.uid(3);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('otro rango (hace 1–2 meses): M1 no aparece', n = 0);
  -- devolución de la mano de obra de L 150 del TPV (la venta sigue viva; no es destructiva: el admin no necesita PIN) → baja del total
  PERFORM pg_temp.como(1);
  PERFORM public.registrar_devolucion(pg_temp.id(3847), pg_temp.id(3760), jsonb_build_array(jsonb_build_object('venta_item_id', pg_temp.id(3762), 'cantidad', 1)),
    'El cliente no quedó conforme', true, NULL, 'dev-1');
  SELECT * INTO r1 FROM public.trabajos_rapidos_resumen(pg_temp.hoy_teg(), pg_temp.hoy_teg()) x WHERE x.mecanico_id = pg_temp.uid(3);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('devolución de la mano de obra (150): M1 queda en 2 trabajos y L 550 (' || concat_ws('/', r1.trabajos, r1.total) || ')',
    r1.trabajos = 2 AND r1.total = 550 AND r1.por_confirmar = 1 AND NOT (SELECT anulada FROM public.ventas WHERE id = pg_temp.id(3760)));
  -- reversar la venta del trabajo de L 250 (destructiva: PIN también para el admin) → baja del total
  SELECT venta_id INTO v FROM public.trabajos_rapidos WHERE id = pg_temp.id(3701);
  a := pg_temp.aut_tr('reversar_venta', 'ventas', v);
  PERFORM pg_temp.como(1);
  PERFORM public.reversar_venta(pg_temp.id(3781), v, 'Se cobró dos veces', a, 'dev-1');
  SELECT * INTO r1 FROM public.trabajos_rapidos_resumen(pg_temp.hoy_teg(), pg_temp.hoy_teg()) x WHERE x.mecanico_id = pg_temp.uid(3);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('reversar_venta de una: M1 queda en 1 trabajo y L 300', r1.trabajos = 1 AND r1.total = 300 AND r1.por_confirmar = 1);
  PERFORM pg_temp.t('…y su caja queda compensada (neto 0)', pg_temp.caja_venta(v) = 0);
  PERFORM pg_temp.t('el trabajo sigue confirmado con su venta (anulada)', (SELECT estado = 'confirmado' AND venta_id = v FROM public.trabajos_rapidos WHERE id = pg_temp.id(3701))
    AND (SELECT anulada FROM public.ventas WHERE id = v));
  PERFORM pg_temp.como(4);
  BEGIN PERFORM * FROM public.trabajos_rapidos_resumen(pg_temp.hoy_teg(), pg_temp.hoy_teg()); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('mecánico llamando al resumen → 42501', c = '42501'); c := NULL;
  PERFORM pg_temp.como(1);
  BEGIN PERFORM * FROM public.trabajos_rapidos_resumen(pg_temp.hoy_teg(), pg_temp.hoy_teg() - 1); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('rango al revés → 22023', c = '22023');
END $$;

-- invariantes (como admin) al final del escenario
DO $$
DECLARE v jsonb; f jsonb;
BEGIN
  PERFORM pg_temp.como(1);
  v := public.verificar_invariantes(); f := public.finanzas_invariantes();
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('trabajos rápidos: verificar_invariantes() = [] (' || v::text || ')', v = '[]'::jsonb);
  PERFORM pg_temp.t('trabajos rápidos: finanzas_invariantes() = [] (' || f::text || ')', f = '[]'::jsonb);
END $$;
