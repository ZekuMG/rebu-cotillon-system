const { test, expect } = require('playwright/test');
const { build } = require('esbuild');

test.use({ timezoneId: 'America/Argentina/Buenos_Aires', locale: 'es-AR' });

test('Métricas actualiza cada fuente sin perder el índice al volver de otras secciones', async ({ page }) => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React, { useMemo } from 'react';
        import { createRoot } from 'react-dom/client';
        import { flushSync } from 'react-dom';
        import useMetricsData from './src/hooks/useMetricsData';
        import { createMetricCatalog, createMetricProductLookup } from './src/utils/metricProductLookup';

        const today = '2026-03-16T03:00:00.000Z';
        const yesterday = '2026-03-16T02:59:59.999Z';
        const items = [{ id: 1, title: 'Globo', price: 100, qty: 1 }];
        const props = {
          inventory: Array.from({ length: 140 }, (_, i) => ({
            id: i + 1, title: i ? 'Vela ' + i : 'Globo', stock: 8, purchasePrice: 40, category: 'Fiesta',
          })),
          filters: { preset: 'today', status: 'all', productType: 'all' },
          transactions: [
            { id: 1, total: 100, items, createdAt: today, user: 'Caja' },
            { id: 2, total: 80, items: [{ ...items[0], price: 80 }], createdAt: yesterday, user: 'Caja' },
            { id: 3, total: 400, items, createdAt: today, status: 'voided' },
            { id: 4, total: 500, items, createdAt: today, isTest: true },
          ],
          dailyLogs: [], expenses: [{ id: 1, amount: 10, expenseDate: '2026-03-16' }],
          members: [], orders: [], budgets: [], pastClosures: [],
        };
        const root = createRoot(document.querySelector('main'));
        let revision = 0, live, fresh;
        function Live() {
          const metrics = useMetricsData(props);
          const catalog = useMemo(() => createMetricCatalog(props.inventory, metrics.inventoryLookups),
            [props.inventory, metrics.inventoryLookups]);
          const products = metrics.current.allProductStats;
          const lookup = useMemo(() => createMetricProductLookup(catalog, products), [catalog, products]);
          live = { metrics, lookup };
          return null;
        }
        function Fresh() {
          fresh = useMetricsData(props);
          return null;
        }
        function render() {
          flushSync(() => root.render(<><Live /><Fresh key={++revision} /></>));
        }
        render();
        // Cambiar de fuente mientras la preparación del catálogo está incompleta.
        window.pending = live.metrics.prepareFilterBatch();
        window.read = (patch) => {
          const before = live;
          Object.assign(props, patch);
          render();
          const old = before.metrics, m = live.metrics;
          const stable = before.lookup === live.lookup &&
            ['stockInsights', 'stockStats', 'inventoryLookups', 'changes'].every(k => old[k] === m[k]) &&
            ['current', 'previous'].every(p => ['stats', 'filteredTransactions', 'filteredExpenses',
              'allProductStats', 'paymentStats', 'clientStats'].every(k => old[p][k] === m[p][k])) &&
            ['products', 'categories', 'payments'].every(k => old.filterOptions[k] === m.filterOptions[k]);
          const lazy = ['filteredClosures', 'filteredOrders', 'memberStats', 'productStats'].every(
            key => typeof Object.getOwnPropertyDescriptor(m.previous, key)?.get === 'function'
          );
          const hit = live.lookup.search(['globo'], props.filters)[0];
          return {
            equivalent: JSON.stringify(m) === JSON.stringify(fresh), stable, lazy,
            revenue: m.current.stats.revenue, previous: m.previous.stats.revenue, profit: m.current.stats.profit,
            product: [hit?.revenue, hit?.stock], members: m.current.memberStats.newCount,
            previousMembers: m.previous.memberStats.newCount, orders: m.orderStats.totalOrders,
            previousOrders: m.previous.filteredOrders.length, budgets: m.orderStats.totalBudgets,
            closures: m.closureStats.totalSales, previousClosures: m.previous.filteredClosures.length,
            users: m.filterOptions.users.map(row => row.label), clients: m.filterOptions.clients.map(row => row.label),
            products: m.filterOptions.products.length, comparison: m.canComparePreviousRange,
          };
        };
      `,
    },
    bundle: true, write: false, define: { 'process.env.NODE_ENV': '"production"' },
  });
  await page.clock.setFixedTime(new Date('2026-03-16T15:00:00Z'));
  await page.setContent('<main></main>');
  await page.addScriptTag({ content: outputFiles[0].text });
  expect(await page.evaluate(() => window.pending)).toBe(true);
  const check = async (patch, expected) => {
    const result = await page.evaluate(update => window.read(update), patch);
    expect(result).toMatchObject({ equivalent: true, lazy: true, ...expected });
  };
  const today = '2026-03-16', yesterday = '2026-03-15';
  await check({ members: [
    { name: 'Ana', created_at: today }, { name: 'Julia', created_at: yesterday },
  ] }, {
    stable: true, revenue: 100, previous: 80, profit: 90, product: [100, 8], products: 140,
    members: 1, previousMembers: 1, clients: expect.arrayContaining(['Ana', 'Julia']),
  });
  await check({ orders: [
    { user: 'Luz', createdAt: today, totalAmount: 300, remainingAmount: 50 },
    { user: 'Luz', createdAt: yesterday, totalAmount: 200 },
  ] }, { stable: true, orders: 300, previousOrders: 1, users: expect.arrayContaining(['Luz']) });
  await check({ budgets: [{ user: 'Tomás', date: today, totalAmount: 400 }] },
    { stable: true, budgets: 400, users: expect.arrayContaining(['Tomás']) });
  await check({ pastClosures: [{ date: today, totalSales: 350 }, { date: yesterday, totalSales: 500 }] },
    { stable: true, closures: 350, previousClosures: 1 });
  await check({ members: [], orders: [], budgets: [], pastClosures: [] }, {
    stable: true, members: 0, orders: 0, budgets: 0, closures: 0,
    users: expect.not.arrayContaining(['Luz']), clients: expect.not.arrayContaining(['Ana']),
  });
  await check({ expenses: [{ amount: 23, expenseDate: today }] }, { profit: 77 });
  await check({ inventory: [{ id: 1, title: 'Globo', stock: 42, purchasePrice: 55 }] },
    { stable: false, product: [100, 42], products: 1 });
  await check({ dailyLogs: [{ id: 9, createdAt: today, action: 'Venta Realizada', details: { total: 20 } }] },
    { revenue: 120, profit: 97 });
  await check({ filters: { preset: 'all', productType: 'all' } },
    { revenue: 200, comparison: false, previous: 0, product: [180, 42] });
  await check({ filters: { preset: 'today', productType: 'all', product: '1' } },
    { revenue: 100, comparison: true, previous: 80 });
  await page.clock.setFixedTime(new Date('2026-03-17T03:00:00Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await check({}, { revenue: 0, previous: 100 });
  await check({ transactions: [{
    id: 5, createdAt: '2026-03-17', total: 70, items: [{ id: 1, title: 'Globo', qty: 1, price: 70 }],
  }] }, { stable: false, revenue: 70, previous: 0, product: [70, 42] });
});
