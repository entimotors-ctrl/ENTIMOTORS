// 3.17.0 · PARTE B · APP REAL · entrada de mercancía del cajero (index.html + app.js reales; Postgres + PostgREST reales con sync-17a).
//   · el cajero suma «＋ Entrada» SIN PIN y la nube refleja la suma tras sincronizar
//   · sin señal queda en la cola con el aviso honesto, y al volver la red la nube suma UNA vez (aunque se pierda la respuesta)
//   · el mecánico no ve el botón
//   · «✏️ Corregir orden cobrada» (reabrir_orden, con el PIN del propietario por el api-server REAL): aviso → motivo → PIN → renglones
//     editables → cobrar otra vez (contado: ingreso 500, reverso −500, ingreso 600; crédito: el viejo se anula y nace uno NUEVO).
//     Mecánico y orden anulada: sin botón. Sin red: dice que necesita conexión y no encola nada.
//   · Mi Trabajo (build de mecánicos): «＋ Trabajo rápido» → «Por confirmar»; sin red queda en la cola y sube UNA vez; el dueño confirma o
//     rechaza (RPC reales como admin) y la lista lo refleja; el mecánico solo ve los suyos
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
    ${cant ? `insert into public.inventario_movimientos (inventario_id, tipo, cantidad) values ('${INV}', 'apertura', ${cant});` : ""}`);
}
const existencia = () => Number(uno(`select cantidad from public.inventario where id = '${INV}'`));

let n = 0;
async function abrir(nav, rol, { apiUrl = "", producto = null } = {}) {
  const d = await abrirDispositivo({ navegador: nav, nombre: `17b-${rol}-${nav}-${++n}`, pagina: "index.html", real: true, apiUrl, producto });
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

    test("sin señal la entrada se ve como «+2 pendiente» (lista, detalle y TPV) y se puede vender; al enviarse la cola la marca se va y queda lo de la nube", async () => {
      sembrar(0);
      const d = await abrirD("cajero");
      await d.eval(() => { window.__sinRed = true; forcedOffline = true; return true; });
      const r = await darEntrada(d, 2);
      assert.deepEqual(r.toasts, ["Entrada guardada: se sube cuando vuelva la señal"]);
      assert.equal(r.local, 0, "la existencia local nunca la suma el cliente");
      const vista = () => d.eval(async (uid) => {
        const t = (e) => (e ? e.textContent.replace(/\s+/g, " ").trim() : null);
        const rep = (await DB.getAll("inventario")).find((x) => x.uid === uid);
        showView("inventario"); await renderInventario();
        const fila = document.querySelector(`#inventarioBody tr[data-id="${rep.id}"] td.num`);
        await openRepuestoDetalle(rep.id);
        const detalle = t(document.getElementById("repDetalleCantidad"));
        document.getElementById("modalRepuestoDetalle").classList.remove("active");
        return { fila: t(fila), detalle, local: rep.cantidad, marcas: document.querySelectorAll("#inventarioBody [data-entrada-pendiente]").length };
      }, INV);
      const off = await vista();
      assert.deepEqual(off, { fila: "0 +2 pendiente", detalle: "0 +2 pendiente", local: 0, marcas: 1 });
      const tpv = await d.eval(async (uid) => {
        window.__toasts = [];
        const rep = (await DB.getAll("inventario")).find((x) => x.uid === uid);
        showView("pos"); await renderPOS();
        const b = document.querySelector(`#posGrid .pos-prod[data-id="${rep.id}"]`);
        const antes = { deshabilitado: b.disabled, st: b.querySelector(".st").textContent.replace(/\s+/g, " ").trim() };
        for (let i = 0; i < 3; i++) { await agregarAlCarritoPOS(rep.id); }
        const carrito = posCarrito.map((it) => it.cantidad);
        posCarrito = []; renderPosCarrito();
        return { ...antes, carrito, toasts: window.__toasts.slice() };
      }, INV);
      assert.equal(tpv.deshabilitado, false, "con la entrada pendiente el producto se puede vender");
      assert.equal(tpv.st, "0 en stock +2 pendiente");
      assert.deepEqual(tpv.carrito, [2], "se cuentan las 2 que llegaron");
      assert.deepEqual(tpv.toasts, ['Solo hay 2 en stock de "Filtro 17B"']);
      // solo se ENVÍA la cola (flush, sin la descarga correctiva de sincronizar): lo que baja la existencia es el aviso rpc-ok
      const v = await d.eval(async () => {
        window.__sinRed = false; forcedOffline = false;
        showView("inventario"); await renderInventario();
        const hasta = Date.now() + 70000;
        let vacia = false;
        while (Date.now() < hasta && !vacia) {
          await syncMotor.flush();
          vacia = !(await syncBd.outbox.todos()).some((o) => o.estado === "pending" || o.estado === "syncing");
          if (!vacia) await new Promise((r) => setTimeout(r, 300));
        }
        return { vacia, rechazos: (await syncBd.outbox.todos()).filter((o) => o.estado === "rejected").length };
      }, null, { plazoMs: 90000 });
      assert.equal(v.vacia, true); assert.equal(v.rechazos, 0);
      assert.equal(existencia(), 2);
      assert.ok(await d.eval(async (uid) => {
        for (let i = 0; i < 80; i++) {
          const rep = (await DB.getAll("inventario")).find((x) => x.uid === uid);
          const fila = document.querySelector(`#inventarioBody tr[data-id="${rep.id}"] td.num`);
          if (rep.cantidad === 2 && fila && fila.textContent.trim() === "2" && !document.querySelector("#inventarioBody [data-entrada-pendiente]")) return true;
          await new Promise((r) => setTimeout(r, 100));
        }
        return false;
      }, INV, { plazoMs: 20000 }), "la pantalla se pone al día sola: sin marca y con la existencia de la nube");
      assert.deepEqual(await vista(), { fila: "2", detalle: "2", local: 2, marcas: 0 });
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
    if (await __esperar(() => activo("modalConfirm"), 6000)) document.getElementById("btnConfirmAceptar").click();   // 3.17.1: confirma el monto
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
      assert.equal(tras.corregir, false); assert.match(tras.avanzar, /^Cobrar L.* de contado y finalizar$/);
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

/* ---------- Mi Trabajo · «＋ Trabajo rápido» (build de mecánicos) ---------- */
const decidir = async (rpc, cuerpo) => {
  const r = await fetch(`${pila.REST_URL}/rest/v1/rpc/${rpc}`, { method: "POST", headers: { apikey: "a", Authorization: "Bearer " + pila.jwt(PERFILES.admin), "Content-Type": "application/json" },
    body: JSON.stringify({ p_op: crypto.randomUUID(), ...cuerpo }) });
  assert.equal(r.status, 200, await r.clone().text());
};
const anotar = (d, { descripcion, precio, metodo = "efectivo", placa = "" }) => d.eval(async (a) => {
  window.__toasts = [];
  await renderMiTrabajo();
  const visible = document.getElementById("miTrabajoRapidoBox").style.display !== "none";
  document.getElementById("btnTrabajoRapido").click();
  await new Promise((r) => setTimeout(r, 100));
  document.getElementById("trabajoRapidoDescripcion").value = a.descripcion;
  document.getElementById("trabajoRapidoPrecio").value = a.precio;
  document.getElementById("trabajoRapidoPlaca").value = a.placa;
  document.querySelector(`#trabajoRapidoMetodo [data-metodo="${a.metodo}"]`).click();
  document.getElementById("btnGuardarTrabajoRapido").click();
  for (let i = 0; i < 100 && !window.__toasts.length && !document.getElementById("trabajoRapidoError").textContent; i++) await new Promise((r) => setTimeout(r, 100));
  return { visible, error: document.getElementById("trabajoRapidoError").textContent, toasts: window.__toasts.slice() };
}, { descripcion, precio, metodo, placa });
const filasMT = (d) => d.eval(async () => { await renderMiTrabajo(); return [...document.querySelectorAll("#miTrabajoRapidos [data-trabajo-rapido]")].map((e) => e.innerText.replace(/\s+/g, " ").trim()); });

for (const nav of NAVS) {
  describe(`3.17 · Parte B · Mi Trabajo · trabajo rápido · ${nav}`, () => {
    const abiertos = [];
    const abrirM = async (rol = "mecanico") => { const d = await abrir(nav, rol, { producto: "mecanico" }); abiertos.push(d); return d; };
    afterEach(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });
    after(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });

    test("«Cambio de aceite · L 250 · Por confirmar»; la nube lo tiene; confirmado → «Recibido por el dueño»; otro rechazado → «No recibido: motivo» (con texto escapado)", async () => {
      pila.limpiar();
      const d = await abrirM();
      const r = await anotar(d, { descripcion: "Cambio de aceite", precio: "250" });
      assert.equal(r.visible, true); assert.equal(r.error, "");
      assert.match((await filasMT(d))[0], /^Cambio de aceite · L 250 · Por confirmar · pendiente de envío Efectivo$|^Cambio de aceite · L 250 · Por confirmar Efectivo$/);
      assert.ok(await d.eval(() => window.__esperarCola(20000)));
      assert.equal(uno("select descripcion || '|' || precio || '|' || metodo_pago || '|' || coalesce(placa, 'NULL') || '|' || estado || '|' || mecanico_id from public.trabajos_rapidos"), `Cambio de aceite|250.00|efectivo|NULL|por_confirmar|${PERFILES.mecanico}`);
      const id = uno("select id from public.trabajos_rapidos");
      await d.eval(() => syncMotor.pull("trabajos_rapidos"));
      assert.equal((await d.eval(() => syncBd.datos.todos("trabajos_rapidos"))).length, 1, "la copia del servidor reemplaza a la provisional");
      assert.match((await filasMT(d))[0], /^Cambio de aceite · L 250 · Por confirmar Efectivo$/);
      await decidir("confirmar_trabajo_rapido", { p_id: id });
      await d.eval(() => syncMotor.pull("trabajos_rapidos"));
      assert.match((await filasMT(d))[0], /^Cambio de aceite · L 250 · Recibido por el dueño Efectivo$/);
      const x = await anotar(d, { descripcion: "<b>Frenos</b>", precio: "100", metodo: "transferencia", placa: "abc123" });
      assert.equal(x.error, "");
      assert.ok(await d.eval(() => window.__esperarCola(20000)));
      const id2 = uno("select id from public.trabajos_rapidos where estado = 'por_confirmar'");
      await decidir("rechazar_trabajo_rapido", { p_id: id2, p_motivo: "<i>No llegó</i>" });
      await d.eval(() => syncMotor.pull("trabajos_rapidos"));
      const f = await filasMT(d);
      assert.ok(f.some((t) => /^<b>Frenos<\/b> · L 100 · No recibido: <i>No llegó<\/i> Transferencia · placa ABC123$/.test(t)), JSON.stringify(f));
      assert.equal(await d.eval(() => document.querySelectorAll("#miTrabajoRapidos b b, #miTrabajoRapidos i").length), 0, "nada se interpretó como HTML");
    });

    test("una base local v1 (3.16) sube a v2 sin perder nada: conserva sus datos y gana el almacén trabajos_rapidos", async () => {
      const d = await abrirM();
      const r = await d.eval(async () => {
        const nombre = "v1_" + Date.now();
        await new Promise((ok, mal) => {
          const q = indexedDB.open(nombre, 1);
          q.onupgradeneeded = () => {
            const db = q.result; db.createObjectStore("meta", { keyPath: "k" });
            for (const e of ["clientes", "ordenes", "auditoria"]) db.createObjectStore(e, { keyPath: "id", autoIncrement: true }).createIndex("by_uid", "uid", { unique: true });
          };
          q.onsuccess = () => { const t = q.result.transaction(["clientes"], "readwrite"); t.objectStore("clientes").add({ uid: "u-1", nombre: "Ana" }); t.oncomplete = () => { q.result.close(); ok(); }; };
          q.onerror = () => mal(q.error);
        });
        const bd = await SyncDB.abrir({ nombre });
        const clientes = await bd.datos.todos("clientes");
        await bd.transaccion(["trabajos_rapidos"], "readwrite", (t) => t.put("trabajos_rapidos", { uid: "t-1", descripcion: "x" }));
        const n = (await bd.datos.todos("trabajos_rapidos")).length;
        return { clientes: clientes.map((c) => c.nombre), n };
      });
      assert.deepEqual(r.clientes, ["Ana"]); assert.equal(r.n, 1);
    });

    test("validación: sin descripción o sin precio no guarda nada ni encola; precio 0 también falla", async () => {
      pila.limpiar();
      const d = await abrirM();
      for (const c of [{ descripcion: "", precio: "50" }, { descripcion: "Ajuste", precio: "" }, { descripcion: "Ajuste", precio: "0" }]) {
        const r = await anotar(d, c);
        assert.notEqual(r.error, "", JSON.stringify(c));
      }
      assert.equal(await d.eval(async () => (await syncBd.outbox.todos()).length), 0);
      assert.equal(uno("select count(*) from public.trabajos_rapidos"), "0");
    });

    test("sin señal queda en la cola «pendiente de envío»; al volver la red sube UNA vez aunque se pierda la respuesta", async () => {
      pila.limpiar();
      const d = await abrirM();
      await d.eval(() => { window.__sinRed = true; forcedOffline = true; return true; });
      const r = await anotar(d, { descripcion: "Ajuste de cadena", precio: "80" });
      assert.match(r.toasts[0], /Sin conexión/);
      assert.match((await filasMT(d))[0], /^Ajuste de cadena · L 80 · Por confirmar · pendiente de envío Efectivo$/);
      assert.equal(uno("select count(*) from public.trabajos_rapidos"), "0");
      const v = await d.eval(async () => {
        window.__sinRed = false; forcedOffline = false; window.__perderRespuestaDe = "registrar_trabajo_rapido";
        const vacia = await window.__esperarCola(70000);
        await syncMotor.pull("trabajos_rapidos");
        return { vacia, rechazos: (await syncBd.outbox.todos()).filter((o) => o.estado === "rejected").length, filas: (await syncBd.datos.todos("trabajos_rapidos")).length };
      }, null, { plazoMs: 90000 });
      assert.equal(v.vacia, true); assert.equal(v.rechazos, 0); assert.equal(v.filas, 1);
      assert.equal(uno("select count(*) from public.trabajos_rapidos"), "1", "respuesta perdida + reintento = UN trabajo");
      assert.match((await filasMT(d))[0], /^Ajuste de cadena · L 80 · Por confirmar Efectivo$/);
    });

    test("el mecánico solo baja los suyos (RLS) y el cajero baja todos por el mismo almacén", async () => {
      pila.limpiar();
      pila.sql(`insert into public.trabajos_rapidos (id, mecanico_id, mecanico_nombre, descripcion, precio, metodo_pago, occurred_at)
        values ('00000000-0000-4000-9000-000000001799', '${PERFILES.mecanico2}', 'Mec Dos', 'Trabajo de Dos', 10, 'efectivo', now());`);
      const a = await abrirM();
      await anotar(a, { descripcion: "Trabajo de Uno", precio: "10" });
      assert.ok(await a.eval(() => window.__esperarCola(20000)));
      await a.eval(() => syncMotor.pullTodo());
      assert.equal(await a.eval(async () => (await syncBd.datos.todos("trabajos_rapidos")).length), 1, "no baja el del otro mecánico");
      assert.match((await filasMT(a))[0], /^Trabajo de Uno/);
      const c = await abrir(nav, "cajero"); abiertos.push(c);
      assert.equal(await c.eval(async () => { await syncMotor.pull("trabajos_rapidos"); return (await syncBd.datos.todos("trabajos_rapidos")).length; }), 2);
    });
  });
}

/* ---------- Taller · Finanzas: «Por confirmar», «Trabajos rápidos por mecánico» y mecánico en «Cobrar servicio» ---------- */
const sembrarTrabajo = (id, { mec = PERFILES.mecanico, nombre = "Mec Uno", descripcion, precio, metodo = "efectivo", placa = null }) =>
  pila.sql(`insert into public.trabajos_rapidos (id, mecanico_id, mecanico_nombre, descripcion, precio, metodo_pago, placa, occurred_at)
    values ('${id}', '${mec}', '${nombre}', $d$${descripcion}$d$, ${precio}, '${metodo}', ${placa ? `'${placa}'` : "null"}, now() - interval '5 minutes');`);
const TRB = (k) => `00000000-0000-4000-9000-0000000017${String(k).padStart(2, "0")}`;
const vistaFin = (d) => d.eval(async () => {
  showView("finanzas"); await renderFinanzas();
  const txt = (e) => (e ? e.textContent.replace(/\s+/g, " ").trim() : null);
  return {
    box: document.getElementById("finTrabajosBox").style.display, boxRes: document.getElementById("finTrabajosResumenBox").style.display,
    filas: [...document.querySelectorAll("#finTrabajosPorConfirmar [data-trabajo-texto]")].map(txt),
    botones: [...document.querySelectorAll("#finTrabajosPorConfirmar [data-recibi], #finTrabajosPorConfirmar [data-no-recibi]")].map(txt),
    resumen: [...document.querySelectorAll("#finTrabajosResumen [data-resumen-mecanico]")].map((e) => [txt(e.querySelector("[data-resumen-linea]")), txt(e.querySelector("[data-resumen-pendiente]"))]),
    aviso: txt(document.querySelector("#finTrabajosResumen [data-resumen-aviso]")),
  };
});
const esperarEn = (d, fnTexto, ms = 20000) => d.eval(async (a) => {
  const fn = new Function("return (" + a.f + ")()");
  for (let i = 0; i < a.ms / 100; i++) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 100)); }
  return false;
}, { f: fnTexto.toString(), ms }, { plazoMs: ms + 10000 });
const resumenPeriodo = (d, periodo) => d.eval(async (p) => {
  document.querySelector(`#finTrabajosPeriodo [data-periodo-trabajos="${p}"]`).click();
  await renderResumenTrabajos();
  const txt = (e) => (e ? e.textContent.replace(/\s+/g, " ").trim() : null);
  return { activo: document.querySelector("#finTrabajosPeriodo .cat-chip.active")?.dataset.periodoTrabajos,
    filas: [...document.querySelectorAll("#finTrabajosResumen [data-resumen-mecanico]")].map((e) => [txt(e.querySelector("[data-resumen-linea]")), txt(e.querySelector("[data-resumen-pendiente]"))]) };
}, periodo);
/* «Cobrar servicio» REAL del TPV: elige el mecánico del selector (o «Sin mecánico») y cobra al contado en efectivo. */
const cobrarServicio = (d, { nombre, precio, mecanico }) => d.eval(async (a) => {
  window.__toasts = []; window.abrirVentanaImpresion = () => null; window.imprimirTicketPOS = () => {};
  showView("pos"); await new Promise((r) => setTimeout(r, 300));
  document.getElementById("btnAgregarServicioPOS").click();
  const sel = document.getElementById("servicioPOSMecanico");
  for (let i = 0; i < 50 && sel.options.length < 2; i++) await new Promise((r) => setTimeout(r, 100));
  const opciones = [...sel.options].map((o) => o.textContent);
  const visible = document.getElementById("servicioPOSMecanicoBox").style.display !== "none";
  document.getElementById("servicioPOSNombre").value = a.nombre; document.getElementById("servicioPOSCantidad").value = "1";
  document.getElementById("servicioPOSPrecio").value = String(a.precio);
  document.getElementById("servicioPOSMetodo").value = "efectivo"; document.getElementById("servicioPOSEfectivoRecibido").value = String(a.precio);
  if (a.mecanico) sel.value = [...sel.options].find((o) => o.textContent === a.mecanico).value;
  const elegido = sel.options[sel.selectedIndex].textContent;
  document.getElementById("btnCobrarServicioPOS").click();
  for (let i = 0; i < 200 && document.getElementById("modalServicioPOS").classList.contains("active"); i++) await new Promise((r) => setTimeout(r, 100));
  return { visible, opciones, elegido, cerrado: !document.getElementById("modalServicioPOS").classList.contains("active"), toasts: window.__toasts.slice() };
}, { nombre, precio, mecanico }, { plazoMs: 40000 });

/* «Cobrar servicio» → «Agregar al carrito» (contado) con el mecánico elegido; devuelve lo que muestra el carrito. */
const agregarServicio = (d, { nombre, precio, mecanico }) => d.eval(async (a) => {
  window.__toasts = [];
  if (!document.getElementById("view-pos").classList.contains("active")) { showView("pos"); await new Promise((r) => setTimeout(r, 300)); }
  document.getElementById("btnAgregarServicioPOS").click();
  const sel = document.getElementById("servicioPOSMecanico");
  for (let i = 0; i < 50 && sel.options.length < 2; i++) await new Promise((r) => setTimeout(r, 100));
  document.getElementById("servicioPOSNombre").value = a.nombre; document.getElementById("servicioPOSCantidad").value = "1";
  document.getElementById("servicioPOSPrecio").value = String(a.precio);
  if (a.mecanico) sel.value = [...sel.options].find((o) => o.textContent === a.mecanico).value;
  document.getElementById("btnGuardarServicioPOS").click();
  for (let i = 0; i < 50 && document.getElementById("modalServicioPOS").classList.contains("active"); i++) await new Promise((r) => setTimeout(r, 100));
  const t = (e) => (e ? e.textContent.replace(/\s+/g, " ").trim() : null);
  return { lineas: [...document.querySelectorAll("#posCarrito .pos-cart-item .nom")].map(t), aviso: t(document.querySelector("#posCarrito [data-carrito-mecanico-aviso]")),
    toasts: window.__toasts.slice() };
}, { nombre, precio, mecanico }, { plazoMs: 20000 });
/* El botón «Cobrar» del carrito (contado, efectivo). */
const cobrarCarrito = (d, efectivo) => d.eval(async (ef) => {
  window.__toasts = []; window.abrirVentanaImpresion = () => null; window.imprimirTicketPOS = () => {};
  document.getElementById("posMetodo").value = "efectivo"; document.getElementById("posEfectivoRecibido").value = String(ef);
  document.getElementById("btnCobrar").click();
  for (let i = 0; i < 200 && !window.__toasts.some((t) => /registrada|No se pudo/.test(t)); i++) await new Promise((r) => setTimeout(r, 100));
  return window.__toasts.slice();
}, efectivo, { plazoMs: 40000 });

for (const nav of NAVS) {
  describe(`3.17 · Parte B · Finanzas · trabajos rápidos de los mecánicos · ${nav}`, () => {
    const abiertos = [];
    const abrirD = async (rol, opciones) => { const d = await abrir(nav, rol, opciones); abiertos.push(d); return d; };
    afterEach(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });
    after(async () => { for (const d of abiertos.splice(0)) await d.cerrar(); });

    test("admin: «Por confirmar» → «✅ Recibí el dinero» sale del recuadro y entra a la caja; «✖ No lo recibí» pide motivo y no toca la caja", async () => {
      pila.limpiar();
      sembrarTrabajo(TRB(1), { descripcion: "Cambio de aceite", precio: 250 });
      sembrarTrabajo(TRB(2), { descripcion: "<img src=x onerror=alert(1)>Frenos", precio: 100, metodo: "transferencia", placa: "ABC123" });
      const d = await abrirD("admin");
      const v = await vistaFin(d);
      assert.equal(v.box, ""); assert.equal(v.boxRes, "");
      assert.deepEqual(v.filas, ["Mec Uno · Cambio de aceite · L 250 · Efectivo", "Mec Uno · <img src=x onerror=alert(1)>Frenos · L 100 · Transferencia"]);
      assert.deepEqual(v.botones, ["✅ Recibí el dinero", "✖ No lo recibí", "✅ Recibí el dinero", "✖ No lo recibí"]);
      assert.equal(await d.eval(() => document.querySelectorAll("#finTrabajosPorConfirmar img").length), 0, "nada se interpretó como HTML");
      const cajaAntes = Number(uno("select count(*) from public.caja_movimientos"));

      await d.eval((id) => { window.__toasts = []; document.querySelector(`[data-recibi="${id}"]`).click(); return true; }, TRB(1));
      assert.ok(await esperarEn(d, () => window.__toasts.some((t) => /^Recibido/.test(t))));
      assert.equal(uno(`select estado from public.trabajos_rapidos where id = '${TRB(1)}'`), "confirmado");
      assert.equal(uno("select count(*) from public.caja_movimientos where tipo = 'ingreso' and monto = 250"), "1");
      const tras = await vistaFin(d);
      assert.deepEqual(tras.filas, ["Mec Uno · <img src=x onerror=alert(1)>Frenos · L 100 · Transferencia"], "el confirmado sale del recuadro");
      assert.equal(await d.eval(async () => (await DB.getAll("caja_movimientos")).filter((m) => m.tipo === "ingreso" && m.monto === 250).length), 1, "el ingreso aparece en la caja");
      assert.equal(await d.eval(() => window.__toasts.slice()).then((t) => t.includes("Recibido: L 250 entró a la caja")), true);

      await d.eval((id) => { window.__toasts = []; document.querySelector(`[data-no-recibi="${id}"]`).click(); return true; }, TRB(2));
      assert.ok(await esperarEn(d, () => document.getElementById("modalPrompt").classList.contains("active")), "pide el motivo");
      await d.eval(() => { document.getElementById("promptInput").value = "No llegó la transferencia"; document.getElementById("btnPromptAceptar").click(); return true; });
      assert.ok(await esperarEn(d, () => window.__toasts.some((t) => /no recibido/i.test(t))));
      assert.equal(uno(`select estado || '|' || rechazo_motivo from public.trabajos_rapidos where id = '${TRB(2)}'`), "rechazado|No llegó la transferencia");
      assert.equal(Number(uno("select count(*) from public.caja_movimientos")), cajaAntes + 1, "rechazar no toca la caja");
      const fin = await vistaFin(d);
      assert.deepEqual(fin.filas, []); assert.equal(fin.box, "none", "vacío = no se muestra");
      assert.equal(await d.eval(async () => (await syncBd.outbox.todos()).length), 0);
      assert.equal(uno(`select public.verificar_invariantes()::text || '|' || public.finanzas_invariantes()::text`), "[]|[]");
    });

    test("cancelar el motivo no rechaza nada; sin red la confirmación queda «pendiente de envío» y sube UNA vez aunque se pierda la respuesta", async () => {
      pila.limpiar();
      sembrarTrabajo(TRB(3), { descripcion: "Ajuste de cadena", precio: 80 });
      const d = await abrirD("admin");
      await vistaFin(d);
      await d.eval((id) => { document.querySelector(`[data-no-recibi="${id}"]`).click(); return true; }, TRB(3));
      assert.ok(await esperarEn(d, () => document.getElementById("modalPrompt").classList.contains("active")));
      await d.eval(() => { document.getElementById("btnPromptCancelar").click(); return true; });
      await new Promise((r) => setTimeout(r, 500));
      assert.equal(uno(`select estado from public.trabajos_rapidos where id = '${TRB(3)}'`), "por_confirmar");
      assert.equal(await d.eval(async () => (await syncBd.outbox.todos()).length), 0);

      await d.eval(async (id) => { window.__sinRed = true; forcedOffline = true; window.__toasts = []; document.querySelector(`[data-recibi="${id}"]`).click(); return true; }, TRB(3));
      assert.ok(await esperarEn(d, () => window.__toasts.some((t) => /Sin conexión/.test(t))));
      const off = await d.eval(async () => { await renderPorConfirmar(); return document.querySelector("#finTrabajosPorConfirmar [data-trabajo-enviando]")?.textContent || null; });
      assert.equal(off, "Recibido · pendiente de envío");
      assert.equal(await d.eval(() => document.querySelectorAll("#finTrabajosPorConfirmar [data-recibi]").length), 0, "no se puede confirmar dos veces");
      // solo se ENVÍA la cola (flush, sin la descarga correctiva de sincronizar): lo que pone al día la pantalla es el aviso rpc-ok
      const v = await d.eval(async () => {
        window.__sinRed = false; forcedOffline = false; window.__perderRespuestaDe = "confirmar_trabajo_rapido";
        const hasta = Date.now() + 70000;
        let vacia = false;
        while (Date.now() < hasta && !vacia) {
          await syncMotor.flush();
          vacia = !(await syncBd.outbox.todos()).some((o) => o.estado === "pending" || o.estado === "syncing");
          if (!vacia) await new Promise((r) => setTimeout(r, 300));
        }
        return { vacia, rechazos: (await syncBd.outbox.todos()).filter((o) => o.estado === "rejected").length };
      }, null, { plazoMs: 90000 });
      assert.equal(v.vacia, true); assert.equal(v.rechazos, 0);
      assert.equal(uno(`select estado from public.trabajos_rapidos where id = '${TRB(3)}'`), "confirmado");
      // al salir de la cola, la tarjeta NO vuelve a ofrecer los botones: el trabajo baja confirmado, la fila se va sola y el ingreso aparece
      assert.ok(await esperarEn(d, async () => !document.querySelector("#finTrabajosPorConfirmar [data-trabajo-texto]")
        && document.getElementById("finTrabajosBox").style.display === "none"
        && !(await trabajosRapidosLocales()).some((t) => t.estado === "por_confirmar")
        && (await DB.getAll("caja_movimientos")).some((m) => m.tipo === "ingreso" && m.monto === 80), 8000), "se pone al día sin esperar la descarga periódica");
      assert.equal(await d.eval(() => document.querySelectorAll("#finTrabajosPorConfirmar [data-recibi]").length), 0);
      assert.equal(uno("select count(*) from public.ventas"), "1", "respuesta perdida + reintento = UNA venta");
      assert.equal(uno("select count(*) from public.caja_movimientos where monto = 80"), "1");
    });

    test("«Trabajos rápidos por mecánico» Hoy/Semana/Mes: «Mec Uno · 3 trabajos · L 700» y «1 por confirmar · L 100»; «Cobrar servicio» con Mec Uno suma, «Sin mecánico» no; sin red se dice", async () => {
      pila.limpiar();
      sembrarTrabajo(TRB(4), { descripcion: "Cambio de aceite", precio: 250 });
      sembrarTrabajo(TRB(5), { descripcion: "Frenos", precio: 250 });
      sembrarTrabajo(TRB(6), { descripcion: "Bujía", precio: 100 });
      sembrarTrabajo(TRB(7), { mec: PERFILES.mecanico2, nombre: "Mec Dos", descripcion: "Luces", precio: 40 });
      await decidir("confirmar_trabajo_rapido", { p_id: TRB(4) });
      await decidir("confirmar_trabajo_rapido", { p_id: TRB(5) });
      await decidir("rechazar_trabajo_rapido", { p_id: TRB(7), p_motivo: "No vino" });
      const d = await abrirD("admin");
      const antes = await vistaFin(d);
      assert.deepEqual(antes.resumen, [["Mec Uno · 2 trabajos · L 500", "1 por confirmar · L 100"]]);

      const sin = await cobrarServicio(d, { nombre: "Lavado", precio: 999, mecanico: null });
      assert.equal(sin.visible, true); assert.equal(sin.elegido, "Sin mecánico", "por defecto «Sin mecánico»");
      assert.deepEqual(sin.opciones, ["Sin mecánico", "Mec Dos", "Mec Uno"], "mecánicos activos de perfiles");
      assert.equal(sin.cerrado, true, JSON.stringify(sin.toasts));
      const con = await cobrarServicio(d, { nombre: "Ajuste de válvulas", precio: 200, mecanico: "Mec Uno" });
      assert.equal(con.elegido, "Mec Uno"); assert.equal(con.cerrado, true, JSON.stringify(con.toasts));
      assert.equal(uno(`select mecanico_id || '|' || mecanico from public.ventas where total = 200`), `${PERFILES.mecanico}|Mec Uno`);
      assert.equal(uno(`select mecanico_id from public.ventas where total = 999`), PERFILES.admin, "«Sin mecánico» queda a nombre de quien cobra");

      const v = await vistaFin(d);
      assert.deepEqual(v.resumen, [["Mec Uno · 3 trabajos · L 700", "1 por confirmar · L 100"]]);
      for (const p of ["semana", "mes", "hoy"]) {
        const r = await resumenPeriodo(d, p);
        assert.equal(r.activo, p);
        assert.deepEqual(r.filas, [["Mec Uno · 3 trabajos · L 700", "1 por confirmar · L 100"]], p);
      }
      await d.eval(() => { window.__sinRed = true; forcedOffline = true; return true; });
      const off = await vistaFin(d);
      assert.equal(off.aviso, "El resumen se ve con conexión"); assert.deepEqual(off.resumen, []);
      assert.deepEqual(off.filas, ["Mec Uno · Bujía · L 100 · Efectivo"], "el recuadro sigue con lo guardado aquí");
    });

    test("el cajero confirma y elige mecánico (los que conoce este dispositivo); el mecánico no ve nada de esto", async () => {
      pila.limpiar();
      sembrarTrabajo(TRB(8), { descripcion: "Cambio de aceite", precio: 250 });
      const c = await abrirD("cajero");
      const v = await vistaFin(c);
      assert.deepEqual(v.filas, ["Mec Uno · Cambio de aceite · L 250 · Efectivo"]);
      await c.eval((id) => { window.__toasts = []; document.querySelector(`[data-recibi="${id}"]`).click(); return true; }, TRB(8));
      assert.ok(await esperarEn(c, () => window.__toasts.some((t) => /^Recibido/.test(t))));
      assert.equal(uno(`select estado from public.trabajos_rapidos where id = '${TRB(8)}'`), "confirmado");
      const s = await cobrarServicio(c, { nombre: "Revisión", precio: 150, mecanico: "Mec Uno" });
      assert.equal(s.cerrado, true, JSON.stringify(s.toasts));
      assert.equal(uno(`select mecanico_id from public.ventas where total = 150`), PERFILES.mecanico);
      assert.deepEqual((await vistaFin(c)).resumen, [["Mec Uno · 2 trabajos · L 400", null]]);

      sembrarTrabajo(TRB(9), { descripcion: "Frenos", precio: 100 });
      const m = await abrirD("mecanico", { producto: "mecanico" });
      const r = await m.eval(async () => {
        await syncMotor.pull("trabajos_rapidos");
        await renderTrabajosFinanzas();
        return { box: document.getElementById("finTrabajosBox")?.style.display ?? "none", boxRes: document.getElementById("finTrabajosResumenBox")?.style.display ?? "none",
          filas: document.querySelectorAll("#finTrabajosPorConfirmar [data-recibi]").length, puede: puedeDecidirTrabajos() };
      });
      assert.deepEqual(r, { box: "none", boxRes: "none", filas: 0, puede: false });
    });

    test("«Agregar al carrito» conserva el mecánico y el «Cobrar» del carrito lo manda; con mecánicos distintos lo avisa y va sin mecánico; al crédito el selector se oculta con su aviso", async () => {
      pila.limpiar();
      const d = await abrirD("admin");
      const v1 = await agregarServicio(d, { nombre: "Ajuste de frenos", precio: 120, mecanico: "Mec Uno" });
      assert.deepEqual(v1.lineas, ["Ajuste de frenos · Mec Uno"]);
      assert.equal(v1.aviso, "Esta venta cuenta para Mec Uno en «Trabajos rápidos por mecánico».");
      const c1 = await cobrarCarrito(d, 120);
      assert.ok(c1.some((t) => /^Venta #\d+ registrada/.test(t)), JSON.stringify(c1));
      assert.equal(uno(`select mecanico_id || '|' || mecanico from public.ventas where total = 120`), `${PERFILES.mecanico}|Mec Uno`, "el carrito ya no lo pierde");

      await agregarServicio(d, { nombre: "Lavado", precio: 30, mecanico: "Mec Uno" });
      const v2 = await agregarServicio(d, { nombre: "Luces", precio: 40, mecanico: "Mec Dos" });
      assert.deepEqual(v2.lineas, ["Lavado · Mec Uno", "Luces · Mec Dos"]);
      assert.equal(v2.aviso, "Los servicios tienen mecánicos distintos: la venta queda sin mecánico. Cóbralos por separado para que cuenten a cada uno.");
      assert.ok(v2.toasts.some((t) => /mecánicos distintos/.test(t)), JSON.stringify(v2.toasts));
      const c2 = await cobrarCarrito(d, 70);
      assert.ok(c2.some((t) => /^Venta #\d+ registrada/.test(t)), JSON.stringify(c2));
      assert.equal(uno(`select mecanico_id from public.ventas where total = 70`), PERFILES.admin, "mezcla → a nombre de quien cobra");

      const cr = await d.eval(async () => {
        document.getElementById("btnAgregarServicioPOS").click();
        await new Promise((r) => setTimeout(r, 300));
        const vis = (id) => { const e = document.getElementById(id); return !!e && e.offsetParent !== null; };
        const contado = { selector: vis("servicioPOSMecanico"), hint: vis("servicioPOSMecanicoCreditoHint") };
        document.querySelector('#servicioPOSTipoCobro [data-tipo="credito"]').click();
        const credito = { selector: vis("servicioPOSMecanico"), hint: vis("servicioPOSMecanicoCreditoHint"),
          texto: document.getElementById("servicioPOSMecanicoCreditoHint").textContent.trim(), elegido: mecanicoElegidoServicioPOS() };
        document.getElementById("btnCancelarServicioPOS").click();
        return { contado, credito };
      });
      assert.deepEqual(cr, { contado: { selector: true, hint: false }, credito: { selector: false, hint: true, texto: "En crédito no se registra el mecánico.", elegido: null } });
      assert.equal(uno(`select public.verificar_invariantes()::text || '|' || public.finanzas_invariantes()::text`), "[]|[]");
    });
  });
}
