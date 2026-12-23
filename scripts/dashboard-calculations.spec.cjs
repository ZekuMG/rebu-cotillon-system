const { test, expect } = require('playwright/test');
const { build } = require('esbuild');

test.use({ timezoneId: 'America/Argentina/Buenos_Aires' });

test('Caja conserva los resultados por período y actualiza gastos sin recalcular ventas', async ({ page }) => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { flushSync } from 'react-dom';
        import useDashboardData from './src/hooks/useDashboardData';
        import { buildSalesDataset } from './src/utils/salesMetricsCore';

        const root = createRoot(document.querySelector('main'));
        const items = [{ id: 1, title: 'Globo', price: 100, qty: 1 }];
        const today = '2026-03-16T03:00:00.000Z';
        const props = {
          inventory: [{ id: 1, title: 'Globo', stock: 8, purchasePrice: 45 }],
          rankingMode: 'products', rankingCriteria: 'qty', globalFilter: 'day', rangeMode: 'calendar',
          transactions: [
            { id: 1, total: 100, items, createdAt: today },
            { id: 2, total: 200, created_at: '2026-03-16T02:59:59.999Z' },
            { id: 3, total: 300, createdAt: '2026-02-30T03:00:00.000Z', date: '16/03/26', time: '13:40' },
            { id: 4, total: 400, createdAt: '2026-03-01T21:01:17.002-03:00' },
            { id: 5, total: 500, createdAt: today, status: 'voided' },
            { id: 6, total: 600, createdAt: today, isTest: true },
            { id: 7, total: 700, createdAt: '2025-12-31T22:00:00.000Z' },
            { id: 8, total: 800, createdAt: '2026-03-17T03:00:00.000Z' },
          ],
          dailyLogs: [
            { id: 1, action: 'Venta Realizada', createdAt: today, details: { transactionId: 1, total: 100 } },
            { id: 2, action: 'Nueva Venta', createdAt: today, details: { transactionId: 9, total: 90 } },
          ],
          expenses: [
            { id: 1, amount: 10.25, expenseDate: '2026-03-16' },
            { id: 2, amount: 20, expenseDate: '2026-03-15' },
            { id: 3, amount: 50, expenseDate: '2026-03-16', isTest: true },
          ],
        };
        let state;
        function Probe() {
          state = useDashboardData(props);
          return null;
        }
        window.update = patch => {
          Object.assign(props, patch);
          const previous = state;
          flushSync(() => root.render(<Probe />));
          const expected = buildSalesDataset({ ...props, range: state.dashboardRange });
          const { revenue, profit, expenses, cost, salesCount } = expected.stats;
          return {
            sameSales: ['filteredData', 'paymentStats', 'rankingStats'].every(key => state[key] === previous?.[key]),
            actual: [state.filteredData, state.filteredExpenses, state.kpiStats],
            expected: [expected.filteredTransactions, expected.filteredExpenses,
              { gross: revenue, net: profit, cost, expenses, count: salesCount }],
          };
        };
      `,
    },
    bundle: true, write: false, define: { 'process.env.NODE_ENV': '"production"' },
  });
  await page.clock.setFixedTime(new Date('2026-03-16T15:00:00.000Z'));
  await page.setContent('<main></main>');
  await page.addScriptTag({ content: outputFiles[0].text });
  const check = async patch => {
    const result = await page.evaluate(options => window.update(options), patch);
    expect(result.actual).toEqual(result.expected);
    return result;
  };
  const initial = await check({});
  expect(initial.actual[2]).toMatchObject({ gross: 490, expenses: 10.25, net: 479.75, count: 3 });
  const updated = await check({ expenses: [{ id: 1, amount: 27, expenseDate: '2026-03-16' }] });
  expect(updated.sameSales).toBe(true);
  expect(updated.actual[2].net).toBe(463);
  const repriced = await check({ inventory: [{ id: 1, title: 'Globo', purchasePrice: 60 }] });
  expect(repriced.actual[2].cost).toBe(60);
  for (const rangeMode of ['calendar', 'rolling']) {
    for (const globalFilter of ['day', 'week', 'month', 'year']) await check({ rangeMode, globalFilter });
  }
  const empty = await check({ transactions: [], dailyLogs: [], globalFilter: 'day' });
  expect(empty.actual[2]).toMatchObject({ gross: 0, expenses: 27, net: -27, count: 0 });
});
