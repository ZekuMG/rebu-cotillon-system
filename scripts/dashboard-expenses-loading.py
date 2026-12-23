"""Real App regression: expense results must not wait for other dashboard reads.

Run with Vite on 127.0.0.1:5174. All remote traffic uses local fixtures.
"""
import importlib.util
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from time import monotonic
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

sys.stdout.reconfigure(encoding='utf-8')
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('offline_fixture', ROOT / 'scripts/offline-actions-smoke.py')
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
OUTPUT = ROOT / '.codex-tmp/dashboard-expenses-loading'
OUTPUT.mkdir(parents=True, exist_ok=True)


def scenario(browser, *, empty=False, cached=False, late_failure=False):
    context = browser.new_context(viewport={'width': 1366, 'height': 900}, timezone_id='America/Argentina/Buenos_Aires')
    page = context.new_page()
    page.set_default_timeout(8000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    base.fixture(page)
    page.add_init_script("""
      localStorage.removeItem('party_cloud_snapshot_dashboard_v2');
      localStorage.removeItem('party_cloud_snapshot_transactions_v1');
    """)
    now = datetime.now(timezone.utc)
    rows = [] if empty else [{
        'id': 27, 'created_at': now.isoformat(), 'expense_date': now.astimezone(timezone(timedelta(hours=-3))).date().isoformat(),
        'amount': 1250.50, 'description': 'Flete diario', 'category': 'Transporte', 'payment_method': 'Efectivo',
    }]
    if cached:
        page.add_init_script("localStorage.setItem('party_cloud_snapshot_dashboard_v2', " + json.dumps(json.dumps({
            'savedAt': now.isoformat(), 'dashboardScope': 'partial',
            'dailyLogs': [], 'expenses': [], 'pastClosures': [],
        })) + ");")
    state = {'hold': False, 'pending': [], 'calls': [], 'fail': False}

    def cloud(route):
        request = route.request
        parsed = urlparse(request.url)
        endpoint = parsed.path.split('/')[-1]
        if '/rest/v1/' not in parsed.path or request.method != 'GET':
            return route.fallback()
        state['calls'].append(endpoint)
        if state['hold'] and endpoint in ['logs', 'sales', 'cash_closures']:
            state['pending'].append(route)
            return
        if endpoint == 'expenses':
            if state['fail']:
                return route.fulfill(status=403, json={'code': '42501', 'message': 'Fixture: no autorizado'})
            params = parse_qs(parsed.query)
            result = sorted(rows, key=lambda row: row['id'], reverse=True)
            for condition in params.get('id', []):
                if condition.startswith('lt.'):
                    result = [row for row in result if row['id'] < int(condition[3:])]
                if condition.startswith('gt.'):
                    result = [row for row in result if row['id'] > int(condition[3:])]
            if int(params.get('offset', ['0'])[0]) > 0:
                result = []
            return route.fulfill(json=result)
        return route.fallback()

    page.route('https://**/*', cloud)
    try:
        page.goto(os.environ.get('REBU_QA_URL', base.URL), wait_until='domcontentloaded')
        base.login(page)
        state['hold'] = True
        started = monotonic()
        page.get_by_role('button', name=re.compile('Control de Caja')).click()
        card = page.locator('.dashboard-view [aria-busy]').filter(has=page.get_by_text(re.compile('^Gastos · ')))
        expect(card).to_be_visible(timeout=7000)
        expect(card).to_have_attribute('aria-busy', 'false', timeout=7000)
        expect(card.locator('[aria-live="polite"]')).to_contain_text('0' if empty else '1.250')
        assert len(state['pending']) > 0, 'Other dashboard queries must still be pending'
        initial_expense_pages = 1 if empty else 2
        assert state['calls'].count('expenses') == initial_expense_pages, 'Initial expense read must be deduplicated'
        elapsed = monotonic() - started
        print(f'PASS: {"empty" if empty else "populated"} expenses ready in {elapsed:.2f}s while {len(state["pending"])} other queries remain pending (cache={cached})')
        page.screenshot(path=str(OUTPUT / f'{"empty" if empty else "populated"}-cache-{cached}.png'))

        if not empty:
            # A failed history read must not present the daily amount as the weekly total.
            state['fail'] = True
            page.get_by_role('button', name='Semana', exact=True).click()
            expect(card.get_by_role('button', name=re.compile('^Reintentar datos de'))).to_be_visible(timeout=7000)
            expect(card.locator('[aria-live="polite"][aria-atomic="true"]')).to_have_text('Historial incompleto')
            state['fail'] = False
            rows.append({**rows[0], 'id': 28, 'amount': 340, 'description': 'Segundo flete'})
            before = len(state['calls'])
            card.get_by_role('button', name=re.compile('^Reintentar datos de')).click()
            expect(card).to_have_attribute('aria-busy', 'false', timeout=7000)
            expect(card.locator('[aria-live="polite"][aria-atomic="true"]')).to_contain_text('1.590')
            expect(card.get_by_role('button', name=re.compile('Actualizar|Reintentar'))).to_have_count(0)
            assert set(state['calls'][before:]) == {'expenses'}, state['calls'][before:]
            assert state['pending'], 'Refresh must finish before other queries'
            snapshot = page.evaluate("JSON.parse(localStorage.getItem('party_cloud_snapshot_dashboard_v2'))")
            assert snapshot['expensesScope'] == 'full'
            assert len(snapshot['expenses']) == 2
            print('PASS: incomplete week is marked, expense-only retry restores the total and full cache')

        # Completing late unrelated queries must not restore an old expense snapshot.
        state['hold'] = False
        if late_failure:
            page.evaluate("""() => {
                const key = 'party_cloud_snapshot_dashboard_v2';
                const old = JSON.parse(localStorage.getItem(key));
                old.expenses = [];
                localStorage.setItem(key, JSON.stringify(old));
            }""")
        for route in state['pending']:
            if late_failure and urlparse(route.request.url).path.endswith('/cash_closures'):
                route.fulfill(status=403, json={'code': '42501', 'message': 'Fixture: consulta ajena a gastos denegada'})
            else:
                route.fulfill(json=[])
        state['pending'].clear()
        page.wait_for_load_state('networkidle')
        expect(card).to_have_attribute('aria-busy', 'false')
        expect(card.locator('[aria-live="polite"][aria-atomic="true"]')).to_contain_text('0' if empty else '1.590')
        assert not errors, errors
        print(f'PASS: late sales/logs/closures {"failures" if late_failure else "responses"} preserve the current expense result')
    finally:
        state['hold'] = False
        for route in state['pending']:
            try:
                route.abort()
            except Exception:
                pass
        context.close()


if __name__ == '__main__':
    with sync_playwright() as playwright:
        executable = os.environ.get('REBU_QA_CHROMIUM')
        browser = playwright.chromium.launch(**({'executable_path': executable} if executable else {}))
        try:
            scenario(browser)
            scenario(browser, empty=True)
            scenario(browser, empty=True, cached=True)
            scenario(browser, late_failure=True)
        finally:
            browser.close()
