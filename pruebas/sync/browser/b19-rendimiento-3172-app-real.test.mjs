// 3.17.2 · pedidos 17, 19, 20, 21 y 24 con la APP REAL (Taller y Mi Trabajo en Chromium) contra PostgREST/Postgres reales (cadena + 17d).
//   17: Mi Trabajo muestra «Mi rendimiento» (Hoy/Semana/Mes) con lo que hizo el mecánico, solo lectura, desde mi_rendimiento.
//   19/21: un trabajo rápido confirmado y la mano de obra de venta rápida van a «Taller»; el repuesto a «Negocio».
//   20: tocar «Taller» / «Negocio» abre la lista; su suma es el número del cuadro.
//   SYNC_NAVEGADORES=chromium node --test --test-concurrency=1 pruebas/sync/browser/b19-rendimiento-3172-app-real.test.mjs
import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { iniciarPila, PERFILES } from "./lib/pila.mjs";
import { abrirDispositivo, NAVEGADORES } from "./lib/dispositivo.mjs";

const NAVS = (process.env.SYNC_NAVEGADORES || "chromium").split(",").filter((n) => NAVEGADORES[n]);
const U = (k) => `00000000-0000-4000-9000-${String(k).padStart(12, "0")}`;
const INV = U(1901);
let pila;
before(async () => { pila = await iniciarPila(); });
after(async () => { await pila?.detener(); });
const uno = (q) => pila.sql(q);
// cada pila.sql es su propia sesión y cada sentencia su propia transacción: la identidad se fija para TODA la sesión (false)
const como = (rol, q) => uno(`select set_config('request.jwt.claim.sub', '${PERFILES[rol]}', false), set_config('request.jwt.claim.role', 'authenticated', false),
  set_config('request.jwt.claims', '{"sub":"${PERFILES[rol]}","role":"authenticated"}', false); ${q}`);

function sembrar() {
  pila.limpiar();
  uno(`insert into public.inventario (id, nombre, precio_venta, costo_compra) values ('${INV}', 'Filtro b19', 120, 60);
       insert into public.inventario_movimientos (inventario_id, tipo, cantidad) values ('${INV}', 'apertura', 10);
       insert into public.clientes (id, nombre) values ('${U(1902)}', 'Cliente b19');
       insert into public.motos (id, cliente_id, marca, modelo, placa) values ('${U(1903)}', '${U(1902)}', 'Honda', 'XR', 'HBB-19');
       insert into public.ordenes (id, cliente_id, moto_id, estado, falla, mecanico, mecanico_id, finalizada, finalizado_en, origen_trabajo) values
         ('${U(1904)}', '${U(1902)}', '${U(1903)}', 'entregado', 'ruido', 'Mec Uno', '${PERFILES.mecanico}', true, now(), 'taller');
       insert into public.orden_items (orden_id, nombre, cantidad, precio, tipo, inventario_id) values
         ('${U(1904)}', 'Cambio de clutch', 1, 400, 'mano_obra', null), ('${U(1904)}', 'Filtro b19', 1, 120, 'repuesto_inventario', '${INV}');`);
  // trabajo rápido del mecánico, confirmado por la caja (= venta a su nombre con renglón SIN tipo)
  como("mecanico", `select public.registrar_trabajo_rapido('${U(1911)}', '${U(1912)}', 'Ajuste de frenos', 250, 'efectivo', 'hbb-19')`);
  como("mecanico", `select public.registrar_trabajo_rapido('${U(1913)}', '${U(1914)}', 'Engrase de cadena', 100, 'efectivo')`);
  como("cajero", `select public.confirmar_trabajo_rapido('${U(1915)}', '${U(1912)}')`);
  // venta rápida de la caja SIN mecánico: mano de obra 150 + repuesto fuera de inventario 80
  como("cajero", `select public.registrar_venta_v2('${U(1921)}', null, null, 'efectivo', 1000, '[{"item_id":"${U(1922)}","nombre":"Lavado","cantidad":1,"precio":150,"tipo":"mano_obra"},{"item_id":"${U(1923)}","nombre":"Espejo de fuera","cantidad":1,"precio":80,"tipo":"repuesto_manual"}]'::jsonb, null, false, null, '${U(1924)}', null)`);
}

function entrar(d, rol) {
  return d.eval(async (a) => {
    window.__toasts = []; window.toast = (m) => window.__toasts.push(String(m));
    window.SupabaseCliente.sesion = () => ({ access_token: a.token });
    window.SupabaseCliente.estado = () => ({ activo: true, conSesion: true, usuario: a.rol + "@example.test" });
    window.SupabaseCliente.refrescarSesion = async () => ({ ok: true });
    const mec = a.rol === "mecanico";
    currentUser = { uid: a.id, nombre: mec ? "Mec Uno" : a.rol, rol: a.rol, origen: "supabase", activo: true, perfilId: mec ? a.id : null, user: null };
    await prepararModoNube({ rol: a.rol, origen: "supabase", activo: true, uid: a.id, perfilId: mec ? a.id : null });
    await syncMotor.pullTodo();
    return true;
  }, { token: pila.jwt(PERFILES[rol]), id: PERFILES[rol], rol }, { plazoMs: 60000 });
}

for (const nav of NAVS) {
  describe(`3.17.2 · rendimiento, Taller/Negocio · app real · ${nav}`, () => {
    const abiertos = [];
    after(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });
    const abrir = async (rol, producto) => {
      const d = await abrirDispositivo({ navegador: nav, nombre: `b19-${rol}-${nav}`, pagina: "index.html", real: true, producto: producto || null });
      abiertos.push(d); await entrar(d, rol); return d;
    };

    test("PEDIDOS 19/20/21 · admin: Taller suma orden + trabajo rápido + mano de obra de la caja; Negocio solo el repuesto; las listas cuadran", async () => {
      sembrar();
      const d = await abrir("admin");
      const r = await d.eval(async () => {
        const hoy = FechaNegocio.hoy();
        document.getElementById("finDesde").value = hoy; document.getElementById("finHasta").value = hoy;
        const p = await calcularProduccion(hoy, hoy);
        await renderRendimiento(hoy, hoy);
        const leer = async (area) => {
          document.querySelector(`#rendimientoResumen [data-area="${area}"]`).click();
          for (let i = 0; i < 40 && !document.getElementById("modalMecanicoTrabajo").classList.contains("active"); i++) await new Promise((x) => setTimeout(x, 50));
          const html = document.getElementById("mecTrabajoLista").innerHTML;
          const suma = [...html.matchAll(/<b style="white-space:nowrap;">L\.?\s?([\d,]+(?:\.\d+)?)<\/b>/g)].reduce((s, m) => s + Number(m[1].replace(/,/g, "")), 0);
          document.getElementById("btnCerrarMecTrabajo").click();
          return { suma, titulo: document.getElementById("mecTrabajoNombre").textContent, tieneTrabajo: /Trabajo rápido/.test(html), tieneEspejo: /Espejo de fuera/.test(html), tieneLavado: /Lavado/.test(html), tieneFiltro: /Filtro b19/.test(html) };
        };
        const mec = p.porMecanico.find((m) => m.nombre === "Mec Uno");
        return { taller: p.taller, negocio: p.negocio, mec: mec && [mec.completados, mec.manoObra, mec.producido], t: await leer("taller"), n: await leer("negocio") };
      }, null, { plazoMs: 60000 });
      assert.equal(r.taller, 400 + 250 + 150, "mano de obra de la orden 400 + trabajo rápido 250 + mano de obra de la caja 150");
      assert.equal(r.negocio, 120 + 80, "pedido 24: el filtro de la orden de taller + el repuesto de fuera");
      assert.deepEqual(r.mec, [2, 400 + 250, 520 + 250], "el trabajo rápido suma al mecánico; la venta sin mecánico no");
      assert.equal(r.t.suma, r.taller); assert.ok(r.t.tieneTrabajo && r.t.tieneLavado && !r.t.tieneEspejo && !r.t.tieneFiltro, JSON.stringify(r.t));
      assert.equal(r.n.suma, r.negocio); assert.ok(r.n.tieneEspejo && r.n.tieneFiltro && !r.n.tieneLavado, JSON.stringify(r.n));
    });

    test("PEDIDO 17 · Mi Trabajo: «Mi rendimiento» muestra lo suyo con cantidad y precio, sin repuestos y sin botones para cambiar nada", async () => {
      sembrar();
      const m = await abrir("mecanico", "mecanico");
      const r = await m.eval(async () => {
        showView("mi-trabajo"); await renderMiTrabajo();
        const caja = document.getElementById("miRendimientoBox");
        const filas = [...document.querySelectorAll("#miRendimiento [data-rend-fila]")].map((f) => f.textContent.replace(/\s+/g, " ").trim());
        const hoy = { total: document.querySelector("#miRendimiento [data-rend-total]")?.textContent, cant: document.querySelector("#miRendimiento [data-rend-cantidad]")?.textContent, filas,
          botones: document.querySelectorAll("#miRendimiento button, #miRendimiento input, #miRendimiento select").length, visible: caja.style.display !== "none" };
        document.querySelector('#miRendimientoPeriodo [data-periodo-rend="mes"]').click();
        for (let i = 0; i < 60 && !document.querySelector('#miRendimientoPeriodo [data-periodo-rend="mes"].active'); i++) await new Promise((x) => setTimeout(x, 50));
        await new Promise((x) => setTimeout(x, 600));
        return { hoy, mes: document.querySelector("#miRendimiento .eyebrow")?.textContent };
      }, null, { plazoMs: 60000 });
      assert.ok(r.hoy.visible);
      assert.equal(r.hoy.cant, "3 trabajos", JSON.stringify(r.hoy.filas));
      assert.match(r.hoy.total, /L 750/, "mano de obra 400 + trabajo rápido 250 + por confirmar 100");
      assert.ok(r.hoy.filas.some((f) => /Cambio de clutch/.test(f) && /Orden · HBB-19/.test(f)));
      assert.ok(r.hoy.filas.some((f) => /Engrase de cadena/.test(f) && /Por confirmar/.test(f)));
      assert.ok(!r.hoy.filas.some((f) => /Filtro|Lavado|Espejo/.test(f)), "sin repuestos ni trabajo de la caja sin mecánico");
      assert.equal(r.hoy.botones, 0, "solo para ver");
      assert.equal(r.mes, "Este mes");
    });

    test("PEDIDO 17 · sin red: se ve lo último que se trajo, con el aviso; nada se inventa", async () => {
      sembrar();
      const m = await abrir("mecanico", "mecanico");
      const r = await m.eval(async () => {
        showView("mi-trabajo"); periodoRendimiento = "hoy"; await renderMiRendimiento();
        forcedOffline = true; await renderMiRendimiento();
        const t = { total: document.querySelector("#miRendimiento [data-rend-total]")?.textContent, aviso: document.querySelector("#miRendimiento [data-rend-aviso]")?.textContent || "" };
        periodoRendimiento = "semana"; await renderMiRendimiento();
        const s = document.querySelector("#miRendimiento [data-rend-aviso]")?.textContent || "";
        forcedOffline = false; periodoRendimiento = "hoy";
        return { t, s };
      }, null, { plazoMs: 60000 });
      assert.match(r.t.total, /L 750/); assert.match(r.t.aviso, /Sin conexión/);
      assert.match(r.s, /se ve con conexión/, "un período que nunca se trajo no se inventa");
    });
  });
}
