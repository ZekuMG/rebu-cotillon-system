"""Deterministic pending/error/retry checks against the real dialog components."""
import os
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

out = Path('test-results/product-deposits-harness')
out.mkdir(parents=True, exist_ok=True)
subprocess.run(['node', '--input-type=module', '-'], input="""
import { build } from 'esbuild';
await build({ entryPoints: ['scripts/product-deposits-harness.jsx'], bundle: true, outfile: 'test-results/product-deposits-harness/harness.js', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' } });
""", text=True, check=True)
origin = os.environ.get('REBU_TEST_URL', 'http://127.0.0.1:5174')

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width": 1200, "height": 800})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/deposit-harness', lambda route: route.fulfill(content_type='text/html', body='<html><body><div id="root"></div></body></html>'))
    page.goto(origin + '/deposit-harness', wait_until='networkidle')
    page.add_style_tag(path=str(out / 'harness.css'))
    page.add_script_tag(path=str(out / 'harness.js'))

    for kind in ['create', 'payment']:
        page.evaluate("Object.assign(window.depositHarness,{saves:0,closes:0,mode:'reject',release:null})")
        page.get_by_role('button', name='Probar alta' if kind == 'create' else 'Probar cobro', exact=True).click()
        dialog = page.get_by_role('dialog')
        if kind == 'create':
            dialog.get_by_role('button', name='Socio de prueba', exact=False).click()
            dialog.get_by_role('button', name='Agregar Producto de prueba', exact=True).click()
        dialog.evaluate('(form)=>{form.requestSubmit();form.requestSubmit();}')
        expect(dialog).to_have_attribute('aria-busy', 'true')
        expect(dialog.get_by_role('spinbutton', name='Monto de prueba', exact=True)).to_be_disabled()
        expect(dialog.locator('header button')).to_be_disabled()
        page.keyboard.press('Escape')
        assert page.evaluate('window.depositHarness.saves') == 1
        assert page.evaluate('window.depositHarness.closes') == 0
        page.evaluate('window.depositHarness.release()')
        expect(page.get_by_role('alertdialog')).to_be_visible()
        expect(page.get_by_role('button', name='Entendido', exact=True)).to_be_focused()
        page.keyboard.press('Tab')
        expect(page.get_by_role('button', name='Entendido', exact=True)).to_be_focused()
        page.keyboard.press('Escape')
        expect(page.get_by_role('alertdialog')).not_to_be_visible()
        expect(dialog).to_be_visible()
        expect(dialog.get_by_role('alert')).to_contain_text('Intentá nuevamente')
        expect(dialog.get_by_role('spinbutton', name='Monto de prueba', exact=True)).to_have_value('200')
        expect(dialog.get_by_role('spinbutton', name='Monto de prueba', exact=True)).to_be_enabled()
        if kind == 'create':
            # A realtime update may announce the first request's reservation
            # before its response reaches this window. Retrying must still call
            # the server with the same operation key.
            page.evaluate('window.depositHarness.setStock(0)')

        # A blocked/non-saving handler must keep the dialog open as well.
        page.evaluate("window.depositHarness.mode='empty'")
        dialog.evaluate('(form)=>form.requestSubmit()')
        page.evaluate('window.depositHarness.release()')
        expect(dialog.locator('footer [role=alert]')).to_contain_text('no se guardó')
        expect(dialog).to_be_visible()

        page.evaluate("window.depositHarness.mode='success'")
        dialog.evaluate('(form)=>{form.requestSubmit();form.requestSubmit();}')
        page.evaluate('window.depositHarness.release()')
        expect(dialog).not_to_be_visible()
        assert page.evaluate('window.depositHarness.saves') == 3
        assert page.evaluate('window.depositHarness.closes') == 1
    assert not errors, errors
    browser.close()
    print('PASS: create/payment dialogs prevent duplicate saves, block closing while pending, keep data after errors/null results, and allow a successful retry.')
