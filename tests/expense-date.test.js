import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  formatLocalDateInputValue,
  getExpenseHistoryDate,
  isFutureExpenseDate,
  normalizeExpenseDateValue,
  parseExpenseDateValue,
} from '../src/utils/expenseDates.js';
import { CLOUD_SELECTS } from '../src/utils/cloudSelects.js';

test('la fecha operativa del gasto conserva el dia local', () => {
  const parsedDate = parseExpenseDateValue('2026-08-15');

  assert.equal(formatLocalDateInputValue(parsedDate), '2026-08-15');
  assert.equal(normalizeExpenseDateValue('2026-08-15'), '2026-08-15');
  assert.equal(parseExpenseDateValue('2026-02-31'), null);
});

test('no permite imputar gastos en una fecha futura', () => {
  const now = new Date(2026, 7, 28, 18, 30);

  assert.equal(isFutureExpenseDate('2026-08-28', now), false);
  assert.equal(isFutureExpenseDate('2026-08-29', now), true);
});

test('el historial interpreta fechas argentinas sin intercambiar dia y mes ni desbordar el calendario', () => {
  for (const value of ['05/11/26', '05/11/2026', '05-11-2026']) {
    assert.equal(formatLocalDateInputValue(parseExpenseDateValue(value)), '2026-11-05');
  }
  for (const value of ['31/02/26', '29/02/2026', '15/13/2026', '2026-02-31']) {
    assert.equal(parseExpenseDateValue(value), null);
  }
  assert.equal(formatLocalDateInputValue(parseExpenseDateValue('29/02/2024')), '2024-02-29');
});

test('el historial conserva la fecha y hora operativa despues de pasar por JSON', () => {
  const record = {
    expenseDate: '2026-11-15',
    metricDate: new Date(2026, 10, 15, 12, 15, 30),
    createdAt: new Date(2026, 10, 23, 12, 15, 30).toISOString(),
    time: '12:15:30',
  };
  const liveDate = getExpenseHistoryDate(record);
  const cachedDate = getExpenseHistoryDate(JSON.parse(JSON.stringify(record)));

  assert.equal(formatLocalDateInputValue(cachedDate), '2026-11-15');
  assert.equal(cachedDate.getHours(), 12);
  assert.equal(cachedDate.getMinutes(), 15);
  assert.equal(cachedDate.getSeconds(), 30);
  assert.equal(cachedDate.getTime(), liveDate.getTime());
});

test('la fecha operativa prevalece sobre fechas derivadas viejas y conserva la hora de registro', () => {
  const record = {
    expense_date: '2026-11-15',
    created_at: new Date(2026, 10, 23, 23, 30).toISOString(),
    parsedDate: new Date(2029, 4, 18),
    sortDate: new Date(2029, 4, 18),
    metricDate: new Date(2029, 4, 18).toISOString(),
  };
  const parsedDate = getExpenseHistoryDate(record);

  assert.equal(formatLocalDateInputValue(parsedDate), '2026-11-15');
  assert.equal(parsedDate.getHours(), 23);
  assert.equal(parsedDate.getMinutes(), 30);
  assert.equal(record.parsedDate.getFullYear(), 2029);
});

test('el historial recupera registros antiguos y deja los gastos sin fecha como desconocidos', () => {
  const legacyDate = getExpenseHistoryDate({ date: '05/11/26', time: '09:45' });
  assert.equal(formatLocalDateInputValue(legacyDate), '2026-11-05');
  assert.equal(legacyDate.getHours(), 9);
  assert.equal(legacyDate.getMinutes(), 45);

  const createdAt = new Date(2026, 10, 22, 23, 30);
  assert.equal(getExpenseHistoryDate({ expense_date: '2026-02-31', created_at: createdAt.toISOString() }).getTime(), createdAt.getTime());
  assert.equal(getExpenseHistoryDate({ metricDate: createdAt.toISOString() }).getTime(), createdAt.getTime());
  assert.equal(getExpenseHistoryDate({}), null);
  assert.equal(getExpenseHistoryDate({ date: '31/02/2026' }), null);
  assert.equal(getExpenseHistoryDate({ metricDate: 'Invalid Date', created_at: 'invalid' }), null);
});

test('una hora invalida no desplaza la fecha operativa al dia siguiente', () => {
  const createdAt = new Date(2026, 10, 23, 12, 30);
  const parsedDate = getExpenseHistoryDate({
    expense_date: '2026-11-15', time: '25:90', created_at: createdAt.toISOString(),
  });
  assert.equal(formatLocalDateInputValue(parsedDate), '2026-11-15');
  assert.equal(parsedDate.getHours(), 12);
  assert.equal(parsedDate.getMinutes(), 30);
});

test('el mapper y las metricas priorizan expense_date sobre created_at', async () => {
  const [mapperSource, metricsSource] = await Promise.all([
    readFile(new URL('../src/utils/cloudMappers.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/utils/salesMetricsCore.js', import.meta.url), 'utf8'),
  ]);

  assert.match(mapperSource, /const metricDate = getExpenseHistoryDate\(expense\)/);
  assert.match(mapperSource, /expense_date: expenseDate,[\s\S]+?metricDate,/);
  assert.match(metricsSource, /if \(record\?\.expenseDate \|\| record\?\.expense_date\) return getExpenseHistoryDate\(record\)/);
});

test('la carga y la migracion incluyen la fecha del gasto', async () => {
  const migration = await readFile(
    new URL('../supabase/migrations/20260829023518_add_expense_date.sql', import.meta.url),
    'utf8',
  );

  assert.ok(CLOUD_SELECTS.expenses.split(',').includes('expense_date'));
  assert.match(migration, /add column if not exists expense_date date/i);
  assert.match(migration, /alter column expense_date set not null/i);
});
