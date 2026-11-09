"""Cambios 9 y 10 · presupuesto modificado después de aprobarlo (aviso + enviar el nuevo) y fotos del presupuesto (copia SIN NUBE, 390 px).

WhatsApp y el menú de compartir se SIMULAN: aquí se prueba qué texto y qué fotos manda la pantalla, no WhatsApp.
  ~/.venvs/playwright/bin/python -I pruebas/ui-telefono/t11_presupuesto.py
"""
import base64, os, sys, shutil, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from revisar import preparar_copia, servir, entrar, abrir_navegador, MINIMO
from playwright.sync_api import sync_playwright

fallas = []
def comprobar(cond, texto):
    print(("OK   " if cond else "FALLA ") + texto)
    if not cond: fallas.append(texto)

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
PREPARAR = """async () => {
  await updateOrder(1, (o) => { o.estado = 'presupuesto'; o.presupuestoEstado = null; o.aprobacion = null; o.fotosPresupuesto = [];
    o.items = [{ tipo: 'mano_obra', nombre: 'Mano de obra', cantidad: 1, precio: 250 }, { tipo: 'repuesto_manual', nombre: 'Pastillas de freno', cantidad: 1, precio: 250 }]; });
  window.__wa = []; window.abrirVentanaWA = () => null; window.navegarWA = (v, tel, t) => { window.__wa.push(t); return true; };
  window.__compartido = [];
  navigator.canShare = () => true;
  navigator.share = async (d) => { window.__compartido.push({ n: d.files.length, texto: d.text }); };
}"""

def abrir(pg):
    pg.evaluate("openOrder(1)"); pg.wait_for_timeout(900)

def visible(pg, sel):
    return pg.locator(sel).count() > 0 and pg.locator(sel).first.is_visible()

tmp, app = preparar_copia()
srv, base = servir(app)
foto = os.path.join(tempfile.mkdtemp(), "pieza.png"); open(foto, "wb").write(PNG)
try:
    with sync_playwright() as p:
        b, pg = abrir_navegador(p, 390)
        entrar(pg, base)
        pg.evaluate(PREPARAR); abrir(pg)

        # ---- cambio 10 · fotos del presupuesto ----
        comprobar(visible(pg, "#presupuestoFotos"), "el presupuesto tiene su apartado de fotos")
        boton = pg.locator("label[for=inputFotosPresupuesto]")
        caja = boton.bounding_box() if boton.count() else None
        comprobar(bool(caja) and caja["height"] >= MINIMO, "botón grande para fotos del presupuesto")
        pg.set_input_files("#inputFotosPresupuesto", [foto, foto]); pg.wait_for_timeout(1200)
        n = pg.evaluate("(async () => ((await DB.get('ordenes', 1)).fotosPresupuesto || []).length)()")
        comprobar(n == 2, f"se guardaron 2 fotos en el presupuesto ({n})")
        comprobar(pg.locator("#presupuestoFotos img").count() == 2, "se ven las 2 miniaturas")
        pg.locator("#presupuestoFotos [data-quitar-foto-presu]").first.click(); pg.wait_for_timeout(300)
        if pg.locator("#modalConfirm.active").count(): pg.click("#modalConfirm.active #btnConfirmAceptar"); pg.wait_for_timeout(700)
        n = pg.evaluate("(async () => ((await DB.get('ordenes', 1)).fotosPresupuesto || []).length)()")
        comprobar(n == 1, f"se puede quitar una foto ({n})")
        n_avance = pg.evaluate("(async () => ((await DB.get('ordenes', 1)).fotos || []).length)()")

        # enviar presupuesto con fotos nuevas → ventana de fotos con el texto del presupuesto
        pg.click("#btnEnviarWA"); pg.wait_for_timeout(900)
        comprobar(pg.locator("#modalProgresoFotos.active").count() == 1, "con fotos nuevas abre la ventana de fotos")
        comprobar("presupuesto" in pg.inner_text("#modalProgresoFotos h3").lower(), "la ventana dice que es el presupuesto")
        comprobar("Total: L. 500.00" in pg.inner_text("#progFotosTexto"), "lleva el texto del presupuesto (total 500)")
        comprobar(pg.locator("#progFotosLista img").count() == 1, "ofrece solo las fotos del presupuesto (no las del avance)")
        pg.wait_for_timeout(500); pg.click("#btnProgFotosEnviar"); pg.wait_for_timeout(800)
        comp = pg.evaluate("window.__compartido")
        comprobar(len(comp) == 1 and comp[0]["n"] == 1 and "Total: L. 500.00" in comp[0]["texto"], f"compartió 1 foto con el texto ({comp})")
        pg.evaluate("openOrder(1)"); pg.wait_for_timeout(900)
        pg.click("#btnEnviarWA"); pg.wait_for_timeout(700)
        comprobar(pg.locator("#modalProgresoFotos.active").count() == 0 and len(pg.evaluate("window.__wa")) == 1, "sin fotos nuevas, va directo con el texto")
        comprobar(pg.evaluate("(async () => ((await DB.get('ordenes', 1)).fotos || []).length)()") == n_avance, "las fotos del presupuesto no se mezclan con las del avance")

        # ---- cambio 9 · aprobar, quitar un renglón → aviso y presupuesto nuevo ----
        abrir(pg)
        pg.click("#btnAprobarLocal"); pg.wait_for_timeout(1000)
        comprobar(not visible(pg, "#presupuestoModificado"), "recién aprobado: sin aviso de cambio")
        pg.locator("#itemsBody [data-quitar]").nth(1).click(); pg.wait_for_timeout(400)
        if pg.locator("#modalConfirm.active").count(): pg.click("#modalConfirm.active #btnConfirmAceptar")
        pg.wait_for_timeout(1000)
        comprobar(pg.evaluate("(async () => (await DB.get('ordenes', 1)).items.length)()") == 1, "se quitó el renglón")
        comprobar(visible(pg, "#presupuestoModificado"), "aparece el aviso de presupuesto modificado")
        aviso = pg.inner_text("#presupuestoModificado") if visible(pg, "#presupuestoModificado") else ""
        comprobar("L. 500.00" in aviso and "L. 250.00" in aviso, f"el aviso dice antes 500 y ahora 250 ({aviso!r})")
        comprobar(visible(pg, "#btnEnviarPresupuestoNuevo") and pg.locator("#btnEnviarPresupuestoNuevo").bounding_box()["height"] >= MINIMO, "botón grande para enviar el presupuesto nuevo")
        antes = len(pg.evaluate("window.__wa"))
        pg.click("#btnEnviarPresupuestoNuevo"); pg.wait_for_timeout(900)
        wa = pg.evaluate("window.__wa")
        texto = wa[-1] if len(wa) > antes else ""
        comprobar("actualiz" in texto.lower() and "Total: L. 250.00" in texto and "L. 500.00" in texto and "Pastillas" not in texto, f"manda el presupuesto actualizado ({texto!r})")
        abrir(pg)
        comprobar(not visible(pg, "#presupuestoModificado"), "ya enviado: el aviso desaparece y no vuelve al reabrir la orden")

        # editar otra vez → vuelve el aviso; «Ya se lo dije» lo quita sin enviar
        pg.evaluate("updateOrder(1, (o) => { o.items[0].precio = 300; })"); abrir(pg)
        comprobar(visible(pg, "#presupuestoModificado"), "otro cambio después de avisar: el aviso vuelve")
        pg.click("#btnPresupuestoYaAvisado"); pg.wait_for_timeout(600)
        comprobar(not visible(pg, "#presupuestoModificado"), "«Ya se lo dije» quita el aviso")
        b.close()
finally:
    srv.shutdown(); shutil.rmtree(tmp, ignore_errors=True)
print(f"{len(fallas)} falla(s)")
sys.exit(1 if fallas else 0)
