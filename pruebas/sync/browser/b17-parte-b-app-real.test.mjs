// 3.17.0 · PARTE B · APP REAL · entrada de mercancía del cajero (index.html + app.js reales; Postgres + PostgREST reales con sync-17a).
//   · el cajero suma «＋ Entrada» SIN PIN y la nube refleja la suma tras sincronizar
//   · sin señal queda en la cola con el aviso honesto, y al volver la red la nube suma UNA vez (aunque se pierda la respuesta)
//   · el mecánico no ve el botón
//   · «✏️ Corregir orden cobrada» (reabrir_orden, con el PIN del propietario por el api-server REAL): aviso → motivo → PIN → renglones
//     editables → cobrar otra vez (contado: ingreso 500, reverso −500, ingreso 600; crédito: el viejo se anula y nace uno NUEVO).
//     Mecánico y orden anulada: sin botón. Sin red: dice que necesita conexión y no encola nada.
//   SYNC_NAVEGADORES=chromium node --test --test-concurrency=1 pruebas/sync/browser/b17-parte-b-app-real.test.mjs
import test, { describe, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { iniciarPila, PERFILES, CLAVE_CUENTA_PRUEBA } from "./lib/pila.mjs";
import { abrirDispositivo, NAVEGADORES } from "./lib/dispositivo.mjs";
import { iniciarApi, llamar, API_URL } from "./lib/api-local.mjs";

const NAVS = (process.env.SYNC_NAVEGADORES || "chromium,firefox").split(",").filter((n) => NAVEGADORES[n]);
const INV = "00000000-0000-4000-9000-000000001701";
let pila;
before(async () => { pila = await iniciarPila(); });
after(async () => { await pila?.detener(); });

const uno = (q) => pila.sql(q).trim();
function sembrar(cant) {
  pila.limpiar();
  pila.sql(`insert into public.inventario (id, nombre, precio_venta, costo_compra) values ('${INV}', 'Filtro 17B', 100, 60);
    insert into public.inventario_movimientos (inventario_id, tipo, cantidad) values ('${INV}', 'apertura', ${cant});`);
}
const existencia = () => Number(uno(`select cantidad from public.inventario where id = '${INV}'`));

let n = 0;
async function abrir(nav, rol, { apiUrl = "" } = {}) {
  const d = await abrirDispositivo({ navegador: nav, nombre: `17b-${rol}-${nav}-${++n}`, pagina: "index.html", real: true, apiUrl });
  await d.eval(async (a) => {
    window.__toasts = []; window.toast = (m) => window.__toasts.push(String(m));
    if (!window.__fetchReal) {
      window.__fetchReal = window.fetch.bind(window); window.__sinRed = false; window.__perderRespuestaDe = null;
      window.fetch = function (url, init) {
        const u = String(url && url.url ? url.url : url);
        const nube = u.indexOf(window.ENTIMOTORS_SUPABASE.url) === 0 || (!!window.ENTIMOTORS_SUPABASE.apiUrl && u.indexOf(window.ENTIMOTORS_SUPABASE.apiUrl) === 0);
        if (nube && window.__sinRed) return Promise.reject(new TypeError("Failed to fetch"));
        if (nube && window.__perderRespuestaDe && u.indexOf("/rpc/" + window.__perderRespuestaDe) > 0) {
          window.__perderRespuestaDe = null;
          return window.__fetchReal(url, init).then(function () { throw new TypeError("Failed to fetch"); });
        }
        return window.__fetchReal(url, init);
      };
    }
    window.SupabaseCliente.sesion = () => ({ access_token: a.token });
    window.SupabaseCliente.estado = () => ({ activo: true, conSesion: true, usuario: a.rol + "@example.test" });
    window.SupabaseCliente.refrescarSesion = async () => ({ ok: true });
    currentUser = { uid: a.id, nombre: a.rol, rol: a.rol, origen: "supabase", activo: true, perfilId: a.rol === "mecanico" ? a.id : null, user: null };
    await prepararModoNube({ rol: a.rol, origen: "supabase", activo: true, uid: a.id, perfilId: a.rol === "mecanico" ? a.id : null });
    await syncMotor.pullTodo();
    document.getElementById("shell").classList.add("active");
    window.__esperarCola = async (ms) => {
      const hasta = Date.now() + (ms || 15000);
      while (Date.now() < hasta) {
        const p = (await syncBd.outbox.todos()).filter((o) => o.estado === "pending" || o.estado === "syncing");
        if (!p.length) return true;
        await syncMotor.sincronizar(); await new Promise((r) => setTimeout(r, 200));
      }
      return false;
    };
    return true;
  }, { token: pila.jwt(PERFILES[rol]), id: PERFILES[rol], rol });
  return d;
}
/* Usa la pantalla REAL: abre el detalle, pulsa «＋ Entrada», escribe la cantidad y guarda. */
const darEntrada = (d, cantidad) => d.eval(async (a) => {
  window.__toasts = [];
  const rep = (await DB.getAll("inventario")).find((x) => x.uid === a.uid);
  await openRepuestoDetalle(rep.id);
  const visible = document.getElementById("btnEntradaStock").style.display !== "none";
  if (!visible) return { visible };
  document.getElementById("btnEntradaStock").click();
  await new Promise((r) => setTimeout(r, 100));
  document.getElementById("entradaCantidad").value = String(a.cantidad);
  document.getElementById("btnGuardarEntrada").click();
  for (let i = 0; i < 100 && !window.__toasts.length; i++) await new Promise((r) => setTimeout(r, 100));
  return { visible, toasts: window.__toasts.slice(), pin: document.getElementById("modalPinAutorizar").classList.contains("active"),
    cola: (await syncBd.outbox.todos()).length, local: (await DB.get("inventario", rep.id)).cantidad };
}, { uid: INV, cantidad });

for (const nav of NAVS) {
  describe(`3.17 · Parte B · entrada de mercancía del cajero · ${nav}`, () => {
    const abiertos = [];
    const abrirD = async (rol) => { const d = await abrir(nav, rol); abiertos.push(d); return d; };
    afterEach(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });
    after(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });

    test("el cajero suma 2 SIN PIN: la nube pasa de 6 a 8 y la pantalla dice 8; sin PIN abierto", async () => {
      sembrar(6);
      const d = await abrirD("cajero");
      const r = await darEntrada(d, 2);
      assert.equal(r.visible, true); assert.equal(r.pin, false, "no se pidió PIN");
      assert.deepEqual(r.toasts, ["Entrada registrada: quedan 8"]);
      assert.equal(existencia(), 8);
      assert.equal(r.local, 8, "lo que se ve es lo de la nube");
      assert.equal(uno(`select count(*) from public.inventario_movimientos where inventario_id = '${INV}' and tipo = 'entrada'`), "1");
    });

    test("sin señal: guarda con el aviso honesto; al volver la red la nube suma UNA vez (10 y no 12) aunque se pierda la respuesta", async () => {
      sembrar(8);
      const d = await abrirD("cajero");
      await d.eval(() => { window.__sinRed = true; forcedOffline = true; return true; });
      const r = await darEntrada(d, 2);
      assert.deepEqual(r.toasts, ["Entrada guardada: se sube cuando vuelva la señal"]);
      assert.equal(r.cola, 1, "queda en la cola"); assert.equal(r.local, 8, "sin la nube no se inventa la existencia");
      assert.equal(existencia(), 8, "sin red no llegó nada");
      const v = await d.eval(async (uid) => {
        window.__sinRed = false; forcedOffline = false; window.__perderRespuestaDe = "registrar_entrada_stock";
        const vacia = await window.__esperarCola(70000);
        await syncMotor.pullTodo();
        return { vacia, rechazos: (await syncBd.outbox.todos()).filter((o) => o.estado === "rejected").length,
          local: (await DB.getAll("inventario")).find((x) => x.uid === uid).cantidad };
      }, INV, { plazoMs: 90000 });
      assert.equal(v.vacia, true); assert.equal(v.rechazos, 0);
      assert.equal(existencia(), 10, "respuesta perdida + reintento = UNA entrada");
      assert.equal(v.local, 10);
      assert.equal(uno(`select count(*) from public.inventario_movimientos where inventario_id = '${INV}' and tipo = 'entrada'`), "1");
    });

    test("el costo cambia en la nube (la RPC) y baja con el pull", async () => {
      sembrar(1);
      const d = await abrirD("cajero");
      await d.eval(async (uid) => {
        const rep = (await DB.getAll("inventario")).find((x) => x.uid === uid);
        await abrirEntrada(rep.id, 3);
        document.getElementById("entradaCosto").value = "75";
        document.getElementById("btnGuardarEntrada").click();
        for (let i = 0; i < 100 && !(await window.__esperarCola(1)); i++) await new Promise((r) => setTimeout(r, 100));
        await new Promise((r) => setTimeout(r, 1500));
        await syncMotor.pullTodo();
        return true;
      }, INV);
      assert.equal(existencia(), 4);
      assert.equal(uno(`select costo_compra from public.inventario where id = '${INV}'`), "75.00");
      assert.equal(await d.eval(async (uid) => (await DB.getAll("inventario")).find((x) => x.uid === uid).costoCompra, INV), 75);
    });

    test("el mecánico no ve «＋ Entrada»", async () => {
      sembrar(6);
      const d = await abrirD("mecanico");
      const r = await d.eval(async () => ({ puede: puedeDarEntrada(), boton: document.getElementById("btnEntradaStock").style.display }));
      assert.equal(r.puede, false);
    });
  });
}

/* ---------------- «Corregir orden cobrada» ---------------- */
const PIN = "582916";
const U = (k) => `00000000-0000-4000-9000-${String(k).padStart(12, "0")}`;
/* Orden ENTREGADA sin cobrar, con un renglón de mano de obra de L 500 (como la deja el taller antes de cobrar). */
function sembrarOrden(k, { cobradaSql = "" } = {}) {
  pila.limpiar();
  pila.sql(`insert into public.clientes (id, nombre, telefono) values ('${U(17200 + k)}', 'Cliente 17B ${k}', '9999017${k}');
    insert into public.motos (id, cliente_id, marca, modelo, placa) values ('${U(17300 + k)}', '${U(17200 + k)}', 'Honda', 'XR150', 'R17-${k}');
    insert into public.ordenes (id, cliente_id, moto_id, estado, falla, entregado_en) values ('${U(17100 + k)}', '${U(17200 + k)}', '${U(17300 + k)}', 'entregado', 'prueba reabrir ${k}', now() - interval '5 minutes');
    insert into public.orden_items (orden_id, nombre, cantidad, precio, tipo) values ('${U(17100 + k)}', 'Reparación de motor', 1, 500, 'mano_obra');
    ${cobradaSql}`);
  return U(17100 + k);
}
/* Ayudantes de la pantalla REAL de la orden (detalle, renglones, cobro y los modales de aviso/motivo/PIN). */
const ayudantes = (d) => d.eval(() => {
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__esperar = async (f, ms = 15000) => { const h = Date.now() + ms; while (Date.now() < h) { if (await f()) return true; await dormir(40); } return false; };
  const activo = (id) => document.getElementById(id).classList.contains("active");
  window.__abrirOrden = async (uid) => {
    await syncMotor.pullTodo();
    const o = (await DB.getAll("ordenes")).find((x) => x.uid === uid);
    await openOrder(o.id);
    return o.id;
  };
  window.__vistaOrden = () => {
    const b = document.getElementById("btnCorregirOrden"), av = document.getElementById("btnAvanzar");
    return { corregir: b ? b.style.display !== "none" : false, corregirTexto: b ? b.textContent.trim() : null,
      avanzar: av.style.display !== "none" ? av.textContent.trim() : null,
      pista: document.getElementById("stageContent").textContent.includes("usa «✏️ Corregir orden cobrada»"),
      editar: document.querySelectorAll("#itemsBody [data-editar]").length, quitar: document.querySelectorAll("#itemsBody [data-quitar]").length };
  };
  /* Cobra con el botón REAL «Finalizar trabajo» (tipo = contado | credito). */
  window.__cobrar = async (id, tipo) => {
    window.__toasts = [];
    const o = await updateOrder(id, (x) => { x.tipoCobro = tipo; x.abonoInicial = 0; });
    await openOrder(o.id);
    document.getElementById("btnAvanzar").click();
    await __esperar(() => window.__toasts.some((t) => /finalizado|No se finalizó/.test(t)), 20000);
    await syncMotor.pullTodo(); await openOrder(id);
    return window.__toasts.slice();
  };
  /* «✏️ Corregir orden cobrada»: aviso (lo devuelve) → motivo → PIN; espera el toast final. */
  window.__corregir = async (motivo, pin) => {
    window.__toasts = [];
    document.getElementById("btnCorregirOrden").click();
    if (!(await __esperar(() => activo("modalConfirm"), 6000))) return { sinAviso: true, toasts: window.__toasts.slice() };
    const aviso = document.getElementById("confirmMensaje").textContent;
    document.getElementById("btnConfirmAceptar").click();
    if (!(await __esperar(() => activo("modalPrompt"), 6000))) return { aviso, sinMotivo: true };
    document.getElementById("promptInput").value = motivo;
    document.getElementById("btnPromptAceptar").click();
    if (!(await __esperar(() => activo("modalPinAutorizar"), 10000))) return { aviso, sinPin: true, toasts: window.__toasts.slice() };
    const pinMsg = document.getElementById("pinAutorizarMsg").textContent;
    document.getElementById("pinAutorizarInput").value = pin;
    document.getElementById("btnPinAutorizarOk").click();
    await __esperar(() => window.__toasts.length, 20000);
    await dormir(300);
    return { aviso, pinMsg, toasts: window.__toasts.slice() };
  };
  /* Edita el precio del primer renglón con el modal REAL. */
  window.__editarPrecio = async (precio) => {
    window.__toasts = [];
    document.querySelector("#itemsBody [data-editar]").click();
    await __esperar(() => activo("modalItem"), 6000);
    const p = document.getElementById("itemPrecio"); p.value = String(precio); p.dispatchEvent(new Event("input"));
    document.getElementById("btnGuardarItem").click();
    await __esperar(() => !activo("modalItem"), 15000);
    await dormir(300);
    return window.__toasts.slice();
  };
  return true;
});
/* El dinero de la orden en la nube, en orden: ingresos de la orden y sus compensaciones (las compensaciones no llevan orden_id). */
const dineroOrden = (o) => uno(`select string_agg(tipo || ':' || monto::int, ',' order by creado_en, id) from public.caja_movimientos
  where orden_id = '${o}' or reverso_de in (select id from public.caja_movimientos where orden_id = '${o}')`);

for (const nav of NAVS) {
  describe(`3.17 · Parte B · corregir una orden cobrada · ${nav}`, () => {
    let api; const abiertos = [];
    const abrirD = async (rol) => { const d = await abrir(nav, rol, { apiUrl: API_URL }); abiertos.push(d); await ayudantes(d); return d; };
    // el CORS selectivo del backend real exige el origen exacto del dispositivo: se reinicia con ese origen
    async function apiPara(d) {
      await api?.detener(); api = await iniciarApi(pila, { origenes: [d.origen] });
      await llamar(pila, api, "POST", "/api/admin/pin/desbloquear", { sub: PERFILES.admin, cuerpo: { clave_cuenta: CLAVE_CUENTA_PRUEBA } });
    }
    before(async () => {
      api = await iniciarApi(pila, { origenes: [] });
      pila.sql("set session_replication_role = replica; truncate public.admin_pin, public.admin_pin_intentos; reset session_replication_role;", { tolerar: true });
      const r = await llamar(pila, api, "PUT", "/api/admin/pin", { sub: PERFILES.admin, cuerpo: { pin_nuevo: PIN, clave_cuenta: CLAVE_CUENTA_PRUEBA } });
      assert.equal(r.status, 200, JSON.stringify(r.datos));
    });
    afterEach(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });
    after(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); await api?.detener(); });

    test("ADMIN, contado de L 500: aviso → motivo → PIN → renglones editables y «Finalizar trabajo»; a L 600 y cobrar → ingreso 500, reverso −500, ingreso 600", async () => {
      const O = sembrarOrden(1);
      const d = await abrirD("admin"); await apiPara(d);
      const id = await d.eval((uid) => __abrirOrden(uid), O);
      assert.ok((await d.eval((i) => __cobrar(i, "contado"), id)).some((t) => /Trabajo finalizado · total L\. 500\.00/.test(t)));
      assert.equal(uno(`select finalizada from public.ordenes where id = '${O}'`), "t");
      const antes = await d.eval(() => __vistaOrden());
      assert.equal(antes.corregir, true, "la orden cobrada ofrece corregirla"); assert.equal(antes.corregirTexto, "✏️ Corregir orden cobrada");
      assert.equal(antes.editar, 0, "cobrada: renglones en solo lectura"); assert.equal(antes.avanzar, null);
      assert.equal(antes.pista, true, "la pista de solo lectura nombra el botón");

      const r = await d.eval((a) => __corregir(a.motivo, a.pin), { motivo: "El cliente pidió otro repuesto", pin: PIN }, { plazoMs: 60000 });
      assert.equal(r.aviso, "Se deshace el cobro de L. 500.00 (la caja lo compensa). Corriges los renglones y la vuelves a cobrar. Necesita el PIN del propietario.");
      assert.match(r.pinMsg, /Corregir una orden cobrada/);
      assert.deepEqual(r.toasts, ["Orden reabierta: corrígela y vuelve a cobrarla"]);
      assert.equal(uno(`select finalizada || '|' || reaperturas || '|' || estado from public.ordenes where id = '${O}'`), "false|1|entregado");
      assert.equal(uno(`select count(*) || '|' || bool_and(autorizado_por = '${PERFILES.admin}') from public.reversos where tipo = 'orden' and registro_id = '${O}'`), "1|true");
      const tras = await d.eval(() => __vistaOrden());
      assert.equal(tras.corregir, false); assert.equal(tras.avanzar, "Finalizar trabajo y guardar registro");
      assert.equal(tras.editar, 1, "renglón con ✎"); assert.equal(tras.quitar, 1, "renglón con 🗑");

      await d.eval(() => __editarPrecio(600), null, { plazoMs: 30000 });
      assert.equal(uno(`select precio::int from public.orden_items where orden_id = '${O}'`), "600");
      assert.ok((await d.eval((i) => __cobrar(i, "contado"), id)).some((t) => /Trabajo finalizado · total L\. 600\.00/.test(t)));
      assert.equal(uno(`select finalizada from public.ordenes where id = '${O}'`), "t");
      assert.equal(dineroOrden(O), "ingreso:500,egreso:500,ingreso:600", "el cobro viejo queda compensado y el nuevo entra una vez");
      // Finanzas (la tabla REAL de movimientos) muestra los tres
      const filas = await d.eval(async () => {
        showView("finanzas"); document.getElementById("finDesde").value = "2000-01-01"; document.getElementById("finHasta").value = "2100-01-01";
        await renderFinanzas();
        return [...document.querySelectorAll("#movimientosBody tr[data-mov-id]")].map((tr) => { const td = tr.querySelectorAll("td"); return td[1].textContent.trim() + " " + td[5].textContent.trim(); }).sort();
      });
      assert.deepEqual(filas, ["Egreso L. 500.00", "Ingreso L. 500.00", "Ingreso L. 600.00"]);
      assert.equal(uno(`select public.verificar_invariantes()::text || '|' || public.finanzas_invariantes()::text`), "[]|[]");
    });

    test("CAJERO, orden a crédito: el aviso dice que el crédito se anula; al volver a cobrar nace un crédito NUEVO (y la orden apunta a él)", async () => {
      const O = sembrarOrden(2);
      const d = await abrirD("cajero"); await apiPara(d);
      const id = await d.eval((uid) => __abrirOrden(uid), O);
      assert.ok((await d.eval((i) => __cobrar(i, "credito"), id)).some((t) => /Trabajo finalizado · total L\. 500\.00 al crédito/.test(t)));
      const viejo = uno(`select credito_id from public.ordenes where id = '${O}'`);
      assert.match(viejo, /^[0-9a-f-]{36}$/);
      const r = await d.eval((a) => __corregir(a.motivo, a.pin), { motivo: "Crédito mal registrado", pin: PIN }, { plazoMs: 60000 });
      assert.match(r.aviso, /el crédito de L\. 500\.00 se anula/);
      assert.match(r.aviso, /Necesita el PIN del propietario\.$/);
      assert.deepEqual(r.toasts, ["Orden reabierta: corrígela y vuelve a cobrarla"]);
      assert.equal(uno(`select anulado from public.creditos where id = '${viejo}'`), "t");
      assert.equal(uno(`select coalesce(credito_id::text, 'null') from public.ordenes where id = '${O}'`), "null");
      assert.equal(await d.eval(async (i) => (await DB.get("ordenes", i)).creditoId ?? null, id), null, "la copia local suelta el crédito anulado");

      assert.ok((await d.eval((i) => __cobrar(i, "credito"), id)).some((t) => /al crédito/.test(t)));
      const nuevo = uno(`select credito_id from public.ordenes where id = '${O}'`);
      assert.match(nuevo, /^[0-9a-f-]{36}$/); assert.notEqual(nuevo, viejo, "crédito nuevo, nunca el id del anulado");
      assert.equal(uno(`select count(*) || '|' || count(*) filter (where anulado) from public.creditos where orden_id = '${O}'`), "2|1");
      const local = await d.eval(async (a) => {
        const o = await DB.get("ordenes", a.id);
        const c = o.creditoId != null ? await DB.get("creditos", o.creditoId) : null;
        return c ? c.uid : null;
      }, { id });
      assert.equal(local, nuevo, "la orden local apunta al crédito nuevo");
      assert.equal(uno(`select public.verificar_invariantes()::text || '|' || public.finanzas_invariantes()::text`), "[]|[]");
    });

    test("sin botón para el mecánico ni en una orden anulada", async () => {
      const cobrada = `insert into public.caja_movimientos (tipo, categoria, monto, metodo_pago, descripcion, orden_id, occurred_at) values ('ingreso', 'Servicio taller', 500, 'efectivo', 'Orden 17B', '${U(17103)}', now() - interval '4 minutes');`;
      const O = sembrarOrden(3, { cobradaSql: `set session_replication_role = replica;
        update public.ordenes set finalizada = true, finalizado_en = now() - interval '4 minutes', tipo_cobro = 'contado', anulada = true, anulada_en = now() where id = '${U(17103)}';
        ${cobrada} reset session_replication_role;` });
      const a = await abrirD("admin");
      await a.eval((uid) => __abrirOrden(uid), O);
      assert.equal((await a.eval(() => __vistaOrden())).corregir, false, "orden anulada: sin botón");
      const m = await abrirD("mecanico");
      const v = await m.eval(() => { updateActionBar({ id: 1, estado: "entregado", finalizada: true, anulada: false, uid: "x", items: [] });
        return { boton: document.getElementById("btnCorregirOrden").style.display, puede: puedeCorregirOrdenCobrada({ finalizada: true, anulada: false, uid: "x" }) }; });
      assert.equal(v.boton, "none"); assert.equal(v.puede, false);
    });

    test("sin red: el botón dice que necesita conexión, no pide motivo ni PIN y no encola nada", async () => {
      const O = sembrarOrden(4, { cobradaSql: `set session_replication_role = replica;
        update public.ordenes set finalizada = true, finalizado_en = now() - interval '4 minutes', tipo_cobro = 'contado' where id = '${U(17104)}';
        insert into public.caja_movimientos (tipo, categoria, monto, metodo_pago, descripcion, orden_id, occurred_at) values ('ingreso', 'Servicio taller', 500, 'efectivo', 'Orden 17B', '${U(17104)}', now() - interval '4 minutes');
        reset session_replication_role;` });
      const d = await abrirD("admin");
      await d.eval((uid) => __abrirOrden(uid), O);
      assert.equal((await d.eval(() => __vistaOrden())).corregir, true);
      const r = await d.eval(async () => {
        window.__sinRed = true; forcedOffline = true; window.__toasts = [];
        document.getElementById("btnCorregirOrden").click();
        await new Promise((x) => setTimeout(x, 800));
        const act = (i) => document.getElementById(i).classList.contains("active");
        return { toasts: window.__toasts.slice(), modales: ["modalConfirm", "modalPrompt", "modalPinAutorizar"].filter(act), cola: (await syncBd.outbox.todos()).length };
      });
      assert.equal(r.toasts.length, 1); assert.match(r.toasts[0], /necesita conexión/);
      assert.deepEqual(r.modales, []); assert.equal(r.cola, 0, "no se encola");
      assert.equal(uno(`select finalizada || '|' || reaperturas from public.ordenes where id = '${O}'`), "true|0");
    });
  });
}
