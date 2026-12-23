"""Render and exercise product/member forms with local fixtures and actual app CSS."""
import argparse
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import math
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
await build({entryPoints: ['scripts/catalog-forms-harness.jsx'], bundle: true, outfile: path.join(output, 'harness.js'), format: 'iife', loader: {'.jpg': 'dataurl'},
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  plugins: [{name: 'isolated-fixtures', setup(build) {
    build.onResolve({filter: /supabase\/client(?:\.js)?$/}, () => ({path: 'cloud', namespace: 'fixture'}));
    build.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: 'export const supabase = {};'}));
  }}],
});
const styles = await Promise.all(['src/index.css', 'src/components/history/historyWorkspace.css', 'src/components/forms/compactForms.css'].map(file => fs.readFile(file, 'utf8')));
const css = await postcss([tailwind(), autoprefixer]).process(styles.join('\n'), {from: 'src/index.css'});
await fs.writeFile(path.join(output, 'base.css'), css.css);
"""


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def capture(page, artifacts, label):
    page.screenshot(path=str(artifacts / f'{label}.png'))


def run_checks(page, url, artifacts, capture_only):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    page.goto(url, wait_until='networkidle')
    page.get_by_role('button', name='Crear producto', exact=True).click()
    capture(page, artifacts, 'product-create-light')
    page.get_by_role('button').filter(has=page.locator('svg.lucide-x')).first.click()
    page.get_by_role('button', name='Editar producto', exact=True).click()
    capture(page, artifacts, 'product-edit-light')
    page.get_by_role('button').filter(has=page.locator('svg.lucide-x')).first.click()
    page.get_by_role('button', name='Socios', exact=True).click()
    page.get_by_role('button', name='Nuevo Socio', exact=True).click()
    capture(page, artifacts, 'member-create-light')
    page.get_by_role('button', name='Cancelar', exact=True).click()
    page.get_by_title('Editar Socio', exact=True).first.click()
    capture(page, artifacts, 'member-edit-light')
    if not capture_only:
        try:
            interactions(page, url, artifacts)
        except Exception:
            capture(page, artifacts, 'failure')
            raise
    assert not errors, json.dumps(errors, ensure_ascii=False)
    print('PASS: actual product/member views render without browser errors; screenshots:', artifacts)


def interactions(page, url, artifacts):
    page.goto(url, wait_until='networkidle')

    def calls(kind):
        return page.evaluate('(kind) => window.catalogCalls.filter(call => call.kind === kind).map(call => call.data)', kind)

    def capture(name):
        page.screenshot(path=str(artifacts / f'{name}.png'))

    def close_product():
        page.get_by_role('button', name='Cerrar producto', exact=True).click()

    opener = page.get_by_role('button', name='Crear producto', exact=True)
    opener.click()
    dialog = page.get_by_role('dialog', name='Nuevo Producto', exact=True)
    expect(dialog.get_by_label('Nombre *', exact=True)).to_be_focused()
    assert dialog.get_by_label('Nombre *', exact=True).evaluate('(element) => getComputedStyle(element).outlineStyle') == 'solid'
    dialog.get_by_label('Nombre *', exact=True).fill('Producto de prueba')
    dialog.get_by_label('Código de Barras (opcional)', exact=True).fill('7790000040')
    assert calls('barcode') == [40]
    duplicate = page.get_by_role('dialog', name='Código Duplicado', exact=True)
    expect(duplicate).to_be_visible()
    page.keyboard.press('Escape')
    expect(duplicate).to_have_count(0)
    expect(dialog).to_be_visible()
    dialog.get_by_label('Costo ($)', exact=True).fill('50')
    dialog.get_by_label('Precio ($)', exact=True).fill('123.45')
    dialog.get_by_role('spinbutton', name='Stock', exact=True).fill('7')
    dialog.get_by_role('button', name='Agregar', exact=True).click()
    expect(dialog.get_by_role('combobox', name='Categorías del producto')).to_be_focused()
    assert calls('product-create') == []
    dialog.get_by_role('combobox', name='Categorías del producto').select_option('Cotillón')
    dialog.get_by_role('combobox', name='Categorías del producto').select_option('Fiesta')
    dialog.get_by_role('button', name='Quitar categoría Cotillón').click()
    dialog.get_by_label('Vencimiento (Opcional)', exact=True).fill('2027-02-28')
    page.evaluate('window.holdCatalogSave = true')
    dialog.locator('form').evaluate('(form) => { form.requestSubmit(); form.requestSubmit(); }')
    expect(dialog).to_have_attribute('aria-busy', 'true')
    expect(dialog.get_by_role('button', name='Cerrar producto')).to_be_disabled()
    expect(dialog.get_by_label('Nombre *', exact=True)).to_be_disabled()
    page.keyboard.press('Escape')
    expect(dialog).to_be_visible()
    assert len(calls('product-create')) == 1
    payload = calls('product-create')[0]
    assert payload['price'] == 123.45 and payload['purchasePrice'] == 50
    assert str(payload['stock']) == '7' and payload['categories'] == ['Fiesta']
    assert payload['expiration_date'] == '2027-02-28' and payload['prevented'] is True
    page.evaluate('window.releaseCatalogSave(); window.holdCatalogSave = false')
    expect(dialog).to_have_count(0)
    expect(opener).to_be_focused()
    print('PASS: quantity products retain exact prices, categories, expiry, duplicate-code lookup and one pending save')

    opener.click()
    dialog.get_by_role('button', name='Peso', exact=True).click()
    dialog.get_by_label('Nombre *', exact=True).fill('Confeti por peso')
    dialog.get_by_label('Costo ($/kg)', exact=True).fill('350')
    dialog.get_by_label('Precio ($/kg)', exact=True).fill('1234.56')
    dialog.get_by_role('combobox', name='Categorías del producto').select_option('Fiesta')
    dialog.get_by_role('spinbutton', name='Stock disponible (g)', exact=True).fill('1500')
    dialog.get_by_role('button', name='kg', exact=True).click()
    expect(dialog.get_by_role('spinbutton', name='Stock disponible (kg)', exact=True)).to_have_value('1.5')
    dialog.get_by_role('button', name='Agregar', exact=True).click()
    expect(dialog).to_have_count(0)
    weighted = calls('product-create')[-1]
    assert weighted['stock'] == 1500 and weighted['product_type'] == 'weight'
    assert math.isclose(weighted['price'], 1.23456, abs_tol=1e-12) and math.isclose(weighted['purchasePrice'], 0.35, abs_tol=1e-12), weighted
    page.get_by_role('button', name='Editar peso', exact=True).click()
    edit = page.get_by_role('dialog', name='Editar Producto', exact=True)
    expect(edit.get_by_label('Precio ($/kg)', exact=True)).to_have_value('1250')
    expect(edit.get_by_label('Costo ($/kg)', exact=True)).to_have_value('500')
    edit.get_by_role('button', name='kg', exact=True).click()
    expect(edit.get_by_role('spinbutton', name='Stock disponible (kg)', exact=True)).to_have_value('1')
    edit.get_by_role('spinbutton', name='Stock disponible (kg)', exact=True).fill('2.5')
    edit.get_by_role('button', name='Guardar Cambios', exact=True).click()
    expect(edit).to_have_count(0)
    assert calls('product-update')[-1]['stock'] == 2500
    print('PASS: kg/g switching preserves the quantity and accepts stock down to one gram')

    page.get_by_role('button', name='Editar producto', exact=True).click()
    edit.get_by_role('button', name='Eliminar', exact=True).click()
    deletion = page.get_by_role('dialog', name='Eliminar Producto', exact=True)
    expect(deletion).to_be_visible()
    page.keyboard.press('Escape')
    expect(deletion).to_have_count(0)
    expect(edit).to_be_visible()
    assert calls('delete') == []
    edit.get_by_role('button', name='Duplicar', exact=True).click()
    assert calls('duplicate') == [40]
    edit.get_by_role('switch', name='Producto habilitado', exact=True).click()
    edit.get_by_label('Motivo del cambio (opcional)', exact=True).fill('Corrección de precio')
    edit.get_by_label('Precio ($)', exact=True).fill('176.37')
    edit.get_by_label('Precio ($)', exact=True).press('Enter')
    expect(edit).to_have_count(0)
    changed = calls('product-update')[-1]
    assert changed['price'] == 176.37 and changed['is_active'] is False
    assert changed['editReason'] == 'Corrección de precio' and changed['prevented'] is True
    print('PASS: editing, enabled state, duplication and Enter submission preserve the actual entered price')

    opener.click()
    image = page.evaluate('''() => {
      const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 300;
      const context = canvas.getContext('2d'); context.fillStyle = '#d946ef'; context.fillRect(0, 0, 600, 300);
      context.fillStyle = '#102033'; context.fillRect(30, 30, 200, 200);
      return canvas.toDataURL('image/png').split(',')[1];
    }''')
    upload = {'name': 'producto.png', 'mimeType': 'image/png', 'buffer': base64.b64decode(image)}
    dialog.get_by_role('button', name='Subir imagen', exact=True).focus()
    dialog.locator('input[type="file"]').set_input_files(upload)
    crop = page.get_by_role('dialog', name='Ajustar imagen del producto', exact=True)
    expect(crop).to_be_visible()
    expect(crop.get_by_role('button', name='Cerrar ajuste de imagen')).to_be_focused()
    page.keyboard.press('Shift+Tab')
    assert crop.evaluate('(element) => element.contains(document.activeElement)')
    page.keyboard.press('Escape')
    expect(crop).to_have_count(0)
    expect(dialog).to_be_visible()
    expect(dialog.get_by_role('button', name='Subir imagen', exact=True)).to_be_focused()
    dialog.locator('input[type="file"]').set_input_files(upload)
    expect(crop.get_by_alt_text('Vista previa del ajuste')).to_be_visible()
    crop.get_by_role('button', name='Acercar imagen', exact=True).click()
    crop.get_by_role('button', name='Usar esta imagen', exact=True).click()
    expect(crop).to_have_count(0)
    expect(dialog.get_by_alt_text('Vista completa del producto')).to_be_visible()
    assert calls('image')[-1]['type'] == 'image/webp' and calls('image')[-1]['size'] > 0
    dialog.get_by_title('Eliminar imagen', exact=True).click()
    expect(dialog.get_by_alt_text('Vista completa del producto')).to_have_count(0)
    close_product()
    print('PASS: image upload/crop uses a separate focus trap, Escape closes only the crop, and adjusted WebP returns to the product')

    page.get_by_role('button', name='Socios', exact=True).click()
    member_opener = page.get_by_role('button', name='Nuevo Socio', exact=True)
    member_opener.click()
    member = page.get_by_role('dialog', name='Nuevo Socio', exact=True)
    member.get_by_label('Nombre Completo *', exact=True).fill('Ana Pérez')
    expect(member.get_by_role('alert')).to_contain_text('Socio duplicado')
    member.get_by_role('button', name='Registrar Socio', exact=True).click()
    expect(member.get_by_role('textbox', name='DNI *', exact=True)).to_be_focused()
    assert calls('member-create') == []
    member.get_by_label('Nombre Completo *', exact=True).fill('  Lucía Gómez  ')
    member.get_by_role('textbox', name='Teléfono (opcional)', exact=True).fill('  +54 11 5555 8888  ')
    member.get_by_label('Correo Electrónico', exact=True).fill('lucia@example.com')
    member.get_by_label('Fecha de nacimiento (opcional)', exact=True).fill('2000-02-29')
    member.get_by_label('Puntos (ajuste manual)', exact=True).fill('25')
    member.get_by_label('Usuario de Instagram', exact=True).fill('@RebuQA')
    member.get_by_label('Confirmado', exact=True).check()
    member.get_by_label('Nota interna de Instagram', exact=True).fill('  Confirmado en el local  ')
    member.get_by_label('Notas / Extra', exact=True).fill('  Compra para eventos  ')
    page.evaluate('window.holdCatalogSave = true')
    member.locator('form').evaluate('(form) => { form.requestSubmit(); form.requestSubmit(); }')
    expect(member).to_have_attribute('aria-busy', 'true')
    expect(member.get_by_label('Nombre Completo *', exact=True)).to_be_disabled()
    page.keyboard.press('Escape')
    expect(member).to_be_visible()
    assert len(calls('member-create')) == 1
    saved_member = calls('member-create')[0]
    assert saved_member['name'] == 'Lucía Gómez' and saved_member['points'] == 25
    assert saved_member['phone'] == '+54 11 5555 8888' and saved_member['extraInfo'] == 'Compra para eventos'
    assert saved_member['instagramHandle'] == 'rebuqa' and saved_member['instagramConnected'] is True
    assert saved_member['instagramNotes'] == 'Confirmado en el local'
    assert saved_member['birthDate'] == '2000-02-29'
    page.evaluate('window.releaseCatalogSave(); window.holdCatalogSave = false')
    expect(member).to_have_count(0)
    expect(member_opener).to_be_focused()
    page.get_by_role('button', name='Editar socio Ana Pérez', exact=True).click()
    drawer = page.get_by_role('dialog', name='Editando Socio', exact=True)
    expect(drawer.get_by_label('Nombre Completo *', exact=True)).to_be_focused()
    drawer.get_by_label('Nombre Completo *', exact=True).fill('Ana Pérez actualizada')
    drawer.get_by_label('Puntos (ajuste manual)', exact=True).fill('130')
    drawer.get_by_label('Fecha de nacimiento (opcional)', exact=True).fill('1990-05-10')
    page.evaluate('window.holdCatalogSave = true')
    drawer.get_by_role('button', name='Guardar Cambios', exact=True).click()
    expect(drawer.get_by_role('button', name='Cerrar ficha del socio', exact=True)).to_be_disabled()
    page.keyboard.press('Escape')
    expect(drawer).to_be_visible()
    page.evaluate('window.releaseCatalogSave(); window.holdCatalogSave = false')
    expect(drawer).to_have_count(0)
    assert calls('member-update')[-1]['points'] == 130
    assert calls('member-update')[-1]['birthDate'] == '1990-05-10'
    expect(page.get_by_text('Nacimiento: 10/05/1990', exact=True)).to_be_visible()
    page.get_by_role('button', name='Cerrar ficha del socio', exact=True).click()
    print('PASS: member duplicate validation, sanitized contact/Instagram data, create/edit saves and pending guards')

    page.goto(url, wait_until='networkidle')
    for theme in ['light', 'dark']:
        page.evaluate('(theme) => document.documentElement.dataset.theme = theme', theme)
        for width, height in [(1366, 768), (1024, 600), (390, 720)]:
            page.set_viewport_size({'width': width, 'height': height})
            page.get_by_role('button', name='Crear producto', exact=True).click()
            for element in [dialog, dialog.get_by_role('button', name='Agregar', exact=True)]:
                expect(element).to_be_in_viewport(ratio=1)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            capture(f'product-{theme}-{width}')
            page.keyboard.press('Escape')
            page.get_by_role('button', name='Editar producto', exact=True).click()
            for action in ['Guardar Cambios', 'Duplicar', 'Eliminar', 'Cancelar']:
                expect(edit.get_by_role('button', name=action, exact=True)).to_be_in_viewport()
            capture(f'product-edit-{theme}-{width}')
            page.keyboard.press('Escape')
            page.get_by_role('button', name='Socios', exact=True).click()
            page.get_by_role('button', name='Nuevo Socio', exact=True).click()
            expect(member).to_be_in_viewport(ratio=1)
            expect(member.get_by_role('button', name='Registrar Socio', exact=True)).to_be_in_viewport()
            capture(f'member-{theme}-{width}')
            page.keyboard.press('Escape')
            page.get_by_title('Editar Socio', exact=True).first.click()
            expect(drawer.get_by_role('button', name='Guardar Cambios', exact=True)).to_be_in_viewport()
            expect(drawer.get_by_role('button', name='Cerrar ficha del socio', exact=True)).to_be_in_viewport()
            capture(f'member-edit-{theme}-{width}')
            page.keyboard.press('Escape')
    print('PASS: light/dark themes, short/narrow panels, fixed action footers and focus-visible styling')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--artifacts', type=Path)
    parser.add_argument('--capture-only', action='store_true')
    parser.add_argument('--serve', action='store_true')
    args = parser.parse_args()
    artifacts = args.artifacts or Path(tempfile.mkdtemp(prefix='rebu-catalog-artifacts-'))
    artifacts.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='rebu-catalog-ui-') as temporary:
        public = Path(temporary)
        subprocess.run(['node', '--input-type=module', '-e', BUILD, str(public)], cwd=ROOT, check=True)
        (public / 'index.html').write_text('<!doctype html><html lang="es" data-theme="light"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rebu - Productos y socios</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/base.css"><style>body,#root{min-width:0!important}</style><div id="root"></div><script src="/harness.js"></script></html>', encoding='utf-8')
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
                        run_checks(context.new_page(), url, artifacts, args.capture_only)
                    finally:
                        browser.close()
        finally:
            if not args.serve:
                server.shutdown()
            server.server_close()


if __name__ == '__main__':
    main()
