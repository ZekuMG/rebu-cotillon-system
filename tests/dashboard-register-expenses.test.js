import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import {
  doesCloudLoadCoverRequest, resolveCoveredCloudLoadResult, summarizeCloudResults,
} from '../src/utils/cloudLoadControl.js';
import { getRegisterCycle } from '../src/utils/registerPreview.js';

// Ejecutar las cargas reales con respuestas locales. El cierre pide la carga
// completa y espera tanto los gastos por separado como el resto del Dashboard.
const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const start = app.indexOf('const getSettledCloudError =');
const end = app.indexOf('const fetchHistoryCloudPayload =', start);
assert.ok(start >= 0 && end > start);
const { outputFiles } = buildSync({
  stdin: {
    contents: `export { safeCloudData, mapExpenseRecords, mapLogRecords, mapCashClosureRecords }
      from './src/utils/cloudMappers.js';`,
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const mappers = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const openedAt = '2026-12-30T09:00:00-03:00';
const rows = [
  { id: 1, created_at: '2026-12-30T11:00:00-03:00', amount: 120, payment_method: 'Efectivo' },
  { id: 2, created_at: '2026-12-30T12:00:00-03:00', amount: 80, payment_method: 'Débito' },
];

function loaders(expenses) {
  let reads = 0;
  const read = async (_, columns) => {
    if (columns === 'expenses') {
      reads++;
      return { data: expenses, error: null };
    }
    return { data: [], error: null };
  };
  const deps = {
    ...mappers, summarizeCloudResults,
    CLOUD_SELECTS: { expenses: 'expenses', logsSummary: 'logs', cashClosuresSummary: 'closures' },
    CLOUD_FETCH_BATCH_SIZE: 200, CLOUD_RECENT_SYNC_LIMIT: 50,
    isRecoverableCloudError: () => false,
    runSelectWithSchemaFallback: read,
    fetchAllChronologicalRowsWithSelectFallback: read,
    fetchRecentRowsWithSelectFallback: read,
    fetchRowsCreatedAfterWithSelectFallback: read,
  };
  const load = new Function(...Object.keys(deps), app.slice(start, end) + `
    return { expenses: fetchDashboardExpensesPayload, full: fetchDashboardCloudPayload,
      recent: fetchRecentDashboardCloudPayload, since: fetchDashboardCloudPayloadSince };
  `)(...Object.values(deps));
  return { ...load, reads: () => reads };
}

for (const mode of ['full', 'recent', 'since']) {
  test(`Dashboard ${mode} conserva los gastos cargados por separado para el cierre`, async () => {
    const load = loaders(rows);
    const [separate, dashboard] = await Promise.all([
      load.expenses({ full: true }),
      load[mode]({ includeExpenses: false, expensesAfter: openedAt }),
    ]);
    assert.equal(load.reads(), 1);
    assert.equal(dashboard.expenses, null);
    const cycle = getRegisterCycle([], dashboard.expenses ?? separate.expenses, openedAt);
    assert.deepEqual(cycle.cycleExpenses.map(row => row.id), [1, 2]);
    assert.equal(cycle.summary.totalExpenses, 200);
    assert.equal(cycle.summary.cashExpenses, 120);
  });

  test(`Dashboard ${mode} respeta una consulta de gastos solicitada, incluso vacía`, async () => {
    for (const data of [[], rows]) {
      const load = loaders(data);
      const dashboard = await load[mode]({ expensesAfter: openedAt });
      assert.equal(load.reads(), 1);
      assert.deepEqual(dashboard.expenses.map(row => row.id), data.map(row => row.id));
    }
  });
}

test('un cierre que comparte una carga en curso exige gastos verificados en la nube', async () => {
  const begin = app.indexOf('const loadDashboardCloudData =');
  const finish = app.indexOf('const loadHistoryCloudData =', begin);
  assert.ok(begin >= 0 && finish > begin);
  const expenses = { cloudRefreshFailed: true };
  const deps = {
    isLocalDemoMode: () => false,
    doesCloudLoadCoverRequest,
    resolveCoveredCloudLoadResult,
    moduleLoadPromisesRef: { current: { dashboard: Promise.resolve(true) } },
    moduleLoadRequestOptionsRef: { current: { dashboard: { full: true, includeTransactions: true } } },
    moduleLoadStateRef: { current: { dashboard: {}, transactions: {}, expenses } },
  };
  const load = new Function(...Object.keys(deps),
    app.slice(begin, finish) + 'return loadDashboardCloudData;')(...Object.values(deps));
  const close = { full: true, force: true, requireCloud: true };
  assert.equal(await load(close), false);
  assert.equal(await load({ ...close, requireCloud: false }), true);
  expenses.cloudRefreshFailed = false;
  assert.equal(await load(close), true);
});
