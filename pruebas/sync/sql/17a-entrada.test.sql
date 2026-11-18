-- 3.17.0 · Parte B · entrada de mercancía (sync-17a). Con 00-prelude.sql + cadena hasta 17a. Cuentas: 1 admin · 2 cajero · 3 mecánico.
-- Ids de datos: pg_temp.id(17xx). Sin PIN: ninguna fila en autorizaciones_admin.
DO $$
BEGIN
  INSERT INTO public.inventario (id, nombre, precio_venta, costo_compra, cantidad) VALUES
    (pg_temp.id(1701), 'Bujía', 50, 120, 0), (pg_temp.id(1702), 'Cadena', 90, 200, 0),
    (pg_temp.id(1703), 'Filtro', 40, 10, 0), (pg_temp.id(1704), 'Borrado', 40, 10, 0);
  -- el stock inicial entra por el ledger (apertura), como en producción, para que stock = ledger
  INSERT INTO public.inventario_movimientos (inventario_id, tipo, cantidad, motivo) VALUES
    (pg_temp.id(1701), 'apertura', 6, 'apertura'), (pg_temp.id(1702), 'apertura', 4, 'apertura'),
    (pg_temp.id(1703), 'apertura', 5, 'apertura'), (pg_temp.id(1704), 'apertura', 5, 'apertura');
  UPDATE public.inventario SET deleted_at = now() WHERE id = pg_temp.id(1704);
END $$;

-- cajero: suma, ledger, auditoría, sin autorización
DO $$
DECLARE r jsonb; m record;
BEGIN
  PERFORM pg_temp.como(2);
  r := public.registrar_entrada_stock(pg_temp.id(1710), pg_temp.id(1701), 2);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('cajero: saldo = 6 + 2', (r->>'saldo')::numeric = 8 AND (r->>'repetida')::boolean = false AND (SELECT cantidad FROM public.inventario WHERE id = pg_temp.id(1701)) = 8);
  SELECT * INTO m FROM public.inventario_movimientos WHERE op_id = pg_temp.id(1710);
  PERFORM pg_temp.t('ledger: tipo entrada, motivo «Entrada de mercancía», +2', m.tipo = 'entrada' AND m.motivo = 'Entrada de mercancía' AND m.cantidad = 2);
  PERFORM pg_temp.t('auditoría: entrada-stock del cajero', EXISTS (SELECT 1 FROM public.auditoria WHERE operation_id = pg_temp.id(1710) AND accion = 'entrada-stock' AND usuario_id = pg_temp.uid(2)));
  PERFORM pg_temp.t('sin fila en autorizaciones_admin', (SELECT count(*) FROM public.autorizaciones_admin) = 0);
  PERFORM pg_temp.t('sin costo: costo_compra no cambia y costo = costo_anterior', (SELECT costo_compra FROM public.inventario WHERE id = pg_temp.id(1701)) = 120 AND (r->>'costo')::numeric = 120 AND (r->>'costo_anterior')::numeric = 120);
END $$;

-- el admin también; nota en el motivo
DO $$
DECLARE m record;
BEGIN
  PERFORM pg_temp.como(1);
  PERFORM public.registrar_entrada_stock(pg_temp.id(1711), pg_temp.id(1702), 3, NULL, 'Factura 123');
  PERFORM pg_temp.fin();
  SELECT * INTO m FROM public.inventario_movimientos WHERE op_id = pg_temp.id(1711);
  PERFORM pg_temp.t('admin con nota: motivo «Entrada de mercancía: Factura 123»', m.motivo = 'Entrada de mercancía: Factura 123' AND (SELECT cantidad FROM public.inventario WHERE id = pg_temp.id(1702)) = 7);
END $$;

-- idempotencia
DO $$
DECLARE r1 jsonb; r2 jsonb;
BEGIN
  PERFORM pg_temp.como(2);
  r1 := public.registrar_entrada_stock(pg_temp.id(1712), pg_temp.id(1703), 3);
  r2 := public.registrar_entrada_stock(pg_temp.id(1712), pg_temp.id(1703), 3);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('mismo op y parámetros: saldo 8 (no 11) y repetida = true', (r2->>'saldo')::numeric = 8 AND (r2->>'repetida')::boolean AND (SELECT cantidad FROM public.inventario WHERE id = pg_temp.id(1703)) = 8
     AND (SELECT count(*) FROM public.inventario_movimientos WHERE op_id = pg_temp.id(1712)) = 1);
  PERFORM pg_temp.como(2);
  PERFORM pg_temp.falla('mismo op con otra cantidad → OP_ID_REUTILIZADO', format('SELECT public.registrar_entrada_stock(%L, %L, 5)', pg_temp.id(1712), pg_temp.id(1703)), 'OP_ID_REUTILIZADO');
  PERFORM pg_temp.fin();
END $$;

-- costo
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.como(2);
  r := public.registrar_entrada_stock(pg_temp.id(1713), pg_temp.id(1701), 1, 130);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('con costo: costo_compra = 130, costo_anterior = 120', (SELECT costo_compra FROM public.inventario WHERE id = pg_temp.id(1701)) = 130 AND (r->>'costo_anterior')::numeric = 120 AND (r->>'costo')::numeric = 130);
  PERFORM pg_temp.t('auditoría dice «costo 120 → 130»', EXISTS (SELECT 1 FROM public.auditoria WHERE operation_id = pg_temp.id(1713) AND accion = 'entrada-stock' AND detalle LIKE '%costo 120 → 130%'));
END $$;

-- errores
DO $$
BEGIN
  PERFORM pg_temp.como(2);
  PERFORM pg_temp.falla('cantidad 0 → 22023', format('SELECT public.registrar_entrada_stock(%L, %L, 0)', pg_temp.id(1720), pg_temp.id(1701)), 'La cantidad debe ser mayor a cero');
  PERFORM pg_temp.falla('cantidad negativa → 22023', format('SELECT public.registrar_entrada_stock(%L, %L, -1)', pg_temp.id(1721), pg_temp.id(1701)), 'La cantidad debe ser mayor a cero');
  PERFORM pg_temp.falla('costo negativo → 22023', format('SELECT public.registrar_entrada_stock(%L, %L, 1, -5)', pg_temp.id(1722), pg_temp.id(1701)), 'costo');
  PERFORM pg_temp.falla('repuesto borrado → 23503', format('SELECT public.registrar_entrada_stock(%L, %L, 1)', pg_temp.id(1723), pg_temp.id(1704)), 'no existe');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(3);
  PERFORM pg_temp.falla('mecánico → 42501', format('SELECT public.registrar_entrada_stock(%L, %L, 1)', pg_temp.id(1724), pg_temp.id(1701)), 'permiso');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(0);
  PERFORM pg_temp.falla('anon no puede ejecutar', format('SELECT public.registrar_entrada_stock(%L, %L, 1)', pg_temp.id(1725), pg_temp.id(1701)), 'permission denied');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('los rechazos no dejaron movimientos', (SELECT count(*) FROM public.inventario_movimientos WHERE op_id BETWEEN pg_temp.id(1720) AND pg_temp.id(1725)) = 0);
END $$;
-- SQLSTATE exactos
DO $$
DECLARE c text;
BEGIN
  PERFORM pg_temp.como(2);
  BEGIN PERFORM public.registrar_entrada_stock(pg_temp.id(1726), pg_temp.id(1701), 0); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('cantidad 0 → SQLSTATE 22023', c = '22023'); c := NULL;
  BEGIN PERFORM public.registrar_entrada_stock(pg_temp.id(1727), pg_temp.id(1704), 1); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('borrado → SQLSTATE 23503', c = '23503'); c := NULL;
  PERFORM pg_temp.fin(); PERFORM pg_temp.como(3);
  BEGIN PERFORM public.registrar_entrada_stock(pg_temp.id(1728), pg_temp.id(1701), 1); EXCEPTION WHEN OTHERS THEN c := SQLSTATE; END;
  PERFORM pg_temp.t('mecánico → SQLSTATE 42501', c = '42501');
  PERFORM pg_temp.fin();
END $$;

-- revisión pendiente
DO $$
BEGIN
  UPDATE public.inventario SET requiere_revision = true, revision_motivo = 'Stock negativo', revision_desde = now() WHERE id = pg_temp.id(1703);
  PERFORM pg_temp.como(2);
  PERFORM public.registrar_entrada_stock(pg_temp.id(1730), pg_temp.id(1703), 1);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('requiere_revision se resuelve si el saldo queda ≥ 0', (SELECT NOT requiere_revision AND revision_motivo IS NULL FROM public.inventario WHERE id = pg_temp.id(1703)));
END $$;

-- invariantes (como admin) al final del escenario: deben aceptar el tipo 'entrada'
DO $$
DECLARE v jsonb; f jsonb;
BEGIN
  PERFORM pg_temp.como(1);
  v := public.verificar_invariantes(); f := public.finanzas_invariantes();
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('verificar_invariantes() = [] (' || v::text || ')', v = '[]'::jsonb);
  PERFORM pg_temp.t('finanzas_invariantes() = [] (' || f::text || ')', f = '[]'::jsonb);
END $$;
