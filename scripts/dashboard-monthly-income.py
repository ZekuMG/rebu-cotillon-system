"""Week and month regressions against a local Vite preview with fully mocked HTTP."""
import importlib.util
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

sys.stdout.reconfigure(encoding='utf-8')
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('offline_fixture', ROOT / 'scripts/offline-actions-smoke.py')
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
URL = os.environ.get('REBU_QA_URL', 'http://127.0.0.1:5174')
OUTPUT = ROOT / '.codex-tmp/dashboard-monthly-income'
OUTPUT.mkdir(parents=True, exist_ok=True)


def sale(sale_id, date, total):
    return {
        'id': sale_id, 'created_at': date, 'total': total, 'payment_method': 'Efectivo',
        'payment_breakdown': None, 'cash_received': 0, 'cash_change': 0,
        'status': 'completed', 'voided_at': None, 'user_id': base.USER_ID, 'user_role': 'owner',
        'sale_items': [{
            'product_id': 8, 'product_title': 'Globos', 'quantity': 1, 'price': total,
            'subtotal': total, 'cost': 0, 'is_custom': False, 'is_discount': False,
            'is_combo': False, 'is_reward': False, 'product_type': 'quantity',
        }],
    }


def respond_page(route, rows):
    params = parse_qs(urlparse(route.request.url).query)
    cursor = next((int(value[3:]) for value in params.get('id', []) if value.startswith('lt.')), None)
    limit = int(params.get('limit', [200])[0])
    page = sorted((row for row in rows if cursor is None or row['id'] < cursor), key=lambda row: -row['id'])
    route.fulfill(json=page[:limit])


def scenario(browser, fail_once=False):
    context = browser.new_context(viewport={'width': 1024, 'height': 768}, timezone_id='America/Argentina/Buenos_Aires')
    page = context.new_page()
    page.set_default_timeout(12000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    base.fixture(page)
    recent = [sale(900 + i, '2026-12-12T15:00:00Z', 12) for i in range(250)]
    snapshot = {
        'savedAt': base.NOW, 'transactionsScope': 'partial',
        'transactions': [
            {'id': row['id'], 'createdAt': row['created_at'], 'total': row['total'], 'payment': 'Efectivo'}
            for row in recent
        ],
    }
    page.add_init_script(
        "localStorage.setItem('party_cloud_snapshot_transactions_v1', "
        + json.dumps(json.dumps(snapshot)) + ");"
    )
    boundary = sale(42, '2026-12-01T03:00:00Z', 1600)
    previous_month = sale(25, '2026-12-01T02:59:59Z', 2500)
    older = sale(1, '2026-11-13T02:59:59Z', 50000)
    first_pages, waiting = [], []
    state = {'hold': True}

    def cloud(route):
        request = route.request
        parsed = urlparse(request.url)
        if not parsed.path.endswith('/rest/v1/sales') or request.method != 'GET':
            return route.fallback()
        params = parse_qs(parsed.query)
        if params.get('order') != ['id.desc']:
            return route.fulfill(json=recent)
        if params.get('created_at'):
            return respond_page(route, recent)
        cursor = next((int(value[3:]) for value in params.get('id', []) if value.startswith('lt.')), 0)
        if cursor:
            return route.fulfill(json=[])
        first_pages.append(request.url)
        if state['hold']:
            waiting.append(route)
            return
        return route.fulfill(json=[*reversed(recent), boundary, previous_month, older])

    page.route('https://**/*', cloud)
    try:
        page.goto(URL + '/?demo=0', wait_until='domcontentloaded')
        base.login(page)
        page.clock.set_fixed_time(datetime(2026, 12, 12, 18, tzinfo=timezone.utc))
        page.get_by_role('button', name=re.compile('Control de Caja')).click()
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        panel = page.locator('.dashboard-view')
        bar = panel.get_by_role('group', name='Período del panel', exact=True)
        revenue = panel.locator('[aria-busy]').filter(
            has=page.get_by_text(re.compile('^Ingreso · '))
        ).locator('[aria-live][aria-atomic="true"]')
        expect(revenue).to_contain_text('3.000')
        assert not first_pages, 'Opening the dashboard must still use the recent bootstrap'

        with page.expect_request(lambda req: urlparse(req.url).path.endswith('/rest/v1/sales')
                                 and parse_qs(urlparse(req.url).query).get('order') == ['id.desc']):
            bar.get_by_role('button', name='Mes', exact=True).click()
        expect(revenue).to_have_text('Cargando ventas…')
        bar.get_by_role('button', name='Calendario', exact=True).press('Enter')
        expect(revenue).to_have_text('Cargando ventas…')
        assert len(first_pages) == 1, first_pages
        state['hold'] = False
        held = waiting.pop()
        if fail_once:
            held.fulfill(status=403, json={'code': '42501', 'message': 'fixture denied'})
            expect(revenue).to_have_text('Historial incompleto')
            panel.get_by_role('button', name='Reintentar datos de mes calendario', exact=True).click()
        else:
            held.fulfill(json=[*reversed(recent), boundary, previous_month, older])

        expect(revenue).to_contain_text('4.600')
        bar.get_by_role('button', name='Recientes', exact=True).click()
        expect(revenue).to_contain_text('7.100')
        bar.get_by_role('button', name='Calendario', exact=True).click()
        expect(revenue).to_contain_text('4.600')
        assert len(first_pages) == (2 if fail_once else 1), first_pages
        assert not errors, errors
        if fail_once:
            return

        for width, mode in [(1024, 'light'), (1366, 'dark')]:
            page.set_viewport_size({'width': width, 'height': 768})
            page.evaluate('''theme => {
              document.documentElement.dataset.theme = theme;
              document.querySelector('.app-shell').dataset.theme = theme;
            }''', mode)
            layout = bar.evaluate('''node => {
              const box = node.getBoundingClientRect();
              const items = [...node.querySelectorAll('button, p')].map(el => el.getBoundingClientRect());
              return {
                height: box.height,
                oneRow: items.every(rect => rect.top >= box.top && rect.bottom <= box.bottom),
                allVisible: items.every(rect => rect.left >= box.left && rect.right <= box.right),
              };
            }''')
            assert layout == {'height': 34, 'oneRow': True, 'allVisible': True}, layout
            bar.screenshot(path=str(OUTPUT / f'selector-{mode}-{width}.png'))
    finally:
        for route in waiting:
            try:
                route.abort()
            except Exception:
                pass
        context.close()


def weekly_scenario(browser):
    context = browser.new_context(viewport={'width': 1024, 'height': 768}, timezone_id='America/Argentina/Buenos_Aires')
    page = context.new_page()
    page.set_default_timeout(12000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    base.fixture(page)
    page.add_init_script("""
      localStorage.setItem('rebu_dashboard_range_mode_v1', 'calendar');
      for (const [key, scope] of [
        ['party_cloud_snapshot_transactions_v1', 'transactionsScope'],
        ['party_cloud_snapshot_dashboard_v2', 'dashboardScope'],
      ]) {
        const record = JSON.parse(localStorage.getItem(key) || '{}');
        record[scope] = 'partial';
        localStorage.setItem(key, JSON.stringify(record));
      }
    """)
    rows = {
        'sales': [sale(14, '2026-12-14T03:00:00Z', 5000), sale(13, '2026-12-14T02:59:59Z', 3000)],
        'expenses': [
            {'id': 14, 'created_at': '2026-12-14T10:30:00Z', 'expense_date': '2026-12-14', 'amount': 1300, 'payment_method': 'Efectivo'},
            {'id': 13, 'created_at': '2026-12-14T10:00:00Z', 'expense_date': '2026-12-13', 'amount': 700, 'payment_method': 'Efectivo'},
        ],
    }
    held = {}
    first_pages = []

    def cloud(route):
        request = route.request
        parsed = urlparse(request.url)
        endpoint = parsed.path.split('/')[-1]
        if '/rest/v1/' not in parsed.path or request.method != 'GET' or endpoint not in rows:
            return route.fallback()
        params = parse_qs(parsed.query)
        if params.get('order') != ['id.desc'] or params.get('id') or params.get('or') or params.get('created_at'):
            return route.fulfill(json=[])
        first_pages.append(endpoint)
        if first_pages.count(endpoint) == 1:
            held[endpoint] = route
            return
        return route.fulfill(json=rows[endpoint])

    page.route('https://**/*', cloud)
    try:
        page.goto(URL + '/?demo=0', wait_until='domcontentloaded')
        base.login(page)
        page.clock.set_fixed_time(datetime(2026, 12, 14, 18, tzinfo=timezone.utc))
        page.get_by_role('button', name='Control de Caja', exact=True).click()
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        panel = page.locator('.dashboard-view')
        bar = panel.get_by_role('group', name='Período del panel', exact=True)

        def card_value(label):
            return panel.locator('[aria-busy]').filter(
                has=page.get_by_text(re.compile(label))
            ).locator('[aria-live][aria-atomic="true"]')

        revenue, expenses, net = [card_value(label) for label in ('^Ingreso · ', '^Gastos · ', '^Resultado Caja$')]
        expect(revenue).to_contain_text('$0')
        assert not first_pages, 'Opening the dashboard must not force a historical read'
        expect(bar.get_by_role('button', name='Calendario', exact=True)).to_have_attribute('aria-pressed', 'true')

        def is_first_page(target, request):
            url = urlparse(request.url)
            params = parse_qs(url.query)
            return url.path.endswith('/rest/v1/' + target) and params.get('order') == ['id.desc'] and not (params.get('created_at') or params.get('or'))

        with page.expect_request(lambda req: is_first_page('sales', req)), page.expect_request(lambda req: is_first_page('expenses', req)):
            bar.get_by_role('button', name='Semana', exact=True).click()
        expect(revenue).to_have_text('Cargando ventas…')
        expect(expenses).to_have_text('Cargando gastos…')
        expect(net).to_have_text('Cargando datos…')
        expect(bar).to_contain_text('14/12/26')
        expect(panel.get_by_text('No hay pagos registrados en este período')).to_have_count(0)
        expect(panel.get_by_text('Cargando ventas…', exact=True)).to_have_count(5)
        for theme, width in [('light', 1024), ('dark', 1366)]:
            page.set_viewport_size({'width': width, 'height': 768})
            page.evaluate("""theme => {
              document.documentElement.dataset.theme = theme;
              document.querySelector('.app-shell').dataset.theme = theme;
            }""", theme)
            assert panel.locator('[aria-busy]').evaluate_all("""cards => cards.every(card => {
              const title = card.firstElementChild.getBoundingClientRect();
              const value = card.querySelector('[aria-live][aria-atomic="true"]').getBoundingClientRect();
              return title.bottom <= value.top && value.bottom <= card.getBoundingClientRect().bottom - 4;
            })"""), f'KPI text is clipped or overlaps at {width}px in {theme} theme'
            panel.screenshot(path=str(OUTPUT / f'pending-{theme}-{width}.png'))

        held.pop('sales').fulfill(json=rows['sales'])
        expect(revenue).to_contain_text('5.000')
        expect(net).to_have_text('Cargando gastos…')
        held.pop('expenses').fulfill(status=403, json={'code': '42501', 'message': 'fixture denied'})
        expect(expenses).to_have_text('Historial incompleto')
        expect(net).to_have_text('Historial incompleto')
        panel.get_by_role('button', name='Reintentar datos de semana calendario', exact=True).click()
        expect(expenses).to_contain_text('1.300')
        expect(net).to_contain_text('3.700')

        bar.get_by_role('button', name='Recientes', exact=True).click()
        expect(revenue).to_contain_text('8.000')
        expect(expenses).to_contain_text('2.000')
        bar.get_by_role('button', name='Calendario', exact=True).click()
        expect(revenue).to_contain_text('5.000')
        expect(expenses).to_contain_text('1.300')
        assert sorted(first_pages) == ['expenses', 'expenses', 'sales'], first_pages
        assert not errors, errors
        panel.screenshot(path=str(OUTPUT / 'semana-calendario-lunes.png'))
    finally:
        for route in held.values():
            try:
                route.abort()
            except Exception:
                pass
        context.close()


def coverage_scenario(browser):
    context = browser.new_context(viewport={'width': 1366, 'height': 768}, timezone_id='America/Argentina/Buenos_Aires')
    page = context.new_page()
    page.set_default_timeout(12000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    online = base.fixture(page)
    page.add_init_script("""
      localStorage.setItem('rebu_dashboard_range_mode_v1', 'calendar');
      const sales = JSON.parse(localStorage.getItem('party_cloud_snapshot_transactions_v1'));
      sales.transactionsScope = 'partial';
      sales.transactions = [{ id: 999, createdAt: '2026-12-14T15:30:00Z', total: 20000, payment: 'Efectivo' }];
      localStorage.setItem('party_cloud_snapshot_transactions_v1', JSON.stringify(sales));
      const dashboard = JSON.parse(localStorage.getItem('party_cloud_snapshot_dashboard_v2'));
      dashboard.dashboardScope = 'partial';
      localStorage.setItem('party_cloud_snapshot_dashboard_v2', JSON.stringify(dashboard));
    """)
    today = '2026-12-14'
    day_sales = [sale(900 - index, f'{today}T03:00:00Z', 20) for index in range(251)]
    day_expense = {
        'id': 5, 'created_at': '2026-12-13T22:00:00Z', 'expense_date': today,
        'amount': 400, 'payment_method': 'Efectivo',
    }
    month_expense = {**day_expense, 'id': 4, 'expense_date': '2026-12-12', 'amount': 900}
    earlier_expense = {**day_expense, 'id': 3, 'expense_date': '2026-03-12', 'amount': 700}
    missing = ['sales', 'expenses']
    period_calls, day_calls, held = [], [], {}
    sales_history = [
        *day_sales,
        sale(41, '2026-12-14T02:59:59.999Z', 600),
        sale(40, '2026-01-02T16:00:00Z', 3000),
    ]
    expenses_history = [day_expense, month_expense, earlier_expense]

    def cloud(route):
        request = route.request
        url = urlparse(request.url)
        endpoint = url.path.split('/')[-1]
        if request.method != 'GET' or endpoint not in missing or not online['online']:
            return route.fallback()
        params = parse_qs(url.query)
        if params.get('order') != ['id.desc']:
            return route.fallback()
        if params.get('created_at') or params.get('or'):
            day_calls.append((endpoint, bool(params.get('id'))))
            if endpoint == 'sales':
                assert params['created_at'] == ['gte.2026-12-14T03:00:00.000Z', 'lt.2026-12-15T03:00:00.000Z']
                return respond_page(route, day_sales)
            assert 'expense_date.eq.2026-12-14' in params['or'][0]
            return respond_page(route, [day_expense])
        if not params.get('id'):
            period_calls.append(endpoint)
            held[endpoint] = route
            return
        return respond_page(route, sales_history if endpoint == 'sales' else expenses_history)

    page.route('https://**/*', cloud)
    try:
        page.goto(URL + '/?demo=0', wait_until='domcontentloaded')
        base.login(page)
        page.clock.set_fixed_time(datetime(2026, 12, 14, 18, tzinfo=timezone.utc))
        page.get_by_role('button', name='Control de Caja', exact=True).click()
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        panel = page.locator('.dashboard-view')
        bar = panel.get_by_role('group', name='Período del panel', exact=True)

        def card(label):
            return panel.locator('[aria-busy]').filter(
                has=page.get_by_text(re.compile(label))
            ).locator('[aria-live][aria-atomic="true"]')

        sales, revenue, expenses, net = [card(label) for label in ('^Ventas · ', '^Ingreso · ', '^Gastos · ', '^Resultado Caja$')]
        expect(sales).to_have_text('251')
        expect(revenue).to_contain_text('5.020')
        expect(expenses).to_contain_text('400')
        expect(net).to_contain_text('4.620')
        assert ('sales', True) in day_calls
        assert not period_calls, period_calls

        base.network(page, online, False)
        bar.get_by_role('button', name='Mes', exact=True).click()
        expect(expenses).to_have_text('Historial incompleto')
        assert not period_calls
        base.network(page, online, True)
        expect(expenses).to_have_text('Cargando gastos…')
        expect(net).to_have_text('Cargando datos…')
        expect(panel.get_by_text('No hay pagos registrados en este período')).to_have_count(0)
        bar.get_by_role('button', name='Año', exact=True).click()
        page.wait_for_timeout(300)
        assert sorted(period_calls) == sorted(missing), period_calls
        respond_page(held.pop('expenses'), expenses_history)
        expect(expenses).to_contain_text('2.000')
        expect(net).to_have_text('Cargando ventas…')
        respond_page(held.pop('sales'), sales_history)
        expect(revenue).to_contain_text('8.620')
        expect(net).to_contain_text('6.620')
        bar.get_by_role('button', name='Mes', exact=True).click()
        expect(revenue).to_contain_text('5.620')
        expect(expenses).to_contain_text('1.300')
        expect(net).to_contain_text('4.320')
        assert sorted(period_calls) == sorted(missing), period_calls
        assert not errors, errors
    finally:
        context.close()


if __name__ == '__main__':
    with sync_playwright() as playwright:
        executable = os.environ.get('REBU_QA_CHROMIUM')
        browser = playwright.chromium.launch(**({'executable_path': executable} if executable else {}))
        try:
            scenario(browser)
            scenario(browser, fail_once=True)
            weekly_scenario(browser)
            coverage_scenario(browser)
            print('PASS: complete day/week/month/year, reconnect, lower widgets, failure/retry and one-row selector')
        finally:
            browser.close()
