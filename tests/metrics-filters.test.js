import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL('../src/utils/salesMetricsCore.js', import.meta.url))],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
});
const { buildSalesDataset } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

const range = { start: new Date('2026-12-19T00:00:00Z'), end: new Date('2026-12-19T23:59:59Z') };
const transactions = [
  { id: 1, total: 100, status: 'completed' },
  { id: 2, total: 200, status: 'voided' },
  { id: 3, total: 300, status: 'deleted' },
  { id: 4, total: 400, status: 'completed', isRestored: true },
  { id: 5, total: 500, status: 'voided', isTest: true },
  { id: 6, total: 600, status: 'voided', createdAt: '2026-12-18T12:00:00Z' },
].map((tx) => ({ createdAt: '2026-12-19T12:00:00Z', ...tx }));

function checkSales(filters, ids, revenue) {
  const { filteredTransactions, stats } = buildSalesDataset({ transactions, range, filters });
  assert.deepEqual(filteredTransactions.map((tx) => tx.id), ids);
  assert.equal(stats.salesCount, ids.length);
  assert.equal(stats.revenue, revenue);
}

test('Anuladas y Eliminadas seleccionan cada estado sin depender de la casilla de inclusión', () => {
  for (const includeVoided of [false, true]) {
    checkSales({ status: 'voided', includeVoided }, [2], 200);
    checkSales({ status: 'deleted', includeVoided }, [3], 300);
  }
});

test('el estado explícito respeta el período y la exclusión de ventas de prueba', () => {
  checkSales({ status: 'voided', includeTest: true }, [2, 5], 700);
});

test('Todos, Completadas y Restauradas conservan sus ventas e importes', () => {
  checkSales({}, [1, 4], 500);
  checkSales({ status: 'all', includeVoided: true }, [1, 2, 3, 4], 1000);
  checkSales({ status: 'completed', includeVoided: true }, [1, 4], 500);
  checkSales({ status: 'restored' }, [4], 400);
});
