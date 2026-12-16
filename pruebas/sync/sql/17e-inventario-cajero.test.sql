-- 3.17.2 · sync-17e: el cajero crea productos y categorías (pedido 23, opción A). Con 00-prelude.sql + cadena hasta 17e.
-- Cuentas: 1 admin · 2 cajero · 3 mecánico. Ids de datos: pg_temp.id(2100..2199).
DO $$
BEGIN
  INSERT INTO public.inventario (id, nombre, precio_venta, costo_compra, cantidad) VALUES (pg_temp.id(2101), 'Producto del admin 17e', 200, 100, 0);
END $$;

-- 1) el cajero CREA un producto, le da su existencia inicial y crea una categoría
DO $$
DECLARE r jsonb; r2 jsonb;
BEGIN
  PERFORM pg_temp.como(2);
  INSERT INTO public.categorias_inv (id, nombre) VALUES (pg_temp.id(2110), 'Categoría del cajero');
  INSERT INTO public.inventario (id, nombre, precio_venta, costo_compra, categoria_id)
    VALUES (pg_temp.id(2111), 'Llanta del cajero', 950, 700, pg_temp.id(2110));
  r := public.registrar_stock_inicial(pg_temp.id(2112), pg_temp.id(2111), 4, 'tel-cajero');
  r2 := public.registrar_stock_inicial(pg_temp.id(2112), pg_temp.id(2111), 4, 'tel-cajero');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('cajero: crea una categoría', EXISTS (SELECT 1 FROM public.categorias_inv WHERE id = pg_temp.id(2110)));
  PERFORM pg_temp.t('cajero: crea un producto con su precio y costo',
    EXISTS (SELECT 1 FROM public.inventario WHERE id = pg_temp.id(2111) AND precio_venta = 950 AND costo_compra = 700));
  PERFORM pg_temp.t('cajero: registra la existencia inicial (saldo 4)', (r->>'saldo')::numeric = 4
    AND (SELECT cantidad FROM public.inventario WHERE id = pg_temp.id(2111)) = 4);
  PERFORM pg_temp.t('la apertura queda en el ledger, una sola vez',
    (SELECT count(*) FROM public.inventario_movimientos WHERE inventario_id = pg_temp.id(2111) AND tipo = 'apertura') = 1);
  PERFORM pg_temp.t('repetir la misma operación no duplica', (r2->>'repetida')::boolean AND (SELECT cantidad FROM public.inventario WHERE id = pg_temp.id(2111)) = 4);
END $$;

-- 2) el cajero EDITA datos que no son dinero
DO $$
BEGIN
  PERFORM pg_temp.como(2);
  UPDATE public.inventario SET nombre = 'Llanta 90/90 del cajero', stock_minimo = 2, codigo_barras = '7401' WHERE id = pg_temp.id(2111);
  UPDATE public.inventario SET modelo = 'Genérico' WHERE id = pg_temp.id(2101);
  -- mismo precio y costo en la fila completa (como la manda el motor): se acepta
  UPDATE public.inventario SET nombre = 'Producto del admin 17e', precio_venta = 200, costo_compra = 100 WHERE id = pg_temp.id(2101);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('cajero: cambia nombre, mínimo y código', EXISTS (SELECT 1 FROM public.inventario
    WHERE id = pg_temp.id(2111) AND nombre = 'Llanta 90/90 del cajero' AND stock_minimo = 2 AND codigo_barras = '7401'));
  PERFORM pg_temp.t('cajero: edita un producto del admin sin tocar dinero', EXISTS (SELECT 1 FROM public.inventario WHERE id = pg_temp.id(2101) AND modelo = 'Genérico'));
END $$;

-- 3) el cajero NO cambia precio, costo ni borra; tampoco la cantidad ni renombra categorías
DO $$
BEGIN
  PERFORM pg_temp.como(2);
  PERFORM pg_temp.falla('cajero: no cambia el precio de un producto existente',
    format('UPDATE public.inventario SET precio_venta = 1 WHERE id = %L', pg_temp.id(2101)), 'precio o el costo');
  PERFORM pg_temp.falla('cajero: no cambia el costo (ni del que él creó)',
    format('UPDATE public.inventario SET costo_compra = 1 WHERE id = %L', pg_temp.id(2111)), 'precio o el costo');
  PERFORM pg_temp.falla('cajero: no borra un producto',
    format('UPDATE public.inventario SET deleted_at = now() WHERE id = %L', pg_temp.id(2111)), 'borra');
  PERFORM pg_temp.falla('cajero: no escribe la cantidad',
    format('UPDATE public.inventario SET cantidad = 99 WHERE id = %L', pg_temp.id(2111)), 'permission denied');
  PERFORM pg_temp.falla('cajero: no hace DELETE',
    format('DELETE FROM public.inventario WHERE id = %L', pg_temp.id(2111)), 'permission denied');
  PERFORM pg_temp.falla('cajero: no repite la apertura con otra operación',
    format('SELECT public.registrar_stock_inicial(%L, %L, 50)', pg_temp.id(2113), pg_temp.id(2111)), 'apertura');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('precio, costo y existencia siguen intactos', EXISTS (SELECT 1 FROM public.inventario
    WHERE id = pg_temp.id(2111) AND precio_venta = 950 AND costo_compra = 700 AND cantidad = 4 AND deleted_at IS NULL)
    AND EXISTS (SELECT 1 FROM public.inventario WHERE id = pg_temp.id(2101) AND precio_venta = 200 AND costo_compra = 100));
  PERFORM pg_temp.como(2);
  UPDATE public.categorias_inv SET nombre = 'renombrada' WHERE id = pg_temp.id(2110);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('cajero: renombrar categorías sigue siendo del admin (0 filas)',
    (SELECT nombre FROM public.categorias_inv WHERE id = pg_temp.id(2110)) = 'Categoría del cajero');
END $$;

-- 4) el administrador sigue pudiendo todo
DO $$
BEGIN
  PERFORM pg_temp.como(1);
  UPDATE public.inventario SET precio_venta = 990, costo_compra = 720 WHERE id = pg_temp.id(2111);
  UPDATE public.inventario SET deleted_at = now() WHERE id = pg_temp.id(2101);
  INSERT INTO public.inventario (id, nombre, precio_venta, costo_compra) VALUES (pg_temp.id(2121), 'Otro del admin', 10, 5);
  PERFORM public.registrar_stock_inicial(pg_temp.id(2122), pg_temp.id(2121), 3);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('admin: cambia precio y costo', EXISTS (SELECT 1 FROM public.inventario WHERE id = pg_temp.id(2111) AND precio_venta = 990 AND costo_compra = 720));
  PERFORM pg_temp.t('admin: borra un producto', EXISTS (SELECT 1 FROM public.inventario WHERE id = pg_temp.id(2101) AND deleted_at IS NOT NULL));
  PERFORM pg_temp.t('admin: crea con existencia inicial', (SELECT cantidad FROM public.inventario WHERE id = pg_temp.id(2121)) = 3);
END $$;

-- 5) el mecánico y anon siguen sin crear nada
DO $$
BEGIN
  PERFORM pg_temp.como(3);
  PERFORM pg_temp.falla('mecánico: no crea productos',
    format('INSERT INTO public.inventario (id, nombre, precio_venta) VALUES (%L, %L, 1)', pg_temp.id(2131), 'del mecánico'), 'row-level security|permission denied');
  PERFORM pg_temp.falla('mecánico: no crea categorías',
    format('INSERT INTO public.categorias_inv (id, nombre) VALUES (%L, %L)', pg_temp.id(2132), 'del mecánico'), 'row-level security|permission denied');
  PERFORM pg_temp.falla('mecánico: no da existencia inicial',
    format('SELECT public.registrar_stock_inicial(%L, %L, 5)', pg_temp.id(2133), pg_temp.id(2121)), 'administrador o el cajero');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(0);
  PERFORM pg_temp.falla('anon: no crea productos',
    format('INSERT INTO public.inventario (id, nombre, precio_venta) VALUES (%L, %L, 1)', pg_temp.id(2134), 'anon'), 'row-level security|permission denied');
  PERFORM pg_temp.falla('anon: no ejecuta registrar_stock_inicial',
    format('SELECT public.registrar_stock_inicial(%L, %L, 5)', pg_temp.id(2135), pg_temp.id(2121)), 'permission denied');
  PERFORM pg_temp.fin();
END $$;

-- 6) las funciones internas que anotan el costo (entrada de mercancía) no las frena la guardia
DO $$
BEGIN
  PERFORM pg_temp.como(2);
  PERFORM public.registrar_entrada_stock(pg_temp.id(2141), pg_temp.id(2111), 2, 735, 'Factura 17e');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('cajero: la entrada de mercancía sigue anotando el último costo', EXISTS (SELECT 1 FROM public.inventario
    WHERE id = pg_temp.id(2111) AND costo_compra = 735 AND cantidad = 6));
  PERFORM pg_temp.t('la guardia solo actúa sobre peticiones directas (current_user = authenticated)',
    pg_get_functiondef('public.inventario_guardia_cajero()'::regprocedure) LIKE '%current_user = ''authenticated''%');
  PERFORM pg_temp.t('nadie ejecuta la función de la guardia directamente',
    NOT has_function_privilege('authenticated', 'public.inventario_guardia_cajero()', 'EXECUTE'));
  PERFORM pg_temp.t('fase 17e registrada', EXISTS (SELECT 1 FROM public.sync_fases WHERE fase = '17e'));
END $$;
