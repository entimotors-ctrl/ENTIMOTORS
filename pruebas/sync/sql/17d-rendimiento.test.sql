-- 3.17.2 · sync-17d: mi_rendimiento (pedido 17). Con 00-prelude.sql + 15c/15d stubs + cadena hasta 17d.
-- Cuentas: 1 admin · 2 cajero · 3 mecánico M1 · 4 mecánico M2. Ids de datos: pg_temp.id(2000..2099).
DO $$
BEGIN
  INSERT INTO public.inventario (id, nombre, precio_venta, costo_compra, cantidad) VALUES (pg_temp.id(2001), 'Filtro 17d', 120, 60, 0);
  INSERT INTO public.inventario_movimientos (inventario_id, tipo, cantidad, motivo) VALUES (pg_temp.id(2001), 'apertura', 10, 'apertura');
  INSERT INTO public.clientes (id, nombre) VALUES (pg_temp.id(2002), 'Cliente 17d');
  INSERT INTO public.motos (id, cliente_id, marca, placa) VALUES (pg_temp.id(2003), pg_temp.id(2002), 'Honda', 'HDD-17');
  -- A: orden de M1 cerrada hoy (mano de obra 300 + filtro 120 + renglón viejo sin tipo ni producto 50)
  -- B: orden de M1 cerrada hace 3 días · C: de M1 sin cerrar · D: de M1 anulada · E: de M1 «negocio» · F: de M2 cerrada hoy
  INSERT INTO public.ordenes (id, cliente_id, moto_id, estado, falla, mecanico_id, mecanico, finalizada, finalizado_en, anulada, origen_trabajo) VALUES
    (pg_temp.id(2011), pg_temp.id(2002), pg_temp.id(2003), 'entregado', 'A', pg_temp.uid(3), 'Usuario 3', true, now(), false, 'taller'),
    (pg_temp.id(2012), pg_temp.id(2002), pg_temp.id(2003), 'entregado', 'B', pg_temp.uid(3), 'Usuario 3', true, now() - interval '3 days', false, 'taller'),
    (pg_temp.id(2013), pg_temp.id(2002), pg_temp.id(2003), 'reparacion', 'C', pg_temp.uid(3), 'Usuario 3', false, NULL, false, 'taller'),
    (pg_temp.id(2014), pg_temp.id(2002), pg_temp.id(2003), 'entregado', 'D', pg_temp.uid(3), 'Usuario 3', true, now(), true, 'taller'),
    (pg_temp.id(2015), pg_temp.id(2002), pg_temp.id(2003), 'entregado', 'E', pg_temp.uid(3), 'Usuario 3', true, now(), false, 'negocio'),
    (pg_temp.id(2016), pg_temp.id(2002), pg_temp.id(2003), 'entregado', 'F', pg_temp.uid(4), 'Usuario 4', true, now(), false, 'taller');
  INSERT INTO public.orden_items (orden_id, nombre, cantidad, precio, tipo, inventario_id) VALUES
    (pg_temp.id(2011), 'Mano de obra A', 1, 300, 'mano_obra', NULL),
    (pg_temp.id(2011), 'Filtro 17d', 1, 120, 'repuesto_inventario', pg_temp.id(2001)),
    (pg_temp.id(2011), 'Ajuste viejo', 1, 50, NULL, NULL),
    (pg_temp.id(2012), 'Mano de obra B', 1, 200, 'mano_obra', NULL),
    (pg_temp.id(2013), 'Mano de obra C', 1, 999, 'mano_obra', NULL),
    (pg_temp.id(2014), 'Mano de obra D', 1, 999, 'mano_obra', NULL),
    (pg_temp.id(2015), 'Mano de obra E', 1, 999, 'mano_obra', NULL),
    (pg_temp.id(2016), 'Mano de obra F', 1, 777, 'mano_obra', NULL);
END $$;

-- trabajos rápidos: M1 tres (uno se confirma, otro se rechaza), M2 uno
DO $$
BEGIN
  PERFORM pg_temp.como(3);
  PERFORM public.registrar_trabajo_rapido(pg_temp.id(2021), pg_temp.id(2031), 'Engrase de cadena', 100, 'efectivo', 'hdd-17');
  PERFORM public.registrar_trabajo_rapido(pg_temp.id(2022), pg_temp.id(2032), 'Cambio de bujía', 80, 'efectivo');
  PERFORM public.registrar_trabajo_rapido(pg_temp.id(2023), pg_temp.id(2033), 'Lavado mal anotado', 60, 'efectivo');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(4);
  PERFORM public.registrar_trabajo_rapido(pg_temp.id(2024), pg_temp.id(2034), 'Trabajo de M2', 555, 'efectivo');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(2);
  PERFORM public.confirmar_trabajo_rapido(pg_temp.id(2025), pg_temp.id(2031));
  PERFORM public.rechazar_trabajo_rapido(pg_temp.id(2026), pg_temp.id(2033), 'no se hizo');
  -- «Cobrar servicio» a nombre de M1: mano de obra 150 + producto fuera de inventario 40 + filtro 120; otra venta sin mecánico (caja)
  PERFORM public.registrar_venta_v2(pg_temp.id(2041), NULL, NULL, 'efectivo', 1000, jsonb_build_array(
    jsonb_build_object('item_id', pg_temp.id(2042), 'nombre', 'Revisión de frenos', 'cantidad', 1, 'precio', 150, 'tipo', 'mano_obra'),
    jsonb_build_object('item_id', pg_temp.id(2043), 'nombre', 'Espejo de fuera', 'cantidad', 1, 'precio', 40, 'tipo', 'repuesto_manual'),
    jsonb_build_object('item_id', pg_temp.id(2044), 'inventario_id', pg_temp.id(2001), 'nombre', 'Filtro 17d', 'cantidad', 1, 'precio', 120)),
    NULL, false, NULL, pg_temp.id(2045), pg_temp.uid(3));
  PERFORM public.registrar_venta_v2(pg_temp.id(2046), NULL, NULL, 'efectivo', 1000, jsonb_build_array(
    jsonb_build_object('item_id', pg_temp.id(2047), 'nombre', 'Servicio sin mecánico', 'cantidad', 1, 'precio', 90, 'tipo', 'mano_obra')),
    NULL, false, NULL, pg_temp.id(2048), NULL);
  PERFORM pg_temp.fin();
END $$;

DO $$
DECLARE n int; tot numeric; desc_ text;
BEGIN
  PERFORM pg_temp.como(3);
  SELECT count(*), sum(monto), string_agg(origen || ':' || descripcion, ' | ' ORDER BY descripcion) INTO n, tot, desc_ FROM public.mi_rendimiento(NULL, NULL);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('M1 hoy: mano de obra A + renglón viejo + 2 trabajos rápidos + «Cobrar servicio» = 5 renglones, L 680 (' || coalesce(desc_, '-') || ')',
    n = 5 AND tot = 300 + 50 + 100 + 80 + 150);
  PERFORM pg_temp.como(3);
  PERFORM pg_temp.t('sin repuestos: ni el filtro de la orden ni el de la venta, ni el producto de fuera',
    NOT EXISTS (SELECT 1 FROM public.mi_rendimiento(NULL, NULL) WHERE descripcion IN ('Filtro 17d', 'Espejo de fuera')));
  PERFORM pg_temp.t('sin la orden sin cerrar, la anulada ni la «negocio»',
    NOT EXISTS (SELECT 1 FROM public.mi_rendimiento(NULL, NULL) WHERE descripcion IN ('Mano de obra C', 'Mano de obra D', 'Mano de obra E')));
  PERFORM pg_temp.t('el trabajo rápido rechazado no cuenta; el confirmado sale UNA vez (no repite su venta)',
    NOT EXISTS (SELECT 1 FROM public.mi_rendimiento(NULL, NULL) WHERE descripcion = 'Lavado mal anotado')
    AND (SELECT count(*) FROM public.mi_rendimiento(NULL, NULL) WHERE descripcion = 'Engrase de cadena') = 1);
  PERFORM pg_temp.t('estados: confirmado / por_confirmar / cobrada / cobrado; la placa del trabajo rápido viaja',
    (SELECT estado FROM public.mi_rendimiento(NULL, NULL) WHERE descripcion = 'Engrase de cadena') = 'confirmado'
    AND (SELECT estado FROM public.mi_rendimiento(NULL, NULL) WHERE descripcion = 'Cambio de bujía') = 'por_confirmar'
    AND (SELECT estado FROM public.mi_rendimiento(NULL, NULL) WHERE descripcion = 'Mano de obra A') = 'cobrada'
    AND (SELECT estado FROM public.mi_rendimiento(NULL, NULL) WHERE descripcion = 'Revisión de frenos') = 'cobrado'
    AND (SELECT placa FROM public.mi_rendimiento(NULL, NULL) WHERE descripcion = 'Engrase de cadena') = 'HDD-17');
  PERFORM pg_temp.t('nada de M2 ni de la venta sin mecánico',
    NOT EXISTS (SELECT 1 FROM public.mi_rendimiento(NULL, NULL) WHERE descripcion IN ('Mano de obra F', 'Trabajo de M2', 'Servicio sin mecánico')));
  PERFORM pg_temp.t('semana (últimos 7 días) suma la orden B de hace 3 días',
    (SELECT sum(monto) FROM public.mi_rendimiento(((now() AT TIME ZONE 'America/Tegucigalpa')::date - 6), NULL)) = 680 + 200);
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(4);
  PERFORM pg_temp.t('M2 solo ve lo suyo', (SELECT string_agg(descripcion, ',' ORDER BY descripcion) FROM public.mi_rendimiento(NULL, NULL)) = 'Mano de obra F,Trabajo de M2');
  PERFORM pg_temp.fin();
END $$;

-- permisos
DO $$
BEGIN
  PERFORM pg_temp.como(1);
  PERFORM pg_temp.falla('el admin no la usa (tiene Finanzas)', 'SELECT * FROM public.mi_rendimiento(NULL, NULL)', 'mecánico activo');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.como(2);
  PERFORM pg_temp.falla('el cajero tampoco', 'SELECT * FROM public.mi_rendimiento(NULL, NULL)', 'mecánico activo');
  PERFORM pg_temp.fin();
  PERFORM pg_temp.t('anon no puede ejecutarla', NOT has_function_privilege('anon', 'public.mi_rendimiento(date,date)', 'EXECUTE'));
  PERFORM pg_temp.t('es de solo lectura (STABLE)', (SELECT provolatile FROM pg_proc WHERE oid = 'public.mi_rendimiento(date,date)'::regprocedure) = 's');
  PERFORM pg_temp.como(3);
  PERFORM pg_temp.falla('rango al revés', 'SELECT * FROM public.mi_rendimiento(''2026-12-10'', ''2026-12-01'')', 'al revés');
  PERFORM pg_temp.falla('rango de más de 400 días', 'SELECT * FROM public.mi_rendimiento(''2020-01-01'', ''2026-01-01'')', 'demasiado largo');
  PERFORM pg_temp.fin();
  SET LOCAL session_replication_role = replica; UPDATE public.perfiles SET activo = false WHERE id = pg_temp.uid(3); SET LOCAL session_replication_role = origin;
  PERFORM pg_temp.como(3);
  PERFORM pg_temp.falla('mecánico DESACTIVADO: ya no ve nada', 'SELECT * FROM public.mi_rendimiento(NULL, NULL)', 'mecánico activo');
  PERFORM pg_temp.fin();
  SET LOCAL session_replication_role = replica; UPDATE public.perfiles SET activo = true WHERE id = pg_temp.uid(3); SET LOCAL session_replication_role = origin;
END $$;
