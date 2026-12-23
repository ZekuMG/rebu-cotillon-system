"""Check expense history dates in the real view without contacting the database."""

import json
from datetime import datetime, timezone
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
      import HistoryView from './src/views/HistoryView.jsx';
      import { mapExpenseRecords } from './src/utils/cloudMappers.js';
      const root = createRoot(document.getElementById('root'));
      let instance = 0;
      window.showExpenses = (expenses, cached = false) => {
        const records = cached
          ? JSON.parse(JSON.stringify(mapExpenseRecords(expenses)))
          : expenses;
        root.render(React.createElement(HistoryView, {
          key: ++instance,
          transactions: [], dailyLogs: [], inventory: [], members: [],
          expenses: records, currentUser: { role: 'admin' }, enableCloudFeed: false,
        }));
      };
    `,
  },
  bundle: true,
  format: 'iife',
  outfile: process.argv[1],
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'no-cloud',
    setup(build) {
      build.onResolve({ filter: /supabase\/client(?:\.js)?$/ }, () => ({
        path: 'supabase-client', namespace: 'fixture',
      }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
        contents: 'export const supabase = {};',
      }));
    },
  }],
});
"""


def run_checks(page):
    page.goto('http://expense-history.local/', wait_until='networkidle')

    def show(records, cached=False):
        page.evaluate('([records, cached]) => window.showExpenses(records, cached)', [records, cached])
        page.get_by_role('button', name=re.compile(r'^Gastos')).click()
        expect(page.get_by_role('columnheader', name='ID / Fecha')).to_be_visible()

    def row(concept):
        return page.get_by_role('row').filter(has_text=concept)

    def time(iso):
        return page.evaluate("iso => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })", iso)

    records = [
        dict(id=1, description='Reposicion anterior', amount=100,
             expense_date='2026-11-15', created_at='2026-11-23T15:15:00Z'),
        dict(id=2, description='Gasto reciente', amount=200,
             expense_date='2026-11-23', created_at='2026-11-23T18:30:00Z'),
    ]
    show(records, cached=True)
    expect(row('Reposicion anterior')).to_contain_text(f"15/11/2026 {time('2026-11-23T15:15:00Z')}")
    expect(row('Gasto reciente')).to_contain_text(f"23/11/2026 {time('2026-11-23T18:30:00Z')}")
    assert page.locator('tbody tr').all_text_contents()[0].find('Gasto reciente') >= 0
    page.get_by_role('combobox').last.select_option('date_asc')
    assert page.locator('tbody tr').all_text_contents()[0].find('Reposicion anterior') >= 0
    page.get_by_title('Desde', exact=True).fill('2026-11-15')
    page.get_by_title('Hasta', exact=True).fill('2026-11-15')
    expect(row('Reposicion anterior')).to_be_visible()
    expect(row('Gasto reciente')).to_have_count(0)
    print('PASS: cached dates, registration times, ordering and date range')

    show(records)
    expect(row('Reposicion anterior')).to_contain_text(f"15/11/2026 {time('2026-11-23T15:15:00Z')}")
    expect(row('Gasto reciente')).to_contain_text(f"23/11/2026 {time('2026-11-23T18:30:00Z')}")
    print('PASS: raw ISO operational dates preserve the local calendar day')

    show([
        dict(id=3, description='Fecha antigua', amount=50, date='05/11/26', time='09:45:00'),
        dict(id=4, description='Sin fecha', amount=60),
        dict(id=5, description='Fecha invalida', amount=70, expense_date='2026-02-31',
             created_at='2026-11-23T02:30:00Z'),
    ])
    expect(row('Fecha antigua')).to_contain_text(f"5/11/2026 {time('2026-11-05T12:45:00Z')}")
    expect(row('Sin fecha').locator('td').first).to_contain_text('--')
    expect(row('Sin fecha')).not_to_contain_text('1969')
    expect(row('Sin fecha')).not_to_contain_text('1970')
    expect(row('Fecha invalida')).to_contain_text(f"22/11/2026 {time('2026-11-23T02:30:00Z')}")
    page.get_by_title('Desde', exact=True).fill('2026-11-01')
    expect(row('Sin fecha')).to_have_count(0)
    page.get_by_title('Desde', exact=True).fill('')
    period = page.get_by_role('combobox').first
    for value, count in [('today', 0), ('yesterday', 1), ('7d', 1), ('30d', 2), ('month', 2)]:
        period.select_option(value)
        expect(row('Sin fecha')).to_have_count(0)
        expect(page.locator('tbody tr').filter(has=page.get_by_title('Ver / Editar Gasto'))).to_have_count(count)
    period.select_option('all')
    page.get_by_role('combobox').last.select_option('date_asc')
    expect(page.locator('tbody tr').last).to_contain_text('Sin fecha')
    page.get_by_role('combobox').last.select_option('amount_desc')
    expect(page.locator('tbody tr').nth(1)).to_contain_text('Sin fecha')
    print('PASS: legacy dates, invalid-date fallback and missing dates')

    show(records, cached=True)
    period.select_option('today')
    search = page.get_by_label('Buscar gastos')
    search.fill('reciente')
    expect(row('Gasto reciente')).to_be_visible()
    page.clock.fast_forward(10 * 60 * 60 * 1000)
    expect(row('Gasto reciente')).to_have_count(0)
    expect(search).to_have_value('reciente')
    period.select_option('yesterday')
    expect(row('Gasto reciente')).to_be_visible()
    print('PASS: search and date filters after midnight')


with tempfile.TemporaryDirectory(prefix='rebu-expense-history-') as temporary:
    bundle = Path(temporary) / 'harness.js'
    subprocess.run(['node', '--input-type=module', '-e', BUILD_HARNESS, str(bundle)], cwd=ROOT, check=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        context = browser.new_context(locale='es-AR', timezone_id='America/Argentina/Buenos_Aires')
        page = context.new_page()
        page.clock.install(time=datetime(2026, 11, 23, 18, tzinfo=timezone.utc))
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))

        def serve(route):
            if route.request.url == 'http://expense-history.local/':
                route.fulfill(content_type='text/html; charset=utf-8', body='<meta charset="utf-8"><div id="root"></div><script src="/harness.js"></script>')
            elif route.request.url == 'http://expense-history.local/harness.js':
                route.fulfill(content_type='text/javascript; charset=utf-8', body=bundle.read_text(encoding='utf-8'))
            else:
                route.abort()

        page.route('**/*', serve)
        try:
            run_checks(page)
            assert not errors, json.dumps(errors, ensure_ascii=False)
        except Exception:
            if errors:
                print('Browser errors:', json.dumps(errors, ensure_ascii=False))
            raise
        finally:
            browser.close()
