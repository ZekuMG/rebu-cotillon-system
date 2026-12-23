import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { parseDateTimeValue, parseDateValue } from '../src/utils/dateParsing.js';
import { normalizeDate } from '../src/utils/helpers.js';

// Bundle the real mapper and metrics modules, which use Vite's extensionless imports.
const { outputFiles } = buildSync({
  stdin: {
    contents: `export * from './src/utils/salesMetricsCore.js'; export * from './src/utils/cloudMappers.js';`,
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const {
  getTransactionDate, getRecordDate, parseMetricDate, buildSalesDataset,
  mapSaleRecords, mapLogRecords, mapExpenseRecords, mapMemberRecords,
} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

test('historial y métricas leen ISO y fechas argentinas como el mismo día local', () => {
  for (const parse of [normalizeDate, parseMetricDate, parseDateValue]) {
    for (const value of ['2026-11-05', '05/11/26', '5/11/2026', '05-11-26']) {
      assert.equal(parse(value).getTime(), new Date(2026, 10, 5).getTime());
    }
  }
});

test('el mapper conserva la fecha de alta del socio al recuperar un registro normalizado', () => {
  const [cached] = mapMemberRecords([{ id: 1, createdAt: '2026-11-05', member_number: 1 }]);
  const [fallback] = mapMemberRecords([{ id: 2, created_at: 'invalid', createdAt: '05/11/26', member_number: 2 }]);
  assert.equal(cached.createdAt, '2026-11-05');
  assert.equal(fallback.createdAt, '05/11/26');
  assert.equal(mapMemberRecords([{ id: 3, created_at: '2026-02-31' }])[0].createdAt, null);
});

test('no se normalizan fechas inexistentes ni horas fuera del calendario', () => {
  for (const value of [
    '2026-02-31', '31/02/26', '2026-13-01', '2026-00-01', '2026-11-00',
    '2026-02-31T10:30:00Z', '2026-11-23T24:00:00Z', '2026-11-23T10:60:00Z',
    '', null, undefined, 'Invalid Date', '11/23/26',
  ]) {
    assert.equal(parseMetricDate(value), null, String(value));
  }
  assert.equal(parseMetricDate('29/02/2024').getDate(), 29);
  assert.equal(parseMetricDate(new Date(NaN)), null);
});

test('la hora de un timestamp válido prevalece sobre textos de presentación viejos', () => {
  const createdAt = '2026-11-24T02:59:59.987Z';
  assert.equal(getTransactionDate({ createdAt, time: '08:00' }).getTime(), Date.parse(createdAt));
  assert.equal(getTransactionDate({ created_at: createdAt, sortDate: new Date(2029, 4, 18) }).getTime(), Date.parse(createdAt));
});

test('la fecha y hora antiguas admiten 24h, AM/PM y los indicadores locales', () => {
  for (const clock of ['15:30:45', '3:30:45 PM', '3:30:45 p. m.']) {
    assert.equal(getTransactionDate({ date: '05/11/26', time: clock }).getTime(), new Date(2026, 10, 5, 15, 30, 45).getTime());
  }
  assert.equal(parseDateTimeValue('2026-11-05', '12:15 AM').getHours(), 0);
  assert.equal(parseDateTimeValue('2026-11-05', '12:15 PM').getHours(), 12);
  assert.equal(parseDateTimeValue('2026-11-05', '25:90').getDate(), 5);
});

test('una fuente inválida no oculta otra fecha válida y los datos sin fecha quedan desconocidos', () => {
  assert.equal(getTransactionDate({ createdAt: 'invalid', created_at: '2026-11-05T15:30:00Z' }).getTime(), Date.parse('2026-11-05T15:30:00Z'));
  assert.equal(getTransactionDate({ sortDate: '2026-11-05T15:30:00Z' }).getTime(), Date.parse('2026-11-05T15:30:00Z'));
  assert.equal(getRecordDate({ metricDate: 'invalid', created_at: '2026-11-05T15:30:00Z' }).getTime(), Date.parse('2026-11-05T15:30:00Z'));
  assert.equal(getTransactionDate({ date: '31/02/26' }), null);
  assert.equal(getTransactionDate({}), null);
  assert.equal(getRecordDate({}), null);
});

test('el mapper no inventa hoy como fecha para ventas, logs ni gastos sin fecha', () => {
  for (const value of [null, '2026-02-31T10:00:00Z', 'invalid']) {
    const [sale] = mapSaleRecords([{ id: 1, total: 100, created_at: value }]);
    const [log] = mapLogRecords([{ id: 2, action: 'Venta Realizada', created_at: value }]);
    const [expense] = mapExpenseRecords([{ id: 3, amount: 20, created_at: value }]);
    assert.equal(sale.date, '--/--/--');
    assert.equal(log.date, '--/--/--');
    assert.equal(expense.date, '--/--/--');
    assert.equal(getTransactionDate(sale), null);
    assert.equal(getTransactionDate(log), null);
    assert.equal(getRecordDate(expense), null);
  }
});

test('el gasto conserva su día operativo aunque haya una fecha derivada vieja', () => {
  const expense = {
    expense_date: '2026-11-05', created_at: '2026-11-23T15:30:00Z',
    metricDate: '2029-05-18T15:30:00Z',
  };
  assert.equal(getRecordDate(expense).getTime(), new Date(2026, 10, 5, ...[
    new Date(expense.created_at).getHours(), new Date(expense.created_at).getMinutes(),
  ]).getTime());
});

test('la caché conserva el mismo total de ventas y gastos en cada día', () => {
  const transactions = [
    { id: 1, date: '05/11/26', time: '15:30', total: 100, items: [] },
    { id: 2, created_at: new Date(2026, 10, 5, 23, 59, 59, 999).toISOString(), total: 200, items: [] },
    { id: 3, date: '2026-11-06', time: '00:00', total: 400, items: [] },
    { id: 4, date: '2026-02-31', total: 800, items: [] },
    { id: 5, total: 1600, items: [] },
  ];
  const expenses = [{ id: 8, expense_date: '2026-11-05', created_at: new Date(2026, 10, 23, 15).toISOString(), amount: 30 }];
  const input = {
    transactions, expenses, inventory: [], dailyLogs: [], filters: {},
    range: { start: new Date(2026, 10, 5), end: new Date(2026, 10, 5, 23, 59, 59, 999) },
  };
  const live = buildSalesDataset(input);
  const cached = buildSalesDataset({ ...input, transactions: JSON.parse(JSON.stringify(transactions)), expenses: JSON.parse(JSON.stringify(expenses)) });
  assert.deepEqual(cached.filteredTransactions.map((tx) => tx.id), [1, 2]);
  assert.equal(cached.stats.revenue, 300);
  assert.equal(cached.stats.expenses, 30);
  assert.deepEqual(cached.stats, live.stats);
});
