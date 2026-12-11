import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { fileURLToPath } from 'node:url';

process.env.TZ = 'America/Argentina/Buenos_Aires';

const { outputFiles } = buildSync({
  stdin: {
    contents: `export * from './src/utils/salesMetricsCore.js';`,
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
});

const {
  buildSalesDataset,
  makeDashboardRange,
  normalizeDashboardRangeMode,
} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

const localDate = (year, month, day, hour = 12) => new Date(year, month - 1, day, hour, 0, 0, 0);
const dateParts = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours()];

test('el modo móvil conserva las ventanas actuales y sigue siendo el valor inicial', () => {
  const now = localDate(2026, 12, 10);

  const week = makeDashboardRange('week', now);
  const month = makeDashboardRange('month', now, 'rolling');
  const year = makeDashboardRange('year', now, 'rolling');

  assert.equal(week.mode, 'rolling');
  assert.deepEqual(dateParts(week.start), [2026, 12, 4, 0]);
  assert.deepEqual(dateParts(month.start), [2026, 11, 11, 0]);
  assert.deepEqual(dateParts(year.start), [2026, 1, 1, 0]);
  assert.equal(normalizeDashboardRangeMode('valor-desconocido'), 'rolling');
});

test('la semana calendario empieza el lunes incluso al cruzar de año', () => {
  const range = makeDashboardRange('week', localDate(2027, 1, 1), 'calendar');

  assert.deepEqual(dateParts(range.start), [2026, 12, 28, 0]);
  assert.deepEqual(dateParts(range.end), [2027, 1, 1, 23]);
  assert.equal(range.label, 'Semana calendario');
});

test('el mes calendario respeta febrero bisiesto y los meses de 30 y 31 días', () => {
  const leapFebruary = makeDashboardRange('month', localDate(2028, 2, 29), 'calendar');
  const april = makeDashboardRange('month', localDate(2026, 4, 30), 'calendar');
  const january = makeDashboardRange('month', localDate(2026, 1, 31), 'calendar');

  assert.deepEqual(dateParts(leapFebruary.start), [2028, 2, 1, 0]);
  assert.deepEqual(dateParts(leapFebruary.end), [2028, 2, 29, 23]);
  assert.deepEqual(dateParts(april.start), [2026, 4, 1, 0]);
  assert.deepEqual(dateParts(april.end), [2026, 4, 30, 23]);
  assert.deepEqual(dateParts(january.start), [2026, 1, 1, 0]);
  assert.deepEqual(dateParts(january.end), [2026, 1, 31, 23]);
});

test('el año calendario empieza el 1 de enero y día coincide en ambos modos', () => {
  const now = localDate(2026, 7, 19, 10);
  const year = makeDashboardRange('year', now, 'calendar');
  const rollingDay = makeDashboardRange('day', now, 'rolling');
  const calendarDay = makeDashboardRange('day', now, 'calendar');

  assert.deepEqual(dateParts(year.start), [2026, 1, 1, 0]);
  assert.deepEqual(dateParts(year.end), [2026, 7, 19, 23]);
  assert.equal(rollingDay.start.getTime(), calendarDay.start.getTime());
  assert.equal(rollingDay.end.getTime(), calendarDay.end.getTime());
});

test('ventas y gastos usan juntos el rango calendario local', () => {
  const range = makeDashboardRange('month', localDate(2026, 3, 15), 'calendar');
  const dataset = buildSalesDataset({
    range,
    transactions: [
      { id: 'before', createdAt: '2026-02-28T23:59:59-03:00', total: 10, items: [] },
      { id: 'first', createdAt: '2026-03-01T00:00:00-03:00', total: 20, items: [] },
      { id: 'today', createdAt: '2026-03-15T22:30:00-03:00', total: 30, items: [] },
      { id: 'after', createdAt: '2026-03-16T00:00:00-03:00', total: 40, items: [] },
    ],
    expenses: [
      { id: 'expense-before', expenseDate: '2026-02-28', amount: 5 },
      { id: 'expense-first', expenseDate: '2026-03-01', amount: 7 },
      { id: 'expense-today', expenseDate: '2026-03-15', amount: 11 },
      { id: 'expense-after', expenseDate: '2026-03-16', amount: 13 },
    ],
  });

  assert.deepEqual(dataset.filteredTransactions.map((sale) => sale.id), ['first', 'today']);
  assert.deepEqual(dataset.filteredExpenses.map((expense) => expense.id), ['expense-first', 'expense-today']);
  assert.equal(dataset.stats.revenue, 50);
  assert.equal(dataset.stats.expenses, 18);
  assert.equal(dataset.stats.net, 32);
});
