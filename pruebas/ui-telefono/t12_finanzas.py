"""Cambio 11 · Finanzas: tocar un movimiento abre su detalle, con «Ver factura» según su origen y cómo corregirlo (copia SIN NUBE, 390 px).

La impresión se SIMULA (imprimirTicketPOS / imprimirFacturaCredito): aquí se prueba que la pantalla lleva a la factura correcta.
  ~/.venvs/playwright/bin/python -I pruebas/ui-telefono/t12_finanzas.py
"""
import os, sys, shutil
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from revisar import preparar_copia, servir, entrar, abrir_navegador, MINIMO
from playwright.sync_api import sync_playwright

fallas = []
def comprobar(cond, texto):
    print(("OK   " if cond else "FALLA ") + texto)
    if not cond: fallas.append(texto)

PREPARAR = """async () => {
  const hoy = new Date().toISOString();
  const cred = await DB.save('creditos', { clienteNombre: 'Ana Prueba', clienteTelefono: '9999-0000', items: [{ nombre: 'Llanta', cantidad: 1, precio: 800 }],
    total: 800, abonado: 300, saldo: 500, estado: 'pendiente', fechaISO: hoy, abonos: [] });
  await DB.save('caja_movimientos', { tipo: 'ingreso', categoria: 'Abono de crédito', monto: 300, metodoPago: 'efectivo', descripcion: 'MOV-CREDITO', creditoId: cred, fechaISO: hoy, creadoEn: Date.now() });
  await DB.save('caja_movimientos', { tipo: 'ingreso', categoria: 'Servicio taller', monto: 450, metodoPago: 'transferencia', descripcion: 'MOV-ORDEN', ordenId: 2, fechaISO: hoy, creadoEn: Date.now() });
  await DB.save('caja_movimientos', { tipo: 'egreso', categoria: 'Gastos varios', monto: 75, metodoPago: 'efectivo', descripcion: 'MOV-MANUAL', fechaISO: hoy, creadoEn: Date.now() });
  window.__impreso = [];
  window.imprimirTicketPOS = (id) => window.__impreso.push(['ticket', id]);
  window.imprimirFacturaCredito = (c) => window.__impreso.push(['credito', c && c.id]);
  window.abrirVentanaImpresion = () => null;
  window.__credito = cred;
}"""

def abrir_finanzas(pg):
    pg.evaluate("document.querySelector(\".nav-item[data-view='finanzas']\").click()"); pg.wait_for_timeout(1200)

def fila(pg, texto):
    return pg.locator("#movimientosBody tr", has_text=texto).first

def tocar(pg, texto):
    fila(pg, texto).locator("td").nth(4).click(); pg.wait_for_timeout(700)

def abierto(pg):
    return pg.locator("#modalMovimiento.active").count() == 1

def cerrar(pg):
    pg.click("#btnMovCerrar"); pg.wait_for_timeout(300)

def grandes(pg):
    return pg.evaluate("[...document.querySelectorAll('#modalMovimiento.active button')].filter(b => b.offsetParent).every(b => b.getBoundingClientRect().height >= 44)")

tmp, app = preparar_copia()
srv, base = servir(app)
try:
    with sync_playwright() as p:
        b, pg = abrir_navegador(p, 390)
        entrar(pg, base)
        pg.evaluate(PREPARAR)
        abrir_finanzas(pg)

        # venta del TPV → ticket
        tocar(pg, "Venta rápida")
        comprobar(abierto(pg), "tocar una venta abre su detalle")
        comprobar("venta" in pg.inner_text("#movDetalle").lower(), "el detalle dice que viene de una venta")
        comprobar(pg.locator("#btnMovVerFactura").is_visible(), "la venta tiene «Ver factura»")
        comprobar(grandes(pg), "los botones del detalle miden al menos 44 px")
        pg.click("#btnMovVerFactura"); pg.wait_for_timeout(500)
        comprobar(pg.evaluate("window.__impreso.length && window.__impreso[0][0]") == "ticket", "«Ver factura» de una venta abre su ticket")
        if abierto(pg): cerrar(pg)

        # abono de crédito → factura del crédito
        tocar(pg, "MOV-CREDITO")
        comprobar(abierto(pg) and "crédito" in pg.inner_text("#movDetalle").lower(), "el abono dice que viene de un crédito")
        pg.click("#btnMovVerFactura"); pg.wait_for_timeout(500)
        ult = pg.evaluate("window.__impreso[window.__impreso.length - 1]")
        comprobar(ult == ["credito", pg.evaluate("window.__credito")], f"«Ver factura» de un abono abre la factura de su crédito ({ult})")
        if abierto(pg): cerrar(pg)

        # cobro de una orden → abre la orden (allí está su factura)
        tocar(pg, "MOV-ORDEN")
        comprobar(abierto(pg) and "#2" in pg.inner_text("#movDetalle"), "el cobro dice de qué orden viene")
        comprobar("anul" in pg.inner_text("#movDetalle").lower(), "explica cómo se corrige (anulando la orden)")
        pg.click("#btnMovVerFactura"); pg.wait_for_timeout(1200)
        comprobar(not abierto(pg) and pg.evaluate("currentOrderId") == 2, "«Ver factura» de un cobro abre la orden #2")
        abrir_finanzas(pg)

        # movimiento manual: sin factura, se puede eliminar (sin nube) y explica que no se edita
        tocar(pg, "MOV-MANUAL")
        comprobar(abierto(pg), "el movimiento manual abre su detalle")
        comprobar(pg.locator("#btnMovVerFactura").count() == 0 or not pg.locator("#btnMovVerFactura").is_visible(), "sin factura que ver")
        comprobar(pg.locator("#movAcciones [data-eliminar-movi]").count() == 1, "ofrece eliminarlo (modo sin nube)")
        comprobar("75" in pg.inner_text("#movDetalle") and "Gastos varios" in pg.inner_text("#movDetalle"), "muestra monto y categoría")
        cerrar(pg)

        # tocar el botón de la fila no abre el detalle
        n0 = pg.locator("#modalMovimiento.active").count()
        fila(pg, "MOV-ORDEN").locator(".mov-ligado, button").first.click(); pg.wait_for_timeout(400)
        comprobar(not abierto(pg), "tocar el candado o un botón de la fila no abre el detalle")
        b.close()
finally:
    srv.shutdown(); shutil.rmtree(tmp, ignore_errors=True)
print(f"{len(fallas)} falla(s)")
sys.exit(1 if fallas else 0)
