"""Exercise sales history and both metric hooks with isolated browser fixtures."""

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
      import HistoryView from './src/views/HistoryView.jsx';
      import useMetricsData from './src/hooks/useMetricsData.js';
      import useDashboardData from './src/hooks/useDashboardData.js';
      import { mapSaleRecords, mapExpenseRecords, mapLogRecords } from './src/utils/cloudMappers.js';
      const root = createRoot(document.getElementById('root'));
      let instance = 0;
      function MetricProbe({ data, filters }) {
        const metrics = useMetricsData({ ...data, filters });
        const dashboard = useDashboardData({ ...data, globalFilter: 'day', rankingMode: 'products', rankingCriteria: 'revenue' });
        return React.createElement('pre', { id: 'metrics-result' }, JSON.stringify({
          stats: metrics.current.stats,
          days: metrics.current.periodSeries,
          hours: metrics.current.hourStats,
          sales: metrics.current.filteredTransactions.map(tx => ({ id: tx.id, date: tx.metricDate })),
          expenses: metrics.current.filteredExpenses.map(expense => ({ id: expense.id, date: expense.metricDate })),
          dashboard: dashboard.kpiStats,
        }));
      }
      window.showDates = (data, mode = 'history', filters = {}, mapped = false) => {
        data = { transactions: [], expenses: [], dailyLogs: [], inventory: [], ...data };
        if (mapped) data = {
          ...data,
          transactions: JSON.parse(JSON.stringify(mapSaleRecords(data.transactions))),
          expenses: JSON.parse(JSON.stringify(mapExpenseRecords(data.expenses))),
          dailyLogs: JSON.parse(JSON.stringify(mapLogRecords(data.dailyLogs))),
        };
        root.render(mode === 'history'
          ? React.createElement(HistoryView, {
              key: ++instance, ...data, members: [], currentUser: { role: 'admin' }, enableCloudFeed: false,
            })
          : React.createElement(MetricProbe, { key: ++instance, data, filters }));
      };
    `,
  },
  bundle: true, format: 'iife', outfile: process.argv[1],
  define: { 'process.env.NODE_ENV': '"production"' },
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
    page.goto('http://sales-dates.local/', wait_until='networkidle')

    def show(data, mode='history', filters=None, mapped=False):
        page.evaluate('args => window.showDates(...args)', [data, mode, filters or {}, mapped])

    def sale_row(sale_id):
        return page.get_by_role('row').filter(has_text=f'#{sale_id:06}')

    def metrics(data, filters, mapped=False):
        show(data, 'metrics', filters, mapped)
        expect(page.locator('#metrics-result')).to_be_visible()
        return json.loads(page.locator('#metrics-result').inner_text())

    data = {'transactions': [
        dict(id=1, date='2026-11-05', time='15:30', total=100, items=[]),
        dict(id=2, date='05/11/26', timestamp='11:59:59 p. m.', total=200, items=[]),
        dict(id=3, sortDate='2026-11-06T15:00:00Z', total=400, items=[]),
        dict(id=4, date='31/02/26', total=800, items=[]),
        dict(id=5, total=1600, items=[]),
    ]}
    show(data)
    expect(sale_row(1)).to_contain_text('05/11/26 15:30:00')
    expect(sale_row(2)).to_contain_text('05/11/26 23:59:59')
    expect(sale_row(3)).to_contain_text('06/11/26 12:00:00')
    for sale_id in [4, 5]:
        expect(sale_row(sale_id)).to_contain_text('--/--/--')
    page.get_by_title('Desde', exact=True).fill('2026-11-05')
    page.get_by_title('Hasta', exact=True).fill('2026-11-05')
    expect(sale_row(1)).to_be_visible()
    expect(sale_row(2)).to_be_visible()
    for sale_id in [3, 4, 5]:
        expect(sale_row(sale_id)).to_have_count(0)
    print('PASS: ISO, Argentine and cached sales dates, AM/PM, unknown dates and date filters')

    result = metrics(data, {'preset': 'custom', 'startDate': '2026-11-05', 'endDate': '2026-11-05'})
    assert result['stats']['revenue'] == 300, result
    assert [sale['id'] for sale in result['sales']] == [1, 2], result
    assert [hour['key'] for hour in result['hours']] == ['15', '23'], result
    print('PASS: metric daily totals and hours match the history date range')

    cloud = {'transactions': [
        dict(id=10, created_at='2026-11-24T02:59:59.999Z', total=100, sale_items=[]),
        dict(id=11, created_at='2026-11-24T03:00:00Z', total=200, sale_items=[]),
        dict(id=12, created_at=None, total=400, sale_items=[]),
    ], 'expenses': [
        dict(id=20, expense_date='2026-11-23', created_at='2026-11-24T15:00:00Z', amount=30),
        dict(id=21, expense_date='2026-02-31', created_at=None, amount=60),
    ]}
    show(cloud, mapped=True)
    expect(sale_row(10)).to_contain_text('23/11/26 23:59:59')
    expect(sale_row(11)).to_contain_text('24/11/26 00:00:00')
    expect(sale_row(12)).to_contain_text('--/--/--')
    page.get_by_title('Hasta', exact=True).fill('2026-11-23')
    expect(sale_row(10)).to_be_visible()
    expect(sale_row(11)).to_have_count(0)
    expect(sale_row(12)).to_have_count(0)

    previous = metrics(cloud, {'preset': 'yesterday'}, mapped=True)
    current = metrics(cloud, {'preset': 'today'}, mapped=True)
    assert previous['stats']['revenue'] == 100, previous
    assert previous['stats']['expenses'] == 30, previous
    assert current['stats']['revenue'] == 200, current
    assert current['stats']['expenses'] == 0, current
    assert current['dashboard']['gross'] == 200, current
    assert current['dashboard']['expenses'] == 0, current
    print('PASS: cached cloud timestamps at midnight, backdated expenses and dashboard totals')

    logs = {'dailyLogs': [dict(
        id=30, action='Venta Realizada', date='2026-11-05', timestamp='16:45:00',
        details=dict(transactionId=31, total=150, items=[]), user='Caja',
    )]}
    show(logs)
    expect(sale_row(31)).to_contain_text('05/11/26 16:45:00')
    result = metrics(logs, {'preset': 'custom', 'startDate': '2026-11-05', 'endDate': '2026-11-05'})
    assert result['stats']['revenue'] == 150, result
    print('PASS: reconstructed historic sales use the same date in history and metrics')


with tempfile.TemporaryDirectory(prefix='rebu-sales-dates-') as temporary:
    bundle = Path(temporary) / 'harness.js'
    subprocess.run(['node', '--input-type=module', '-e', BUILD_HARNESS, str(bundle)], cwd=ROOT, check=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page(locale='es-AR', timezone_id='America/Argentina/Buenos_Aires')
        page.clock.install(time=datetime(2026, 11, 24, 18, tzinfo=timezone.utc))
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))

        def serve(route):
            if route.request.url == 'http://sales-dates.local/':
                route.fulfill(content_type='text/html; charset=utf-8', body='<meta charset="utf-8"><div id="root"></div><script src="/harness.js"></script>')
            elif route.request.url == 'http://sales-dates.local/harness.js':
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
