"""Check order/budget date display, cache, metrics, edit fields and PDF content."""

from datetime import datetime, timezone
import json
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
BUILD_HARNESS = r"""
import { build } from 'esbuild';
await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import OrdersView from './src/views/OrdersView.jsx';
      import ProductDepositModal from './src/components/ProductDepositModal.jsx';
      import { ExportPdfLayout } from './src/components/ExportPdfLayout.jsx';
      import useMetricsData from './src/hooks/useMetricsData.js';
      import { buildBudgetPdfPayload } from './src/utils/budgetHelpers.js';
      import { mapBudgetRecords, mapOrderRecords } from './src/utils/cloudMappers.js';
      const root = createRoot(document.getElementById('root'));
      let instance = 0;
      function MetricProbe({ data, filters }) {
        const result = useMetricsData({ ...data, filters: { productType: 'all', ...filters } });
        return React.createElement('pre', { id: 'metric-result' }, JSON.stringify({
          stats: result.orderStats,
          orders: result.current.filteredOrders.map(record => record.id),
          budgets: result.current.filteredBudgets.map(record => record.id),
        }));
      }
      window.showOrders = (data, mode = 'orders', filters = {}, mapped = false) => {
        data = { orders: [], budgets: [], ...data };
        if (mapped) data = { ...data, orders: mapOrderRecords(data.orders), budgets: mapBudgetRecords(data.budgets) };
        data = JSON.parse(JSON.stringify(data));
        const print = record => {
          const payload = buildBudgetPdfPayload(record);
          root.render(React.createElement(ExportPdfLayout, { data: { ...payload, date: '24/11/26', time: '15:00' } }));
        };
        root.render(mode === 'orders'
          ? React.createElement(OrdersView, {
              key: ++instance, ...data, members: [], inventory: [], categories: [], offers: [],
              currentUser: { role: 'admin' }, onPrintRecord: print,
            })
          : React.createElement(MetricProbe, { key: ++instance, data, filters }));
      };
      window.editPickup = pickupDate => {
        window.savedPickup = null;
        root.render(React.createElement(ProductDepositModal, {
          key: ++instance,
          members: [{ id: 7, name: 'Ana', phone: '123' }],
          inventory: [{ id: 1, title: 'Producto', price: 1000, stock: 10 }],
          initialRecord: { id: 9, memberId: 7, pickupDate, totalAmount: 1000, paidTotal: 100,
            itemsSnapshot: [{ id: 'line1', product_id: 1, title: 'Producto', quantity: 1,
              unit_price: 1000, product_type: 'quantity', _rebu_record_kind: 'product_deposit',
              _rebu_order_stock_policy: 'reserved_on_deposit' }] },
          onClose: () => {},
          onSave: async record => { window.savedPickup = record.pickupDate; return { id: 9 }; },
        }));
      };
    `,
  },
  bundle: true, format: 'iife', outfile: process.argv[1], loader: { '.jpg': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
});
"""


def run_checks(page):
    page.goto('https://order-dates.local/', wait_until='networkidle')
    data = {'budgets': [
        dict(id=1, customerName='Presupuesto antiguo', createdAt='05/11/26', totalAmount=100, itemsSnapshot=[]),
        dict(id=2, customerName='Presupuesto reciente', createdAt='2026-11-06T15:00:00Z', totalAmount=200, itemsSnapshot=[]),
        dict(id=3, customerName='Presupuesto sin fecha', createdAt='2026-02-31', totalAmount=400, itemsSnapshot=[]),
    ], 'orders': [
        dict(id=20, customerName='Pedido heredado', createdAt='05/11/2026', pickupDate='30/11/26',
             totalAmount=500, paidTotal=100, remainingAmount=400, itemsSnapshot=[],
             paymentHistory=[dict(id='old-payment', amount=100, lines=[dict(method='Efectivo', amount=100)])]),
        dict(id=21, customerName='Pedido sin creacion', createdAt=None, pickupDate='2026-11-05',
             totalAmount=800, paidTotal=0, remainingAmount=800, itemsSnapshot=[]),
    ]}

    def show(records=None, mode='orders', filters=None, mapped=False):
        page.evaluate('args => window.showOrders(...args)', [records or data, mode, filters or {}, mapped])

    def card(name):
        return page.locator('.order-record-card').filter(has_text=name)

    def metrics(records, filters, mapped=False):
        show(records, 'metrics', filters, mapped)
        expect(page.locator('#metric-result')).to_be_visible()
        return json.loads(page.locator('#metric-result').inner_text())

    show()
    expect(page.locator('.order-record-card').first).to_contain_text('Presupuesto reciente')
    expect(card('Presupuesto antiguo')).to_contain_text('05/11/26')
    expect(card('Presupuesto sin fecha')).to_contain_text('--/--/--')
    card('Pedido heredado').click()
    expect(page.locator('.order-summary-facts')).to_contain_text('05/11/26')
    expect(page.locator('.order-summary-facts')).to_contain_text('30/11/26')
    expect(page.locator('.order-summary-history')).to_contain_text('Sin fecha')
    print('PASS: list and details preserve legacy creation/pickup dates and unknown historic payments')

    page.get_by_role('button', name='Generar PDF').click()
    expect(page.locator('[data-pdf-export]')).to_contain_text('05/11/26')
    expect(page.locator('[data-pdf-export]')).to_contain_text('30/11/26')
    show()
    card('Presupuesto sin fecha').click()
    page.get_by_role('button', name='Generar PDF').click()
    expect(page.locator('[data-pdf-export]')).to_contain_text('Sin fecha')
    print('PASS: browser PDF content shares the same dates and does not substitute today for missing creation')

    result = metrics(data, {'preset': 'custom', 'startDate': '2026-11-05', 'endDate': '2026-11-05'})
    assert result['budgets'] == [1], result
    assert result['orders'] == [20], result
    assert result['stats']['totalOrders'] == 500, result
    assert result['stats']['totalBudgets'] == 100, result
    result = metrics(data, {'preset': 'custom', 'startDate': '2026-11-30', 'endDate': '2026-11-30'})
    assert result['orders'] == [], result
    print('PASS: metric periods use creation dates and do not count pickup as creation')

    cloud = {'budgets': [dict(id=30, customer_name='Presupuesto nube', created_at='2026-11-24T02:30:00Z', total_amount=100)],
             'orders': [dict(id=40, customer_name='Pedido nube', created_at='2026-11-24T03:00:00Z',
                             pickup_date='2026-11-30', total_amount=200, remaining_amount=200)]}
    show(cloud, mapped=True)
    expect(card('Presupuesto nube')).to_contain_text('23/11/26')
    expect(card('Pedido nube')).to_contain_text('24/11/26')
    result = metrics(cloud, {'preset': 'today'}, mapped=True)
    assert result['orders'] == [40] and result['budgets'] == [], result
    print('PASS: cloud/cache timestamps around midnight retain the proper Buenos Aires day')

    page.evaluate("window.editPickup('05/11/2026')")
    field = page.get_by_role('dialog').get_by_label('Fecha de retiro', exact=True)
    expect(field).to_have_value('2026-11-05')
    field.fill('2026-11-30')
    page.get_by_role('button', name='Guardar cambios', exact=True).click()
    page.wait_for_function("window.savedPickup === '2026-11-30'")
    print('PASS: editing restores legacy pickup dates and saves future calendar dates in ISO format')


with tempfile.TemporaryDirectory(prefix='rebu-order-dates-') as temporary:
    bundle = Path(temporary) / 'harness.js'
    subprocess.run(['node', '--input-type=module', '-e', BUILD_HARNESS, str(bundle)], cwd=ROOT, check=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page(locale='es-AR', timezone_id='America/Argentina/Buenos_Aires')
        page.clock.install(time=datetime(2026, 11, 24, 18, tzinfo=timezone.utc))
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))

        def serve(route):
            if route.request.url == 'https://order-dates.local/':
                route.fulfill(content_type='text/html; charset=utf-8', body='<meta charset="utf-8"><link rel="stylesheet" href="/harness.css"><div id="root"></div><script src="/harness.js"></script>')
            elif route.request.url == 'https://order-dates.local/harness.js':
                route.fulfill(content_type='text/javascript; charset=utf-8', body=bundle.read_text(encoding='utf-8'))
            elif route.request.url == 'https://order-dates.local/harness.css':
                route.fulfill(content_type='text/css', body=bundle.with_suffix('.css').read_text(encoding='utf-8'))
            else:
                route.abort()

        page.route('**/*', serve)
        try:
            run_checks(page)
            assert not errors, errors
        except Exception:
            if errors:
                print('Browser errors:', errors)
            raise
        finally:
            browser.close()
