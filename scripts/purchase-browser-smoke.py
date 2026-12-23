"""Real Auth/RPC/Storage checks on an isolated QA board. No stock is changed.

Run with the bundled Python 3.12 and output/purchases-python dependencies. Disposable
credentials stay in subprocess pipes and browser memory; only screenshots and a
non-secret recovery manifest are written to disk.
"""
import base64
import json
import os
import re
import struct
import subprocess
import sys
import uuid
import zlib
from datetime import datetime, timezone
from pathlib import Path

dependencies = os.environ.get('REBU_PURCHASE_PLAYWRIGHT_DIR') or ('output/purchases-python' if Path('output/purchases-python/playwright/sync_api/__init__.py').exists() else 'output/mobile-python')
sys.path.insert(0, str(Path(dependencies).resolve()))
from playwright.sync_api import sync_playwright, expect

ORIGIN = os.environ.get('REBU_PURCHASE_TEST_URL', 'http://127.0.0.1:4177')
BROWSER = os.environ.get('REBU_PURCHASE_TEST_BROWSER', 'chromium')
OUT = Path('output/purchases-qa') / BROWSER / os.environ.get('REBU_PURCHASE_TEST_SCENARIO', 'smoke')
OUT.mkdir(parents=True, exist_ok=True)

def fixture_command(action, data=None):
    result = subprocess.run(['node', 'scripts/purchase-browser-fixture.mjs', action], input=json.dumps(data or {}), capture_output=True, text=True, encoding='utf-8', timeout=90)
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or 'QA fixture failed')
    return json.loads(result.stdout)

def png():
    def chunk(kind, value):
        return struct.pack('>I', len(value)) + kind + value + struct.pack('>I', zlib.crc32(kind + value) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 4, 4, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress((b'\0' + b'\xd9\x46\xef' * 4) * 4)) + chunk(b'IEND', b'')

fixture = fixture_command('prepare')
assert fixture['source_key'].startswith('qa:purchase-browser-test:')
checks = 0
def check(condition, description):
    global checks
    if not condition:
        raise AssertionError(description)
    checks += 1
    print('PASS:', description, flush=True)

try:
    with sync_playwright() as p:
        if BROWSER not in ('chromium', 'webkit'):
            raise RuntimeError('Unsupported QA browser')
        browser = getattr(p, BROWSER).launch(headless=True)
        contexts = []
        errors = []
        def context(role):
            c = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=1, is_mobile=True, has_touch=True, timezone_id='America/Argentina/Buenos_Aires')
            # Add the supported board parameter before fetch creates a Request.
            # Transport-level route.continue body overrides differ across
            # engines/service workers and can turn a real RPC error into a
            # synthetic network failure. Auth and responses remain untouched.
            c.add_init_script("""((board) => {
              const original = window.fetch.bind(window);
              window.fetch = (input, options = {}) => {
                const url = new URL(typeof input === 'string' ? input : input.url, location.href);
                if (/\\/rpc\\/rebu_purchase_(state|history)$/.test(url.pathname)) {
                  const body = JSON.parse(options.body || '{}');
                  options = { ...options, body: JSON.stringify({ ...body, p_board_id: board }) };
                }
                return original(input, options);
              };
            })(""" + json.dumps(fixture['board_id']) + ');')
            page = c.new_page()
            page.qa_network = []
            def response_log(response):
                if '/rpc/rebu_purchase_' in response.url:
                    page.qa_network.append({'path': response.url.rsplit('/', 1)[-1], 'status': response.status})
            def failed_log(request):
                if '/rpc/rebu_purchase_' in request.url:
                    page.qa_network.append({'path': request.url.rsplit('/', 1)[-1], 'failed': request.failure})
            page.on('response', response_log)
            page.on('requestfailed', failed_log)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(ORIGIN)
            page.wait_for_load_state('networkidle')
            user = fixture['users'][role]
            page.get_by_role('button', name=user['name'], exact=True).click()
            page.get_by_label('Contraseña', exact=True).fill(user['password'])
            page.get_by_role('button', name='Ingresar a Rebu Compras', exact=True).click()
            expect(page.get_by_role('heading', name='Casa Alberto', exact=True)).to_be_visible(timeout=30000)
            contexts.append(c)
            return c, page
        def token(page):
            return page.evaluate("JSON.parse(localStorage.getItem('rebu-compras-auth-v1')).access_token")
        def act(c, page, role, action, payload):
            response = c.request.post(f"{fixture['url']}/rest/v1/rpc/rebu_purchase_act", headers={'apikey': fixture['key'], 'authorization': f'Bearer {token(page)}'}, data={'p_operation_id': str(uuid.uuid4()), 'p_board_id': fixture['board_id'], 'p_action': action, 'p_payload': dict(payload, actor_auth_id=fixture['users'][role]['auth_id'])})
            return response
        def state(c, page):
            response = c.request.post(f"{fixture['url']}/rest/v1/rpc/rebu_purchase_state", headers={'apikey': fixture['key'], 'authorization': f'Bearer {token(page)}'}, data={'p_board_id': fixture['board_id']})
            assert response.ok, 'Real state RPC failed'
            return response.json()['board']
        def synced(page):
            # Saving is asynchronous: the modal closes only after the durable
            # local write. Checking an absent banner before that can pass early.
            expect(page.get_by_role('dialog')).to_have_count(0, timeout=20000)
            try:
                expect(page.locator('.sync-banner')).to_have_count(0, timeout=45000)
            except Exception:
                print('Queue diagnostic:', page.locator('.sync-banner').all_text_contents(), flush=True)
                print('RPC diagnostic:', page.qa_network[-20:], flush=True)
                print('Operation diagnostic:', page.evaluate("""async () => {
                  const db = await new Promise((resolve,reject)=>{const r=indexedDB.open('rebu-compras-v1');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
                  return await new Promise((resolve)=>{const r=db.transaction('outbox').objectStore('outbox').getAll();r.onsuccess=()=>{resolve(r.result.map(o=>({action:o.action,conflict:o.conflict})));db.close()}});
                }"""), flush=True)
                raise
        def source_items(quantity=4):
            return [
                {'id': 'ca:qa1', 'title': 'Globo estrella dorada x12', 'code': 'QA001', 'quantity': quantity, 'price': 150000, 'pack_size': 12, 'presentation': 'Paquete x12', 'image_url': ''},
                {'id': 'ca:qa2', 'title': 'Velita cumpleaños azul x6', 'code': 'QA002', 'quantity': 3, 'price': 80000, 'pack_size': 6, 'presentation': 'Paquete x6', 'image_url': ''},
            ]

        if os.environ.get('REBU_PURCHASE_TEST_SCENARIO') == 'conflicts':
            from purchase_browser_conflicts import run_conflicts
            run_conflicts(fixture, context, act, state, synced, check)
            browser.close()
            print(f'PASS: {checks} real {BROWSER} conflict-recovery checks.')
            raise SystemExit(0)

        viewer, view_page = context('viewer')
        expect(view_page.get_by_text('Globo estrella dorada x12', exact=True)).to_be_visible()
        expect(view_page.get_by_role('button', name='Iniciar compra', exact=True)).to_have_count(0)
        check(act(viewer, view_page, 'viewer', 'start', {}).status == 403, 'Viewer cannot start a real purchase')

        buyer, page = context('buyer')
        page.screenshot(path=str(OUT / '01-lista.png'), full_page=True)
        page.get_by_role('button', name='Iniciar compra', exact=True).click()
        first = page.locator('article.product-row').filter(has_text='Globo estrella dorada x12')
        expect(first.get_by_role('button', name='Registrar compra', exact=True)).to_be_visible(timeout=20000)
        first.get_by_role('button', name='Registrar compra', exact=True).click()
        dialog = page.get_by_role('dialog', name='Registrar compra', exact=True)
        dialog.get_by_label(re.compile('Cantidad comprada')).fill('1')
        dialog.get_by_label(re.compile('Precio pagado por paquete')).fill('1450')
        dialog.get_by_label(re.compile('Nota')).fill('Uno de dos paquetes')
        dialog.get_by_role('button', name='Guardar registro', exact=True).click()
        synced(page)
        check(state(buyer, page)['items']['ca:qa1']['progress']['quantity'] == 1, 'Real progress saved')

        planner, plan_page = context('planner')
        response = act(planner, plan_page, 'planner', 'source_snapshot', {'verified_cart': True, 'captured_at': datetime.now(timezone.utc).isoformat(), 'items': source_items()})
        check(response.ok, 'Real source update accepted')
        check(response.json()['board']['items']['ca:qa1']['quantity'] == 2, 'Source does not overwrite active shopping list')
        page.get_by_role('button', name=re.compile('Cambios')).click()
        expect(page.get_by_role('button', name='Aceptar', exact=True)).to_be_visible(timeout=20000)
        page.screenshot(path=str(OUT / '02-cambio-pendiente.png'), full_page=True)
        page.get_by_role('button', name='Aceptar', exact=True).click()
        expect(page.get_by_role('button', name='Aceptar', exact=True)).to_have_count(0)
        synced(page)
        current = state(buyer, page)
        check(current['items']['ca:qa1']['quantity'] == 4, 'Buyer accepted target change')
        check(current['items']['ca:qa1']['progress']['quantity'] == 1, 'Approval retained purchase progress')

        second = plan_page.locator('article.product-row').filter(has_text='Velita cumpleaños azul x6')
        second.get_by_role('button', name='Proponer cambio', exact=True).click()
        edit = plan_page.get_by_role('dialog', name='Editar lista', exact=True)
        edit.get_by_label('Paquetes', exact=True).fill('5')
        edit.get_by_role('button', name='Enviar propuesta', exact=True).click()
        synced(plan_page)
        expect(page.get_by_role('button', name='Aceptar', exact=True)).to_be_visible(timeout=20000)
        check(state(buyer, page)['items']['ca:qa2']['quantity'] == 3, 'Planner edit waits for approval')

        page.get_by_role('button', name='Lista', exact=True).click()
        page.wait_for_function('navigator.serviceWorker.controller !== null')
        buyer.set_offline(True)
        expect(page.locator('.connection')).to_contain_text('Sin conexión')
        first.get_by_role('button', name='Editar registro', exact=True).click()
        dialog = page.get_by_role('dialog', name='Registrar compra', exact=True)
        dialog.get_by_label(re.compile('Cantidad comprada')).fill('2')
        dialog.get_by_label(re.compile('Precio pagado por paquete')).fill('1475')
        dialog.get_by_label(re.compile('Nota')).fill('Registrado sin señal')
        dialog.get_by_role('button', name='Guardar registro', exact=True).click()
        page.get_by_role('button', name=re.compile('Cambios')).click()
        page.get_by_role('button', name='Aceptar', exact=True).click()
        page.get_by_role('button', name='Lista', exact=True).click()
        first.get_by_role('button', name='Reemplazar', exact=True).click()
        edit = page.get_by_role('dialog', name='Agregar reemplazo', exact=True)
        edit.get_by_label('Nombre', exact=True).fill('Globo estrella plateada x12')
        edit.get_by_label('Presentación', exact=True).fill('Paquete x12')
        edit.get_by_label('Paquetes', exact=True).fill('1')
        edit.get_by_label(re.compile('Unidades por paquete')).fill('12')
        edit.get_by_label(re.compile('Precio por paquete')).fill('1490')
        edit.locator('input[type=file]').set_input_files({'name': 'foto-prueba.png', 'mimeType': 'image/png', 'buffer': png()})
        expect(edit.get_by_text('Foto preparada · cambiar', exact=True)).to_be_visible()
        edit.get_by_role('button', name='Guardar en la lista', exact=True).click()
        replacement = page.locator('article.product-row').filter(has_text='Globo estrella plateada x12')
        expect(replacement).to_be_visible()
        replacement.get_by_role('button', name='Registrar compra', exact=True).click()
        dialog = page.get_by_role('dialog', name='Registrar compra', exact=True)
        dialog.get_by_label(re.compile('Precio pagado por paquete')).fill('1490')
        dialog.get_by_role('button', name='Guardar registro', exact=True).click()
        page.screenshot(path=str(OUT / '03-sin-conexion.png'), full_page=True)
        page.reload()
        expect(page.get_by_role('heading', name='Casa Alberto', exact=True)).to_be_visible(timeout=15000)
        page.get_by_role('button', name='Todos', exact=True).click()
        expect(page.get_by_text('Registrado sin señal', exact=True)).to_be_visible()
        expect(page.get_by_text('Globo estrella plateada x12', exact=True)).to_be_visible()
        check(True, 'Offline reload retained records, proposal approval, manual replacement and photo')

        page.evaluate("""() => {
          const original = window.fetch.bind(window);
          window.__qaLossUsed = false;
          window.fetch = async (input, options = {}) => {
            const url = new URL(typeof input === 'string' ? input : input.url, location.href);
            const target = /\\/rpc\\/rebu_purchase_act$/.test(url.pathname) && JSON.parse(options.body || '{}').p_action === 'progress';
            if (target && !window.__qaLossUsed) {
              window.__qaLossUsed = true;
              const response = await original(input, options);
              if (!response.ok) return response;
              await response.text();
              throw new TypeError('Failed to fetch: simulated lost response after commit');
            }
            return original(input, options);
          };
        }""")
        buyer.set_offline(False)
        synced(page)
        current = state(buyer, page)
        check(page.evaluate('window.__qaLossUsed'), 'Simulated lost response after real server commit')
        check(current['items']['ca:qa1']['progress']['quantity'] == 2, 'Retry did not duplicate bought quantities')
        check(current['items']['ca:qa1']['progress']['version'] == 2, 'Idempotent retry did not apply progress twice')
        check(current['items']['ca:qa2']['quantity'] == 5, 'Offline approval synchronized')
        manual = next(i for i in current['items'].values() if i['id'].startswith('manual:'))
        check(manual['progress']['quantity'] == 1 and manual['replaces_id'] == 'ca:qa1', 'Offline replacement bought and linked')
        check(bool(manual['photo_path']), 'Manual photo stored privately')

        view_page.reload()
        view_page.get_by_role('button', name='Todos', exact=True).click()
        picture = view_page.locator('article.product-row').filter(has_text='Globo estrella plateada x12').locator('img')
        expect(picture).to_be_visible(timeout=20000)
        expect(picture).to_have_js_property('naturalWidth', 4, timeout=20000)
        check(picture.evaluate('(img) => img.naturalWidth > 0'), 'Another authorized user downloaded the private photo')
        photo_url = f"{fixture['url']}/storage/v1/object/rebu-purchase-photos"
        delete = buyer.request.delete(photo_url, headers={'apikey': fixture['key'], 'authorization': f'Bearer {token(page)}'}, data={'prefixes': [manual['photo_path']]})
        read_photo = buyer.request.get(f"{fixture['url']}/storage/v1/object/authenticated/rebu-purchase-photos/{manual['photo_path']}", headers={'apikey': fixture['key'], 'authorization': f'Bearer {token(page)}'})
        check(read_photo.ok, 'Referenced photo cannot be deleted, even by its uploader')

        page.get_by_role('button', name='Lista', exact=True).click()
        page.get_by_role('button', name='Revisar y finalizar compra', exact=True).click()
        finish = page.get_by_role('dialog', name='Finalizar compra', exact=True)
        finish.get_by_label(re.compile('Total final del comprobante')).fill('6000')
        finish.get_by_label(re.compile('Detalle de los ajustes')).fill('Total final del comprobante, con ajustes')
        finish.get_by_label(re.compile('Velita cumpleaños azul')).check()
        finish.get_by_role('button', name='Guardar compra en el historial', exact=True).click()
        expect(page.get_by_role('heading', name='Historial', exact=True)).to_be_visible(timeout=30000)
        history_row = page.locator('.history-row').first
        expect(history_row).to_contain_text('6.000')
        history_row.click()
        detail = page.get_by_role('dialog', name='Detalle de compra', exact=True)
        expect(detail.get_by_text('Globo estrella plateada x12', exact=True)).to_be_visible()
        expect(detail.get_by_text('Registrado sin señal', exact=True)).to_be_visible()
        page.screenshot(path=str(OUT / '04-historial.png'), full_page=True)
        detail.get_by_role('button', name='Cerrar', exact=True).click()
        page.get_by_role('button', name='Lista', exact=True).click()
        page.get_by_role('button', name='Todos', exact=True).click()
        expect(page.locator('article.product-row')).to_have_count(1)
        check(state(buyer, page)['items']['ca:qa2']['quantity'] == 5, 'Only selected missing quantities carried to the next list')
        check(not errors, 'No unhandled browser errors: ' + str(errors))
        page.screenshot(path=str(OUT / '05-proxima-compra.png'), full_page=True)
        for width, height in [(320, 740), (768, 1024), (844, 390)]:
            page.set_viewport_size({'width': width, 'height': height})
            check(page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), f'No horizontal overflow at {width}px')
        browser.close()
        print(f'PASS: {checks} real {BROWSER} browser checks (Auth, RPC, offline/reload, lost response, photos, approval, history, carryover).')
except Exception as cause:
    error = str(cause)
    for user in fixture['users'].values():
        error = error.replace(user['password'], '[redacted]')
    raise AssertionError(error) from None
finally:
    cleanup = fixture_command('cleanup-data', fixture)
    if cleanup['photos']:
        fixture_command('cleanup-files', dict(fixture, photos=cleanup['photos']))
    fixture_command('cleanup-users', fixture)
    print('QA identities, isolated board, purchases and uploaded photos removed.')
