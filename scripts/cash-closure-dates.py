"""Check closure grouping, print content and metric dates without live writes."""

from datetime import datetime, timezone
import json
from pathlib import Path
import re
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
      import ReportsHistoryView from './src/views/ReportsHistoryView.jsx';
      import useMetricsData from './src/hooks/useMetricsData.js';
      import { mapCashClosureRecords } from './src/utils/cloudMappers.js';
      const root = createRoot(document.getElementById('root'));
      let instance = 0;
      function MetricProbe({ pastClosures, filters }) {
        const metrics = useMetricsData({ pastClosures, filters });
        return React.createElement('pre', { id: 'metric-result' }, JSON.stringify({
          stats: metrics.closureStats,
          records: metrics.current.filteredClosures.map(record => ({ id: record.id, date: record.metricDate })),
        }));
      }
      window.showClosures = (rows, mode = 'reports', filters = {}, mapped = true) => {
        const records = JSON.parse(JSON.stringify(mapped ? mapCashClosureRecords(rows) : rows));
        root.render(mode === 'reports'
          ? React.createElement(ReportsHistoryView, { key: ++instance, pastClosures: records, members: [] })
          : React.createElement(MetricProbe, { key: ++instance, pastClosures: records, filters }));
      };
      window.prints = [];
      window.print = () => window.prints.push(document.getElementById('printable-report').innerText);
    `,
  },
  bundle: true, format: 'iife', outfile: process.argv[1],
  define: { 'process.env.NODE_ENV': '"production"' },
});
"""


def run_checks(page):
    page.goto('http://closure-dates.local/', wait_until='networkidle')
    rows = [
        dict(id=900, date='2026-11-23', close_time='10:00', total_sales=100,
             created_at='2026-11-24T12:00:00Z', user_name='Caja manana'),
        dict(id=1, date='23/11/26', open_time='9:00 AM', close_time='9:30 PM', total_sales=200,
             created_at='2026-11-25T12:00:00Z', user_name='Caja tarde'),
        dict(id=2, date='23/11/2026', close_time='23:59:59', total_sales=300,
             created_at='2026-11-24T03:10:00Z', user_name='Caja ultima'),
        dict(id=3, date='2026-11-24', close_time='00:00:00', total_sales=500,
             created_at='2026-11-24T03:15:00Z', user_name='Caja hoy'),
        dict(id=4, date=None, close_time='23:30', total_sales=400,
             created_at='2026-11-24T02:30:00Z', user_name='Caja respaldo'),
        dict(id=5, date='31/02/26', close_time='25:90', total_sales=600,
             created_at='invalid', user_name='Caja sin fecha'),
    ]

    def show(mode='reports', filters=None, records=None, mapped=True):
        page.evaluate('args => window.showClosures(...args)', [records or rows, mode, filters or {}, mapped])

    def day(label):
        escaped_label = re.escape(label).replace('/', r'\/')
        return page.get_by_role('button', name=re.compile(r'^' + escaped_label + r'\s*\d+ cierres?\b'))

    show()
    expect(day('24/11/26')).to_contain_text('1 cierre')
    expect(day('24/11/26')).not_to_contain_text('1 cierres')
    expect(day('23/11/26')).to_contain_text('4 cierres')
    expect(day('Sin fecha')).to_be_visible()
    day('23/11/26').click()
    group = day('23/11/26').locator('..')
    reports = group.get_by_role('button').filter(has_text='Ver detalle')
    expect(reports).to_have_count(4)
    for index, user in enumerate(['Caja ultima', 'Caja respaldo', 'Caja tarde', 'Caja manana']):
        expect(reports.nth(index)).to_contain_text(user)
    print('PASS: cached ISO and Argentine closures share one day and sort by closing time')

    reports.filter(has_text='Caja tarde').click()
    printable = page.locator('#printable-report')
    expect(printable).to_be_visible()
    expect(printable).to_contain_text('23/11/26')
    expect(printable).to_contain_text('09:00:00 - 21:30:00')
    page.get_by_role('button', name='Imprimir / PDF').click()
    printed = page.evaluate('window.prints')
    assert len(printed) == 1 and '23/11/26' in printed[0], printed
    assert '09:00:00 - 21:30:00' in printed[0], printed
    print('PASS: report detail and print/PDF content retain the recorded closing day and valid clocks')

    show()
    expect(page.locator('#printable-report')).to_have_count(0)
    search = page.get_by_role('searchbox', name='Buscar cierres')
    for query in ['23/11/26', '2026-11-23']:
        search.fill(query)
        expect(day('23/11/26')).to_contain_text('4 cierres')
        expect(day('24/11/26')).to_have_count(0)
        expect(day('Sin fecha')).to_have_count(0)
    search.fill('')
    day('Sin fecha').click()
    unknown = day('Sin fecha').locator('..')
    expect(unknown).to_contain_text('Sin fecha')
    expect(unknown).not_to_contain_text('31/02/26')
    expect(unknown).not_to_contain_text('1969')
    expect(unknown).not_to_contain_text('1970')
    print('PASS: date search is consistent across formats and invalid dates remain unknown')

    for date, expected_count, expected_total in [('2026-11-23', 4, 1000), ('2026-11-24', 1, 500)]:
        show('metrics', {'preset': 'custom', 'startDate': date, 'endDate': date})
        expect(page.locator('#metric-result')).to_be_visible()
        result = json.loads(page.locator('#metric-result').inner_text())
        assert result['stats']['count'] == expected_count, result
        assert result['stats']['totalSales'] == expected_total, result
    print('PASS: metric closure totals follow the closing day even when saved after midnight or later')

    # The detail can also come directly from an old action log instead of the table mapper.
    show(records=[dict(id='log:9', date='2026-11-23', openTime='09:00', closeTime='21:00',
                       user='Cierre antiguo', hasDetail=True)], mapped=False)
    page.get_by_role('button').filter(has_text='Ver detalle').click()
    expect(page.locator('#printable-report')).to_contain_text('23/11/26')
    expect(page.locator('#printable-report')).to_contain_text('09:00:00 - 21:00:00')
    print('PASS: legacy reports restored from action logs use the same date formatting')


with tempfile.TemporaryDirectory(prefix='rebu-closure-dates-') as temporary:
    bundle = Path(temporary) / 'harness.js'
    subprocess.run(['node', '--input-type=module', '-e', BUILD_HARNESS, str(bundle)], cwd=ROOT, check=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page(locale='es-AR', timezone_id='America/Argentina/Buenos_Aires')
        page.clock.install(time=datetime(2026, 11, 24, 18, tzinfo=timezone.utc))
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))

        def serve(route):
            if route.request.url == 'http://closure-dates.local/':
                route.fulfill(content_type='text/html; charset=utf-8', body='<meta charset="utf-8"><div id="root"></div><script src="/harness.js"></script>')
            elif route.request.url == 'http://closure-dates.local/harness.js':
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
