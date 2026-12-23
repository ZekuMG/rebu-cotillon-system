import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';

// Montar el hook de producción con el mismo React que su renderizador.
const { outputFiles } = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import React from 'react';
      import { renderToStaticMarkup } from 'react-dom/server';
      import useMetricsData from './src/hooks/useMetricsData';
      export function readMetrics(input) {
        let result;
        function Probe() {
          result = useMetricsData(input);
          return null;
        }
        renderToStaticMarkup(React.createElement(Probe));
        return result;
      }
    `,
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
  define: { 'process.env.NODE_ENV': '"production"' },
  banner: { js: `import { createRequire } from 'node:module'; const require = createRequire(process.cwd() + '/package.json');` },
});
const { readMetrics } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

const filters = {
  preset: 'custom', startDate: '2026-12-15', endDate: '2026-12-16', productType: 'all', status: 'all',
};
const inventory = Array.from({ length: 210 }, (_, i) => ({
  id: i + 1, title: 'Globo ' + (i + 1), price: 125, purchasePrice: 25, category: 'Globos', stock: 15,
}));
const transactions = ['2026-12-13', '2026-12-15'].map((createdAt, i) => ({
  id: i + 1, createdAt, total: 125, items: [{ id: i + 1, title: inventory[i].title, qty: 1, price: 125, cost: 25 }],
  client: { name: 'Ana', memberNumber: 7 }, payment: 'Efectivo',
}));

test('Métricas conserva totales, días sin ventas y detalles de ambos períodos en cualquier orden de consulta', () => {
  const result = readMetrics({
    filters, inventory, transactions,
    expenses: [{ createdAt: '2026-12-16', amount: 30 }, { createdAt: '2026-12-14', amount: 15 }],
    members: [{ name: 'Ana', createdAt: '2026-12-13' }, { name: 'Sol', createdAt: '2026-12-15' }],
    orders: [{ createdAt: '2026-12-15', remainingAmount: 44, totalAmount: 85 }],
    pastClosures: [{ createdAt: '2026-12-15', type: 'Manual', totalSales: 125 }],
  });
  const { current, previous } = result;
  assert.equal(result.changes.revenue, 0);
  assert.equal(current.stats.profit, 95);
  assert.equal(previous.stats.profit, 110);
  assert.equal(previous.clientStats[0].name, 'Ana');
  assert.equal(current.memberStats.newCount, 1);
  assert.equal(previous.memberStats.newMembers[0].name, 'Ana');
  assert.equal(result.orderStats.pendingAmount, 44);
  assert.equal(result.closureStats.totalSales, 125);
  assert.deepEqual(current.periodSeries.map(row => row.profit), [125, -30]);
  assert.deepEqual(previous.periodSeries.map(row => row.profit), [125, -15]);
  assert.equal(current.allProductStats[0].name, 'Globo 2');
  assert.equal(previous.allProductStats[0].name, 'Globo 1');
  assert.equal(current.stats.costBasis.snapshot, 1);
  assert.equal(current.periodSeries, current.dailySeries);
  assert.equal(previous.clientStats, previous.clientStats);
});

test('abrir filtros a mitad de la preparación completa las opciones sin repetirlas ni mezclar inventarios', () => {
  const metrics = readMetrics({ inventory, transactions, filters });
  assert.equal(metrics.prepareFilterBatch(), true);
  const options = metrics.filterOptions;
  assert.equal(options.products.length, inventory.length);
  assert.equal(new Set(options.products.map(option => option.value)).size, inventory.length);
  assert.equal(options.clients[0].label, 'Ana');
  assert.equal(metrics.prepareFilterBatch(), false);
  assert.equal(metrics.filterOptions, options);
  const updated = readMetrics({ inventory: inventory.slice(-1), filters });
  while (updated.prepareFilterBatch()) { /* agotar las tandas en tiempo libre */ }
  assert.deepEqual(updated.filterOptions.products.map(product => product.label), ['Globo 210']);
});
