-- 3.17.1 · sync-17c: tipo de renglón en ventas/créditos, proveedores e historial de compras. Cuentas: 1 admin · 2 cajero · 3 mecánico.
DO $$
BEGIN
  INSERT INTO public.inventario (id, nombre, precio_venta, costo_compra, cantidad) VALUES (pg_temp.id(1901), 'Balinera 6303', 150, 100, 0);
  INSERT INTO public.inventario_movimientos (inventario_id, tipo, cantidad, motivo) VALUES (pg_temp.id(1901), 'apertura', 10, 'apertura');
  INSERT INTO public.clientes (id, nombre) VALUES (pg_temp.id(1902), 'Cliente 17c');
  INSERT INTO public.motos (id, cliente_id, marca) VALUES (pg_temp.id(1903), pg_temp.id(1902), 'Honda');
  INSERT INTO public.ordenes (id, cliente_id, moto_id, estado) VALUES (pg_temp.id(1904), pg_temp.id(1902), pg_temp.id(1903), 'entregado');
  INSERT INTO public.orden_items (orden_id, nombre, cantidad, precio, tipo) VALUES (pg_temp.id(1904), 'Mantenimiento', 1, 650, 'mano_obra'), (pg_temp.id(1904), 'Aceite', 1, 320, 'repuesto_manual');
END $$;

-- ventas
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.como(2);
  r := public.registrar_venta_v2(pg_temp.id(1910), NULL, NULL, 'efectivo', 1000, jsonb_build_array(
    jsonb_build_object('item_id', pg_temp.id(1911), 'nombre', 'Cambio de aceite', 'cantidad', 1, 'precio', 100, 'tipo', 'mano_obra'),
    jsonb_build_object('item_id', pg_temp.id(1912), 'nombre', 'Espejo traído de fuera', 'cantidad', 1, 'precio', 80, 'tipo', 'repuesto_manual'),
    jsonb_build_object('item_id', pg_temp.id(1913), 'inventario_id', pg_temp.id(1901), 'nombre', 'Balinera', 'cantidad', 1, 'precio', 150),
    jsonb_build_object('item_id', pg_temp.id(1914), 'nombre', 'De un teléfono viejo', 'cantidad', 1, 'precio', 20)), NULL, false, NULL, pg_temp.id(1915), pg_temp.uid(3));
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('venta: guarda el tipo; el del inventario se deduce y el de un cliente viejo queda sin clasificar',
    (SELECT string_agg(COALESCE(tipo, '-'), ',' ORDER BY id) FROM public.venta_items WHERE venta_id = pg_temp.id(1915)) = 'mano_obra,repuesto_manual,repuesto_inventario,-');
  PERFORM pg_temp.t('venta: total y stock como siempre', (r->>'total')::numeric = 350 AND (SELECT cantidad FROM public.inventario WHERE id = pg_temp.id(1901)) = 9);
  PERFORM pg_temp.como(2);
  PERFORM pg_temp.falla('venta: tipo inventado se rechaza entera', format('SELECT public.registrar_venta_v2(%L, NULL, NULL, ''efectivo'', 10, ''[{"nombre":"x","cantidad":1,"precio":10,"tipo":"otro"}]'')', pg_temp.id(1916)), 'Tipo de renglón desconocido');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('…y no deja caja', NOT EXISTS (SELECT 1 FROM public.caja_movimientos WHERE op_id = pg_temp.id(1916)));
END $$;

DO $$
DECLARE f record;
BEGIN
  PERFORM pg_temp.como(1);
  SELECT * INTO f FROM public.trabajos_rapidos_resumen(NULL, NULL) WHERE mecanico_id = pg_temp.uid(3);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('resumen del mecánico: la mano de obra y lo sin clasificar cuentan; el producto fuera de inventario no', f.trabajos = 2 AND f.total = 120);
END $$;

-- créditos: del TPV y de la orden
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.como(2);
  PERFORM public.registrar_credito(pg_temp.id(1920), pg_temp.id(1902), 'Cliente 17c', NULL, '[{"nombre":"Afinar","cantidad":1,"precio":380,"tipo":"mano_obra"},{"nombre":"Viejo","cantidad":1,"precio":5}]', p_credito_id => pg_temp.id(1921));
  r := public.finalizar_orden(pg_temp.id(1922), pg_temp.id(1904), 'credito', 'efectivo', 500, 'efectivo');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('crédito: guarda el tipo', (SELECT string_agg(COALESCE(tipo, '-'), ',' ORDER BY precio DESC) FROM public.credito_items WHERE credito_id = pg_temp.id(1921)) = 'mano_obra,-');
  PERFORM pg_temp.t('orden a crédito: el tipo pasa al crédito, saldo 470', (SELECT string_agg(tipo, ',' ORDER BY precio DESC) FROM public.credito_items WHERE credito_id = (r->>'credito_id')::uuid) = 'mano_obra,repuesto_manual'
    AND (SELECT saldo FROM public.creditos WHERE id = (r->>'credito_id')::uuid) = 470);
END $$;

-- entradas con proveedor
DO $$
DECLARE r jsonb; r2 jsonb;
BEGIN
  PERFORM pg_temp.como(2);
  r := public.registrar_entrada_stock(pg_temp.id(1930), pg_temp.id(1901), 5, 120, 'F-1', NULL, NULL, '  Repuestos   El Sol ');
  r2 := public.registrar_entrada_stock(pg_temp.id(1930), pg_temp.id(1901), 5, 120, 'F-1', NULL, NULL, 'Repuestos El Sol');
  PERFORM public.registrar_entrada_stock(pg_temp.id(1931), pg_temp.id(1901), 2, 90, NULL, NULL, NULL, 'REPUESTOS EL SOL');
  PERFORM public.registrar_entrada_stock(pg_temp.id(1932), pg_temp.id(1901), 1, 95, NULL, NULL, NULL, 'Moto Parts');
  PERFORM public.registrar_entrada_stock(pg_temp.id(1933), pg_temp.id(1901), 1);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('entrada: avisa el costo anterior y el nuevo', (r->>'costo_anterior')::numeric = 100 AND (r->>'costo')::numeric = 120 AND r->>'proveedor' = 'Repuestos El Sol');
  PERFORM pg_temp.t('reintento: una sola compra', (r2->>'repetida')::boolean AND (SELECT count(*) FROM public.inventario_compras WHERE op_id = pg_temp.id(1930)) = 1);
  PERFORM pg_temp.t('el mismo proveedor escrito distinto es uno solo', (SELECT count(*) FROM public.proveedores) = 2);
  PERFORM pg_temp.t('historial: 3 compras; la entrada sin costo ni proveedor no ensucia', (SELECT string_agg(trim_scale(costo)::text, ',' ORDER BY creado_en) FROM public.inventario_compras WHERE inventario_id = pg_temp.id(1901)) = '120,90,95');
  PERFORM pg_temp.t('el costo del producto es el último; stock 9 + 9', (SELECT costo_compra = 95 AND cantidad = 18 FROM public.inventario WHERE id = pg_temp.id(1901)));
  PERFORM pg_temp.como(2);
  PERFORM pg_temp.falla('mismo op con otro proveedor → OP_ID_REUTILIZADO', format('SELECT public.registrar_entrada_stock(%L, %L, 5, 120, ''F-1'', NULL, NULL, ''Otro'')', pg_temp.id(1930), pg_temp.id(1901)), 'OP_ID_REUTILIZADO');
  PERFORM pg_temp.fin();
END $$;

-- quién ve y quién escribe
DO $$
DECLARE n int;
BEGIN
  PERFORM pg_temp.como(2); SELECT count(*) INTO n FROM public.inventario_compras;
  PERFORM pg_temp.t('el cajero ve las compras', n = 3);
  PERFORM pg_temp.falla('nadie inserta compras a mano', format('INSERT INTO public.inventario_compras (inventario_id, cantidad, occurred_at, op_id) VALUES (%L, 1, now(), gen_random_uuid())', pg_temp.id(1901)), 'permission denied');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(3); SELECT (SELECT count(*) FROM public.inventario_compras) + (SELECT count(*) FROM public.proveedores) INTO n; PERFORM pg_temp.fin();
  PERFORM pg_temp.t('el mecánico no ve costos ni proveedores', n = 0);
END $$;
