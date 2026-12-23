"""Exercise actual history views and expense forms with isolated data and real CSS."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import tempfile
from threading import Thread

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BUILD = r"""
import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import autoprefixer from 'autoprefixer';
const output = process.argv[1];
await build({entryPoints: ['scripts/history-forms-harness.jsx'], bundle: true,
  outfile: path.join(output, 'harness.js'), format: 'iife',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{name: 'isolated-fixtures', setup(build) {
    build.onResolve({filter: /supabase\/client(?:\.js)?$/}, () => ({path: 'cloud', namespace: 'fixture'}));
    build.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({
      contents: 'export const supabase = { rpc: (...args) => window.fixtureRpc(...args), from: table => window.fixtureFrom(table) };',
    }));
  }}],
});
const styles = await Promise.all([
  'src/index.css', 'src/components/history/historyWorkspace.css', 'src/components/forms/compactForms.css',
].map(file => fs.readFile(file, 'utf8')));
const css = await postcss([tailwind(), autoprefixer]).process(styles.join('\n'), {from: 'src/index.css'});
await fs.writeFile(path.join(output, 'base.css'), css.css);
"""


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def capture(page, artifacts, label):
    page.screenshot(path=str(artifacts / f'{label}.png'))


def check(page, url, artifacts, capture_only):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    page.goto(url, wait_until='networkidle')
    expect(page.get_by_role('columnheader', name='ID / Fecha')).to_be_visible()
    capture(page, artifacts, 'sales-light')
    page.get_by_role('button', name='Gastos', exact=False).first.click()
    capture(page, artifacts, 'expenses-light')
    page.get_by_role('button', name='Nuevo Gasto', exact=True).click()
    expect(page.get_by_role('dialog', name='Registrar Gasto')).to_be_visible()
    capture(page, artifacts, 'expense-form-light')
    page.get_by_label('Cerrar gasto', exact=True).click()
    page.get_by_role('button', name='Tema', exact=True).click()
    capture(page, artifacts, 'expenses-dark')
    page.get_by_role('button', name='Nuevo Gasto', exact=True).click()
    capture(page, artifacts, 'expense-form-dark')
    page.get_by_label('Cerrar gasto', exact=True).click()
    page.get_by_role('button', name='Cierres', exact=True).click()
    capture(page, artifacts, 'reports-dark')
    if not capture_only:
        try:
            run_interactions(page, url, artifacts)
            check_sale_documentation(page, url, artifacts)
            check_history_pages(page, url)
        except Exception:
            capture(page, artifacts, 'failure')
            raise
    assert not errors, json.dumps(errors, ensure_ascii=False)
    print('PASS: real views render without browser errors; screenshots:', artifacts)


def check_history_pages(page, url):
    page.goto(url + '?pages', wait_until='networkidle')
    page.set_viewport_size({'width': 1024, 'height': 600})
    rows = page.get_by_role('region', name='Tabla de ventas').locator('tbody tr')
    def expect_first(sale_id):
        expect(rows.first.get_by_role('button', name=f'Ver detalle de venta #{sale_id}', exact=True)).to_be_visible()

    expect_first(5453)
    page.get_by_role('button', name='Siguiente', exact=True).click()
    expect_first(5403)
    expect(rows).to_have_count(4)
    assert page.evaluate('window.fixturePageRequests') == [[0, False, None], [50, False, None]]
    page.get_by_label('Orden de ventas', exact=True).select_option('asc')
    expect_first(5400)
    expect(page.get_by_text('Página 1 de 2', exact=True)).to_be_visible()
    assert page.evaluate('window.fixturePageRequests.slice(2)') == [[0, True, None]]
    page.get_by_role('button', name='Siguiente', exact=True).click()
    expect_first(5450)
    expect(rows).to_have_count(4)
    page.get_by_role('textbox', name='Buscar ventas').fill('5417')
    expect_first(5417)
    expect(rows).to_have_count(1)
    expect(page.locator('.history-header-summary')).to_contain_text('14.200')
    expect(page.get_by_text('Página 1 de 1', exact=True)).to_have_count(0)
    expect(page.get_by_role('button', name='Siguiente', exact=True)).to_have_count(0)
    expect(page.get_by_role('button', name='Anterior', exact=True)).to_have_count(0)
    assert page.evaluate('window.fixturePageRequests.slice(4)') == [[0, True, ['5417']]]
    page.get_by_role('button', name='Limpiar filtros', exact=True).click()
    expect_first(5400)
    expect(page.get_by_text('Página 1 de 2', exact=True)).to_be_visible()
    requests = page.evaluate('window.fixturePageRequests')
    assert requests == [
        [0, False, None], [50, False, None],
        [0, True, None], [50, True, None], [0, True, ['5417']],
    ], requests
    print('PASS: changing order or search from page two requests only the first page and preserves cached totals')


def check_sale_documentation(page, url, artifacts):
    page.goto(url + '?cloud', wait_until='networkidle')
    page.set_viewport_size({'width': 1024, 'height': 600})
    summary = page.locator('.history-header-summary')
    expect(summary).to_contain_text('35.500')
    assert page.evaluate('window.fixturePageCalls') == 1
    page.evaluate('window.fixtureSetHidden(true)')
    expect(page.locator('main')).to_be_hidden()
    expect(page.locator('tbody tr')).to_have_count(2)
    page.evaluate('window.fixturePageTotal = 36000; window.fixtureSetHidden(false)')
    expect(summary).to_contain_text('36.000')
    assert page.evaluate('window.fixturePageCalls') == 2
    page.evaluate('window.fixturePageTotal = 36500; window.fixtureTrimCache()')
    expect(summary).to_contain_text('36.500')
    assert page.evaluate('window.fixturePageCalls') == 3
    page.evaluate('window.fixturePageTotal = 35500')
    page.get_by_role('button', name='Recargar ventas', exact=True).click()
    expect(summary).to_contain_text('35.500')
    assert page.evaluate('window.fixturePageCalls') == 4
    print('PASS: one page request per opening, resume, transaction count change and manual refresh')
    opener = page.get_by_role('button', name='Notas y adjuntos de venta #5453')
    dialog = page.get_by_role('dialog', name='Notas y adjuntos · Venta #005453')
    note = dialog.get_by_role('textbox', name='Nota interna')
    save = dialog.get_by_role('button', name='Guardar cambios')
    pdf = b'%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n'
    memo = 'Factura B Nº 0045\nEnviar copia al retirar.'
    page.evaluate('window.fixtureDocumentLoadError = true')
    opener.click()
    expect(dialog.get_by_role('alert')).to_contain_text('Falta habilitar')
    page.evaluate('window.fixtureDocumentLoadError = false')
    dialog.get_by_role('button', name='Reintentar').click()
    expect(note).to_have_value('')
    note.fill(memo)
    dialog.locator('input[type=file]').set_input_files({
        'name': 'imagen.png', 'mimeType': 'image/png', 'buffer': pdf,
    })
    expect(dialog.get_by_role('alert')).to_contain_text('extensión')
    dialog.locator('input[type=file]').set_input_files({
        'name': 'factura.pdf', 'mimeType': 'application/pdf', 'buffer': pdf,
    })
    expect(dialog.get_by_text('factura.pdf', exact=True)).to_be_visible()
    expect(save).to_be_in_viewport()
    capture(page, artifacts, 'sale-documentation-light')
    page.evaluate('window.fixtureHoldDocuments = true')
    save.click()
    page.wait_for_function('typeof window.fixtureReleaseDocuments === "function"')
    expect(note).to_be_disabled()
    dialog.locator('form').evaluate('(form) => form.requestSubmit()')
    page.keyboard.press('Escape')
    expect(dialog).to_be_visible()
    assert page.evaluate('window.fixtureDocumentSaves.length') == 1
    page.evaluate('window.fixtureHoldDocuments = false; window.fixtureReleaseDocuments()')
    expect(dialog).to_have_count(0)
    expect(opener).to_be_focused()
    expect(opener).to_have_attribute('title', 'Ver nota o archivos guardados')
    capture(page, artifacts, 'sale-documentation-indicator')

    page.get_by_role('button', name='Tema', exact=True).click()
    page.get_by_role('button', name='Ver detalle de venta #5453', exact=True).click()
    detail = page.get_by_role('dialog', name='Venta #005453', exact=True)
    from_detail = detail.get_by_role('button', name='Notas y adjuntos')
    from_detail.click()
    expect(note).to_have_value(memo)
    page.set_viewport_size({'width': 390, 'height': 720})
    expect(dialog).to_be_in_viewport(ratio=1)
    expect(save).to_be_in_viewport()
    capture(page, artifacts, 'sale-documentation-dark-narrow')
    with page.expect_download() as download:
        dialog.get_by_role('button', name='Descargar factura.pdf').click()
    assert download.value.suggested_filename == 'factura.pdf'
    assert download.value.path().read_bytes() == pdf
    dialog.get_by_role('button', name='Quitar factura.pdf').click()
    dialog.get_by_role('button', name='Restaurar factura.pdf').click()
    expect(save).to_be_disabled()
    dialog.get_by_role('button', name='Quitar factura.pdf').click()
    note.fill('Cambios que se van a descartar')
    dialog.get_by_role('button', name='Cancelar', exact=True).click()
    page.get_by_role('button', name='Descartar cambios', exact=True).click()
    expect(dialog).to_have_count(0)
    expect(from_detail).to_be_focused()
    page.keyboard.press('Escape')
    expect(detail).to_have_count(0)
    assert page.evaluate('window.fixtureDocumentSaves.length') == 1

    page.set_viewport_size({'width': 1366, 'height': 768})
    page.get_by_role('button', name='Notas y adjuntos de venta #5452').click()
    other = page.get_by_role('dialog', name='Notas y adjuntos · Venta #005452')
    expect(other.get_by_role('textbox', name='Nota interna')).to_have_value('')
    expect(other.get_by_text('factura.pdf', exact=True)).to_have_count(0)
    page.keyboard.press('Escape')
    page.evaluate('window.fixtureReadOnly = true')
    opener.click()
    expect(dialog.get_by_role('button', name='Descargar factura.pdf')).to_be_visible()
    expect(dialog.get_by_role('button', name='Quitar factura.pdf')).to_have_count(0)
    expect(save).to_have_count(0)
    page.keyboard.press('Escape')
    page.evaluate('window.fixtureReadOnly = false')

    page.get_by_role('button', name='Editar venta #5453', exact=True).click()
    from_edit = page.get_by_role('button', name='Notas y adjuntos', exact=True)
    from_edit.click()
    expect(note).to_have_value(memo)
    dialog.get_by_role('button', name='Quitar factura.pdf').click()
    note.fill('Factura archivada')
    save.click()
    expect(dialog).to_have_count(0)
    expect(from_edit).to_be_focused()
    from_edit.click()
    expect(note).to_have_value('Factura archivada')
    expect(dialog.get_by_role('button', name='Descargar factura.pdf')).to_have_count(0)
    note.fill('Nueva observación')
    page.evaluate('window.fixtureSetOffline(true)')
    expect(save).to_be_disabled()
    expect(dialog.get_by_role('status')).to_contain_text('Sin conexión')
    page.evaluate('window.fixtureSetOffline(false)')
    expect(save).to_be_enabled()
    expect(note).to_have_value('Nueva observación')
    page.evaluate('window.fixtureConflict = true')
    save.click()
    expect(dialog.get_by_role('alert')).to_be_visible()
    expect(note).to_have_value('Nueva observación')
    assert page.evaluate('window.fixtureDocumentSaves.length') == 3
    print('PASS: sale documentation save lock, private download bytes, discard, isolation, read-only access, removal and conflict')


def check_sale_product_search(page):
    page.get_by_role('button', name='Editar venta #5453', exact=True).click()
    expect(page.get_by_placeholder('Buscar por nombre o escanear')).to_have_count(1)
    search = page.get_by_label('Buscar producto para agregar a la venta')
    results = page.get_by_role('group', name='Resultados de productos')
    options = results.get_by_role('button')
    search.fill('g')
    expect(options.first).to_be_in_viewport()
    initial_count = options.count()
    assert 0 < initial_count <= 50, initial_count
    results.evaluate('(el) => el.scrollTop = el.scrollHeight')
    expect(options.nth(initial_count)).to_be_attached()
    expect(options.first).not_to_be_in_viewport()
    search.fill('vela')
    expect(options.first).to_contain_text('Vela dorada 2')
    expect(options.first).to_be_in_viewport()
    expect(options).to_have_count(initial_count)
    search.fill('producto inexistente')
    expect(page.get_by_text('No se encontraron productos.', exact=True)).to_be_visible()

    search.fill('7790000004998')
    expect(options).to_have_count(1)
    expect(options).to_contain_text('Globo de látex azul 4999')
    search.fill('AZUL 4999 globo latex')
    expect(options).to_have_count(1)
    options.click()
    expect(search).to_have_value('')
    expect(search).to_be_focused()
    product = page.get_by_title('Globo de látex azul 4999', exact=True)
    quantity = product.locator('../..').get_by_role('spinbutton')
    expect(quantity).to_have_value('1')
    search.press_sequentially('7790000004998')
    search.press('Enter')
    expect(search).to_have_value('')
    expect(product).to_have_count(1)
    expect(quantity).to_have_value('2')
    close = page.get_by_role('button', name='Cerrar edición de venta')
    close.focus()
    page.keyboard.type('9999999999999')
    page.keyboard.press('Enter')
    expect(close).to_be_focused()
    expect(quantity).to_have_value('2')
    search.fill('test')
    indicator = page.get_by_text('Compra de prueba', exact=True)
    expect(indicator).to_be_attached()
    close.click()
    expect(indicator).to_have_count(0)
    print('PASS: bounded sale search, scroll reset, accent-insensitive lookup and repeat barcode scan')


def run_interactions(page, url, artifacts):
    page.goto(url, wait_until='networkidle')
    expenses = page.locator('.history-tabs button').filter(has_text='Gastos')
    expect(expenses).to_contain_text('54')
    expenses.click()
    expense_search = page.get_by_role('textbox', name='Buscar gastos')
    expense_search.fill('insumos 53')
    expect(page.get_by_role('button', name='Ver o editar gasto #8453')).to_be_visible()
    expect(page.locator('.history-header-summary')).to_contain_text('2.030')
    page.get_by_role('button', name='Ventas', exact=False).first.click()
    expect(expenses.locator('span').last).to_have_text('1')
    expenses.click()
    expect(expense_search).to_have_value('insumos 53')
    expect(page.get_by_role('button', name='Ver o editar gasto #8453')).to_be_visible()
    page.get_by_role('button', name='Limpiar filtros', exact=True).click()
    expect(expenses).to_contain_text('54')
    print('PASS: expense counts exclude tests before opening and preserve active filters on return')
    for section in ['ventas', 'gastos']:
        page.get_by_role('button', name=section.capitalize(), exact=False).first.click()
        period = page.get_by_label(f'Período de {section}', exact=True)
        start = page.get_by_label(f'Fecha inicial de {section}', exact=True)
        end = page.get_by_label(f'Fecha final de {section}', exact=True)
        period.select_option('today')
        expect(page.locator('.history-header-summary')).to_contain_text('filtrad')
        end.fill('2000-01-01')
        expect(page.get_by_text('Las fechas no coinciden con el período elegido.', exact=False)).to_be_visible()
        start.fill('2000-01-02')
        expect(page.get_by_text('La fecha «Desde» no puede ser posterior a «Hasta».')).to_be_visible()
        page.get_by_role('button', name='Limpiar filtros', exact=True).click()
        expect(period).to_have_value('all')
        expect(start).to_have_value('')
        expect(end).to_have_value('')
        expect(page.get_by_text('Página 1 de 2', exact=True)).to_be_visible()
    print('PASS: incompatible dates are explained and clearing filters restores all sales and expenses')
    # Every filter is reachable without scrolling the toolbar sideways.
    for size in [(1366, 768), (1024, 600), (390, 720)]:
        page.set_viewport_size({'width': size[0], 'height': size[1]})
        for name in ['Ventas', 'Gastos']:
            page.get_by_role('button', name=name, exact=False).first.click()
            toolbar = page.locator('.history-toolbar')
            assert toolbar.evaluate('(el) => el.scrollWidth <= el.clientWidth + 1'), (size, name)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (size, name)
            for control in toolbar.locator('input, select, button').all():
                expect(control).to_be_in_viewport()
    page.set_viewport_size({'width': 1024, 'height': 600})
    for name in ['Ventas', 'Gastos']:
        page.get_by_role('button', name=name, exact=False).first.click()
        region = page.get_by_role('region', name='Tabla de ' + name.lower())
        rows = region.locator('tbody tr')
        assert 0 < rows.count() < 50
        while rows.count() < 50:
            following = rows.nth(rows.count())
            region.evaluate('(el) => el.scrollTop = el.scrollHeight')
            expect(following).to_be_attached()
        expect(rows).to_have_count(50)
        page.get_by_role('button', name='Siguiente', exact=True).click()
        expect(rows).to_have_count(4)
        expect(rows.first).to_be_in_viewport()
        page.get_by_role('button', name='Anterior', exact=True).click()
        expect(rows.first).to_be_in_viewport()
    print('PASS: all 50 sales and expenses per page reachable, pagination returns to the top')
    page.get_by_role('button', name='Ventas', exact=False).first.click()
    search = page.get_by_role('textbox', name='Buscar ventas')
    search.fill('no existe esta venta')
    expect(page.get_by_text('No se encontraron ventas con estos filtros.')).to_be_visible()
    page.get_by_role('button', name='Limpiar filtros', exact=True).click()
    expect(search).to_have_value('')
    expect(page.get_by_role('button', name='Ver detalle de venta #5453', exact=True)).to_be_visible()
    trigger = page.get_by_role('button', name='Usuario de ventas:', exact=False)
    trigger.focus()
    page.keyboard.press('ArrowDown')
    expect(page.get_by_role('listbox', name='Usuario de ventas')).to_be_visible()
    page.keyboard.press('End')
    page.keyboard.press('Enter')
    expect(trigger).to_be_focused()
    expect(trigger).to_have_attribute('aria-expanded', 'false')
    trigger.click()
    page.keyboard.press('Escape')
    expect(trigger).to_be_focused()
    page.get_by_role('button', name='Limpiar filtros', exact=True).click()
    view_sale = page.get_by_role('button', name='Ver detalle de venta #5453', exact=True)
    view_sale.click()
    sale = page.get_by_role('dialog', name='Venta #005453')
    expect(sale).to_be_visible()
    expect(page.get_by_role('button', name='Cerrar detalle de venta')).to_be_focused()
    page.keyboard.press('Shift+Tab')
    assert sale.evaluate('(el) => el.contains(document.activeElement)')
    capture(page, artifacts, 'sale-detail-short')
    page.keyboard.press('Escape')
    expect(sale).to_have_count(0)
    expect(view_sale).to_be_focused()
    print('PASS: responsive filters, search/reset, keyboard user selection and sale dialog focus')

    check_sale_product_search(page)
    page.get_by_role('button', name='Gastos', exact=False).first.click()
    page.get_by_role('button', name='Siguiente', exact=True).click()
    expect(page.get_by_text('Página 2 de 2', exact=True)).to_be_visible()
    page.get_by_role('button', name='Anterior', exact=True).click()
    opener = page.get_by_role('button', name='Nuevo Gasto', exact=True)
    opener.click()
    dialog = page.get_by_role('dialog', name='Registrar Gasto', exact=True)
    amount = dialog.get_by_role('spinbutton', name='Monto del Gasto *', exact=True)
    expect(amount).to_be_focused()
    amount.fill('100.03')
    dialog.get_by_label('Categoría *', exact=True).select_option('Servicios/Operativos')
    dialog.get_by_label('Detalle / Nota', exact=True).fill('Compra de insumos')
    date_trigger = dialog.get_by_role('button', name='Fecha del Gasto *', exact=True)
    date_trigger.click()
    calendar = page.get_by_role('dialog', name='Elegir fecha del gasto', exact=True)
    expect(calendar).to_be_visible()
    before = page.locator('[data-calendar-date]:focus').get_attribute('data-calendar-date')
    page.keyboard.press('ArrowLeft')
    expect(page.locator(f'[data-calendar-date="{before}"]')).not_to_be_focused()
    after = page.locator('[data-calendar-date]:focus').get_attribute('data-calendar-date')
    assert after < before
    page.keyboard.press('Enter')
    expect(calendar).to_have_count(0)
    expect(date_trigger).to_be_focused()
    date_trigger.click()
    page.keyboard.press('Escape')
    expect(calendar).to_have_count(0)
    expect(dialog).to_be_visible()
    expect(date_trigger).to_be_focused()
    dialog.get_by_role('button', name='Agregar método', exact=True).click()
    dialog.get_by_role('spinbutton', name='Importe del método 1', exact=True).fill('40')
    dialog.get_by_role('spinbutton', name='Importe del método 2', exact=True).fill('60')
    expect(dialog.get_by_role('status')).to_contain_text('Falta repartir')
    submit = dialog.get_by_role('button', name='Confirmar Gasto', exact=True)
    expect(submit).to_be_disabled()
    dialog.get_by_role('spinbutton', name='Importe del método 2', exact=True).fill('60.03')
    expect(submit).to_be_enabled()
    expect(submit).to_be_in_viewport()
    capture(page, artifacts, 'expense-split-short')
    submit.focus()
    page.keyboard.press('Tab')
    expect(dialog.get_by_role('button', name='Cerrar gasto', exact=True)).to_be_focused()
    page.evaluate('window.fixtureHoldSave = true')
    submit.click()
    expect(dialog.get_by_role('button', name='Cerrar gasto', exact=True)).to_be_disabled()
    page.keyboard.press('Escape')
    expect(dialog).to_be_visible()
    assert page.evaluate('window.fixtureSaveCalls.length') == 1
    page.evaluate('window.fixtureReleaseSave()')
    expect(dialog).to_have_count(0)
    expect(opener).to_be_focused()
    saved = page.evaluate('window.fixtureSaveCalls[0]')
    assert saved['amount'] == 100.03 and saved['expenseDate'] == after
    assert saved['note'] == 'Compra de insumos' and len(saved['paymentBreakdown']) == 2
    page.evaluate('window.fixtureHoldSave = false')
    page.get_by_role('button', name='Ver o editar gasto #8400', exact=True).click()
    edit = page.get_by_role('dialog', name='Editar Gasto', exact=True)
    expect(edit.get_by_label('Monto del Gasto *', exact=True)).to_have_value('1500')
    category = edit.get_by_label('Categoría *', exact=True)
    expect(category).to_have_value('Gastos Operativos')
    category.select_option('Servicios/Operativos')
    category.select_option('Gastos Operativos')
    expect(category).to_have_value('Gastos Operativos')
    page.keyboard.press('Escape')
    expect(edit).to_have_count(0)
    print('PASS: expense calendar, split validation, save lock, stored payload, editing and focus restoration')

    for theme in ['light', 'dark']:
        page.evaluate('(theme) => document.documentElement.dataset.theme = theme', theme)
        for size in [(1024, 600), (390, 720)]:
            page.set_viewport_size({'width': size[0], 'height': size[1]})
            opener.click()
            expect(dialog).to_be_in_viewport(ratio=1)
            expect(dialog.get_by_role('button', name='Confirmar Gasto', exact=True)).to_be_in_viewport()
            capture(page, artifacts, f'expense-{theme}-{size[0]}')
            page.keyboard.press('Escape')
    page.get_by_role('button', name='Cierres', exact=True).click()
    for theme in ['light', 'dark']:
        page.evaluate('(theme) => document.documentElement.dataset.theme = theme', theme)
        page.set_viewport_size({'width': 390, 'height': 720})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        capture(page, artifacts, f'reports-{theme}-390')
    page.get_by_role('searchbox', name='Buscar cierres').fill('inexistente')
    expect(page.get_by_text('No hay cierres con estos filtros', exact=True)).to_be_visible()
    page.get_by_role('button', name='Limpiar filtros de cierres').click()
    page.set_viewport_size({'width': 1024, 'height': 600})
    report_button = page.get_by_role('button', name='Ver detalle', exact=False).first
    report_button.click()
    report = page.get_by_role('dialog', name='Visualización de Reporte')
    expect(report).to_be_visible()
    expect(page.get_by_role('button', name='Cerrar reporte')).to_be_focused()
    page.get_by_role('button', name='Imprimir / PDF').click(trial=True)
    capture(page, artifacts, 'report-preview-short')
    # En la aplicación real la zona de trabajo completa se oculta al imprimir.
    page.locator('#root').evaluate("el => el.classList.add('print:hidden')")
    page.emulate_media(media='print')
    expect(page.locator('#root')).not_to_be_visible()
    expect(page.locator('#printable-report')).to_be_visible()
    expect(page.locator('#printable-report')).to_contain_text('Balance Financiero')
    assert page.locator('#printable-report').evaluate('(el) => el.clientHeight > 0 && el.scrollWidth <= el.clientWidth + 1')
    assert page.locator('#printable-report').evaluate("""(el) => {
        const paper = getComputedStyle(el);
        const layers = el.querySelectorAll('table, tbody, tbody tr, tbody td');
        return paper.backgroundColor === 'rgb(255, 255, 255)' && paper.boxShadow === 'none' &&
            [...layers].every(node => getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)');
    }""")
    assert page.locator('.report-preview').evaluate('(el) => getComputedStyle(el).maxHeight') == 'none'
    expect(page.get_by_role('button', name='Cerrar reporte')).not_to_be_visible()
    page.emulate_media(media='screen')
    page.locator('#root').evaluate("el => el.classList.remove('print:hidden')")
    page.keyboard.press('Escape')
    expect(report).to_have_count(0)
    expect(report_button).to_be_focused()
    page.evaluate("""() => {
      const days = Array.from({length: 20}, (_, i) => ({
        id: i + 1, date: '2026-11-' + String(30 - i).padStart(2, '0'), type: 'Manual',
        totalSales: 2400, closeTime: '10:00',
      }));
      window.fixtureSetReports([...days, {...days[14], id: 21, totalSales: 1300, closeTime: '18:00'}]);
    }""")
    days = page.locator('.report-day-card')
    expect(days.nth(14)).to_contain_text('2 cierres')
    expect(days.nth(14)).to_contain_text('3.700')
    expect(page.get_by_text('Mostrando 16 de 21 cierres')).to_be_visible()
    page.locator('.reports-history-view .custom-scrollbar').evaluate('(el) => el.scrollTop = el.scrollHeight')
    expect(days).to_have_count(20)
    expect(days.last).to_contain_text('11/11/26')
    expect(page.get_by_text('Mostrando 21 de 21 cierres')).to_be_visible()
    print('PASS: complete daily totals at the scroll boundary and all report days reachable')
    print('PASS: themes, short/narrow forms, closure search, accessible report preview and print overflow')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--artifacts', type=Path, default=Path(tempfile.mkdtemp(prefix='rebu-history-artifacts-')))
    parser.add_argument('--capture-only', action='store_true')
    parser.add_argument('--serve', action='store_true')
    args = parser.parse_args()
    args.artifacts.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='rebu-history-ui-') as temporary:
        public = Path(temporary)
        subprocess.run(['node', '--input-type=module', '-e', BUILD, str(public)], cwd=ROOT, check=True)
        additional = '<link rel="stylesheet" href="/harness.css">' if (public / 'harness.css').exists() else ''
        # The desktop shell has a 1024px minimum. Permit narrower isolated panels here
        # to check component overflow without changing the application's window policy.
        (public / 'index.html').write_text('<!doctype html><html lang="es" data-theme="light"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rebu - Historiales y formularios</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/base.css">' + additional + '<style>body,#root{min-width:0!important}</style><div id="root"></div><script src="/harness.js"></script></html>', encoding='utf-8')
        server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(public)))
        url = f'http://127.0.0.1:{server.server_port}/'
        try:
            if args.serve:
                print('FIXTURE_URL=' + url, flush=True)
                server.serve_forever()
            else:
                Thread(target=server.serve_forever, daemon=True).start()
                with sync_playwright() as playwright:
                    browser = playwright.chromium.launch(headless=True)
                    try:
                        context = browser.new_context(viewport={'width': 1366, 'height': 768}, locale='es-AR', timezone_id='America/Argentina/Buenos_Aires')
                        check(context.new_page(), url, args.artifacts, args.capture_only)
                    finally:
                        browser.close()
        finally:
            if not args.serve:
                server.shutdown()
            server.server_close()


if __name__ == '__main__':
    main()
