"""Verify member signup and product expiry dates with real components and hooks."""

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
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import ClientsView from './src/views/ClientsView.jsx';
      import InventoryView from './src/views/InventoryView.jsx';
      import { EditProductModal } from './src/components/modals/ProductModals.jsx';
      import useMetricsData from './src/hooks/useMetricsData.js';
      import useDashboardData from './src/hooks/useDashboardData.js';
      import { mapMemberRecords, mapInventoryRecords } from './src/utils/cloudMappers.js';
      import { normalizeProductExpirationDate } from './src/utils/productExpirationDates.js';
      const root = createRoot(document.getElementById('root'));
      let instance = 0;
      const noop = () => {};
      function Probe({ data, filters }) {
        const metrics = useMetricsData({ ...data, filters });
        const dashboard = useDashboardData({ ...data, globalFilter: 'day', rankingMode: 'products', rankingCriteria: 'revenue' });
        return React.createElement('pre', { id: 'probe' }, JSON.stringify({
          members: metrics.current.memberStats,
          metrics: metrics.stockStats.expiring.map(product => ({ id: product.id, days: product.daysUntil })),
          dashboard: dashboard.expiringProducts.map(product => ({ id: product.id, days: product.daysUntil })),
        }));
      }
      function Editor({ value }) {
        const [product, setProduct] = useState({ id: 1, title: 'Producto', price: 100, purchasePrice: 20,
          stock: 5, product_type: 'quantity', categories: ['Fiesta'], expiration_date: value });
        return React.createElement(EditProductModal, {
          product, setEditingProduct: setProduct, categories: ['Fiesta'], inventory: [], currentUser: { role: 'admin' },
          editReason: '', setEditReason: noop, onClose: noop,
          onSave: event => { event.preventDefault(); window.savedExpiry = normalizeProductExpirationDate(product.expiration_date) || null; return true; },
        });
      }
      window.showDates = (input, mode = 'clients', filters = { preset: 'today', productType: 'all' }) => {
        const data = { transactions: [], dailyLogs: [], expenses: [], members: [], inventory: [], orders: [], budgets: [], pastClosures: [], ...input };
        data.members = JSON.parse(JSON.stringify(mapMemberRecords(data.members)));
        data.inventory = JSON.parse(JSON.stringify(mapInventoryRecords(data.inventory)));
        const element = mode === 'clients'
          ? React.createElement(ClientsView, { key: ++instance, ...data, currentUser: { role: 'admin' }, addMember: noop, updateMember: noop, deleteMember: noop, checkExpirations: noop })
          : mode === 'inventory'
            ? React.createElement(InventoryView, { key: ++instance, inventory: data.inventory, categories: ['Fiesta'], inventorySearch: '', setInventorySearch: noop,
                inventoryCategoryFilter: 'Todas', setInventoryCategoryFilter: noop, inventoryViewMode: 'grid', setInventoryViewMode: noop,
                gridColumns: 4, setGridColumns: noop, currentUser: { role: 'admin' }, setIsModalOpen: noop, setEditingProduct: noop, handleDeleteProduct: noop })
            : React.createElement(Probe, { key: ++instance, data, filters });
        root.render(element);
      };
      window.editExpiry = value => {
        window.savedExpiry = 'not-saved';
        root.render(React.createElement(Editor, { key: ++instance, value }));
      };
    `,
  },
  bundle: true, format: 'iife', outfile: process.argv[1], loader: { '.jpg': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  plugins: [{
    name: 'no-cloud',
    setup(build) {
      build.onResolve({ filter: /supabase\/client(?:\.js)?$/ }, () => ({ path: 'client', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const supabase = {};' }));
    },
  }],
});
"""


def run_checks(page):
    page.goto('https://member-dates.local/', wait_until='networkidle')
    members = [
        dict(id=1, member_number=1, name='Ana ISO', points=0, created_at='2026-11-05'),
        dict(id=2, member_number=2, name='Beto legado', points=0, createdAt='05/11/26'),
        dict(id=3, member_number=3, name='Celia invalida', points=0, created_at='2026-02-31'),
        dict(id=4, member_number=4, name='Dario medianoche', points=0, created_at='2026-11-24T02:30:00Z'),
        dict(id=5, member_number=5, name='Eva hoy', points=0, created_at='2026-11-24T03:00:00Z'),
        dict(id=6, member_number=6, name='Fede respaldo', points=0, created_at='invalid', createdAt='2026-11-24T12:00:00Z'),
    ]
    expiry_values = ['2026-11-24', '25/11/26', '2026-02-31', '2026-12-08', '2026-12-09', None, '2026-11-23']
    names = ['Lote hoy', 'Lote legado', 'Fecha imposible', 'Lote limite', 'Fuera ventana', 'Sin vencimiento', 'Lote vencido']
    inventory = [dict(id=index + 1, title=name, expiration_date=value, category='Fiesta', stock=10, price=100, purchasePrice=20)
                 for index, (name, value) in enumerate(zip(names, expiry_values))]
    data = {'members': members, 'inventory': inventory}

    def show(mode):
        page.evaluate('args => window.showDates(...args)', [data, mode])

    def row(name):
        return page.get_by_role('row').filter(has_text=name)

    def probe():
        return json.loads(page.locator('#probe').inner_text())

    show('clients')
    expect(row('Ana ISO')).to_contain_text('Socio desde: 05/11/26')
    expect(row('Beto legado')).to_contain_text('Socio desde: 05/11/26')
    expect(row('Celia invalida')).to_contain_text('Socio desde: Sin fecha')
    expect(row('Dario medianoche')).to_contain_text('23/11/26')
    expect(row('Eva hoy')).to_contain_text('24/11/26')
    expect(page.locator('tbody tr').first).to_contain_text('Fede respaldo')
    expect(page.locator('tbody tr').last).to_contain_text('Celia invalida')
    row('Ana ISO').get_by_title('Ver Detalles e Historial').click()
    expect(page.get_by_text('Socio desde: 05/11/26', exact=True).last).to_be_visible()
    print('PASS: member list/detail dates, cache aliases, ordering and timestamps around midnight')

    show('inventory')
    expect(page.get_by_title('Vence hoy', exact=True)).to_be_visible()
    page.get_by_role('button', name='Vencimientos', exact=True).click()
    for name in ['Lote hoy', 'Lote legado', 'Lote limite', 'Lote vencido']:
        expect(page.get_by_text(name, exact=True).first).to_be_visible()
    for name in ['Fecha imposible', 'Fuera ventana', 'Sin vencimiento']:
        expect(page.get_by_text(name, exact=True)).to_have_count(0)
    print('PASS: inventory alerts accept legacy dates, reject impossible days and include the 14-day boundary')

    page.evaluate("window.editExpiry('25/11/26')")
    field = page.get_by_label('Vencimiento (Opcional)', exact=True)
    expect(field).to_have_value('2026-11-25')
    field.fill('2026-12-10')
    page.get_by_role('button', name='Guardar Cambios', exact=True).click()
    page.wait_for_function("window.savedExpiry === '2026-12-10'")
    page.evaluate("window.editExpiry('2026-02-31')")
    expect(page.get_by_role('alert')).to_contain_text('La fecha de vencimiento no es válida.')
    page.get_by_role('button', name='Quitar fecha', exact=True).click()
    expect(page.get_by_role('alert')).to_have_count(0)
    page.get_by_role('button', name='Guardar Cambios', exact=True).click()
    page.wait_for_function('window.savedExpiry === null')
    print('PASS: product editor restores legacy calendar dates and lets operators remove invalid dates')

    show('probe')
    expect(page.locator('#probe')).to_be_visible()
    result = probe()
    assert result['members']['newCount'] == 2, result
    assert sorted(member['id'] for member in result['members']['newMembers']) == [5, 6], result
    expected = [{'id': 7, 'days': -1}, {'id': 1, 'days': 0}, {'id': 2, 'days': 1}, {'id': 4, 'days': 14}]
    assert result['dashboard'] == expected, result
    assert result['metrics'] == expected, result
    print('PASS: signup metrics and product alerts agree across cache, inventory, dashboard and metrics')

    # Keep the same mounted records: midnight must invalidate the memoized values.
    page.clock.fast_forward(9 * 60 * 60 * 1000 + 100)
    page.wait_for_function("JSON.parse(document.getElementById('probe').textContent).dashboard.some(product => product.id === 1 && product.days === -1)")
    result = probe()
    assert result['members']['newCount'] == 0, result
    assert result['dashboard'] == result['metrics'], result
    assert {'id': 5, 'days': 14} in result['dashboard'], result
    print('PASS: midnight refreshes expiry status and daily signup counts without reloading inventory')


with tempfile.TemporaryDirectory(prefix='rebu-member-dates-') as temporary:
    bundle = Path(temporary) / 'harness.js'
    subprocess.run(['node', '--input-type=module', '-e', BUILD_HARNESS, str(bundle)], cwd=ROOT, check=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page(locale='es-AR', timezone_id='America/Argentina/Buenos_Aires')
        page.clock.install(time=datetime(2026, 11, 24, 18, tzinfo=timezone.utc))
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))

        def serve(route):
            if route.request.url == 'https://member-dates.local/':
                route.fulfill(content_type='text/html; charset=utf-8', body='<meta charset="utf-8"><div id="root"></div><script src="/harness.js"></script>')
            elif route.request.url == 'https://member-dates.local/harness.js':
                route.fulfill(content_type='text/javascript; charset=utf-8', body=bundle.read_text(encoding='utf-8'))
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
