import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  formatOrderCreatedAt, formatOrderCreatedDate, formatOrderPickupDate,
  getOrderCreatedDate, getOrderPickupDateError, normalizeOrderPickupDate, sortOrdersByCreatedDate,
} from '../src/utils/orderDates.js';
import { buildBudgetPdfPayload } from '../src/utils/budgetHelpers.js';
import { createOrderPaymentEntry, normalizeOrderPaymentHistory } from '../src/utils/paymentBreakdown.js';
import exportPdfModule from '../electron-export-pdf.cjs';

test('pedidos y presupuestos interpretan las fechas antiguas sin intercambiar día y mes', () => {
  for (const createdAt of ['2026-11-05', '05/11/26', '05/11/2026']) {
    assert.equal(formatOrderCreatedDate({ createdAt }), '05/11/26');
    assert.equal(formatOrderCreatedAt({ createdAt }), '05/11/26');
  }
  assert.equal(formatOrderCreatedAt({ createdAt: '05/11/26', time: '3:30 p. m.' }), '05/11/26 - 15:30 hs');
  assert.equal(formatOrderCreatedDate({ createdAt: '2026-11-24T02:30:00Z' }), '23/11/26');
  assert.equal(getOrderCreatedDate({ createdAt: 'invalid', created_at: '2026-11-05T15:30:00Z' }).getTime(), Date.parse('2026-11-05T15:30:00Z'));
});

test('el retiro es un día de calendario, admite fechas futuras y no desborda días inválidos', () => {
  for (const value of ['2026-11-30', '30/11/2026', '2026-11-30T00:00:00Z']) {
    assert.equal(normalizeOrderPickupDate(value), '2026-11-30');
    assert.equal(formatOrderPickupDate(value), '30/11/26');
    assert.equal(getOrderPickupDateError(value), '');
  }
  for (const value of ['2026-02-31', '31/02/26', '2026-11-30T25:00:00Z']) {
    assert.equal(normalizeOrderPickupDate(value), '');
    assert.equal(formatOrderPickupDate(value), 'Sin fecha');
    assert.match(getOrderPickupDateError(value), /no es válida/);
  }
  assert.equal(normalizeOrderPickupDate('29/02/2024'), '2024-02-29');
  assert.equal(getOrderPickupDateError(''), '');
});

test('creación sin fecha no se reemplaza por el retiro ni por hoy', () => {
  const record = { createdAt: '31/02/26', pickupDate: '2026-11-30' };
  assert.equal(getOrderCreatedDate(record), null);
  assert.equal(formatOrderCreatedDate(record), '--/--/--');
  assert.equal(formatOrderCreatedAt(record), 'Sin fecha');
});

test('el orden cronológico de pedidos es idéntico después de recuperar la caché', () => {
  const rows = [
    { id: 1, createdAt: '05/11/26' },
    { id: 2, createdAt: new Date(2026, 10, 6, 10, 30) },
    { id: 3, createdAt: '2026-02-31', pickupDate: '2026-11-30' },
    { id: 4, createdAt: '2026-06-11' },
  ];
  const expected = [2, 1, 4, 3];
  assert.deepEqual(sortOrdersByCreatedDate(rows).map((row) => row.id), expected);
  assert.deepEqual(sortOrdersByCreatedDate(JSON.parse(JSON.stringify(rows))).map((row) => row.id), expected);
  assert.deepEqual(rows.map((row) => row.id), [1, 2, 3, 4]);
});

test('el orden inicial lee una fecha por pedido, aplica la hora y conserva empates', () => {
  let reads = 0;
  const orders = [
    { id: 1, createdAt: '05/11/26', time: '3:30 p. m.' },
    { id: 2, createdAt: '31/02/26', created_at: '05/11/26', timestamp: '16:15' },
    { id: 3, date: '05/11/26, 15:30' },
    { id: 4, pickupDate: '2030-10-01' },
    { id: 5, createdAt: 'inválida' },
  ].map(row => ({ ...row, get createdAt() { reads++; return row.createdAt; } }));
  assert.deepEqual(sortOrdersByCreatedDate(orders).map(row => row.id), [2, 1, 3, 4, 5]);
  assert.equal(reads, orders.length);
  assert.equal(formatOrderCreatedAt(orders[1]), '05/11/26 - 16:15 hs');
  assert.equal(formatOrderCreatedAt(orders[2]), '05/11/26 - 15:30 hs');
});

test('el PDF usa las fechas validadas y conserva explícitamente una creación desconocida', () => {
  const record = { type: 'order', createdAt: '05/11/26', pickupDate: '2026-11-30', totalAmount: 100 };
  const payload = buildBudgetPdfPayload(record);
  assert.equal(payload.config.createdAtDisplay, '05/11/26');
  assert.equal(payload.config.pickupDate, '30/11/26');
  const html = exportPdfModule.buildExportPdfHtml(payload);
  assert.match(html, /05\/11\/26/);
  assert.match(html, /30\/11\/26/);

  const unknown = buildBudgetPdfPayload({ type: 'budget', createdAt: '2026-02-31', totalAmount: 100 });
  const unknownHtml = exportPdfModule.buildExportPdfHtml({ ...unknown, date: '24/11/26' });
  assert.equal(unknown.config.createdAtDisplay, 'Sin fecha');
  assert.match(unknownHtml, /<div class="date">[^<]*<br><strong>Sin fecha<\/strong>/);
});

test('las fechas de calendario no cambian con la zona horaria del equipo', () => {
  const moduleUrl = new URL('../src/utils/orderDates.js', import.meta.url).href;
  for (const timezone of ['UTC', 'America/Argentina/Buenos_Aires', 'Asia/Tokyo']) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { formatOrderCreatedDate, formatOrderPickupDate } from ${JSON.stringify(moduleUrl)};
      console.log(formatOrderCreatedDate({ createdAt: '2026-11-05' }), formatOrderPickupDate('2026-11-30T00:00:00Z'));
    `], { env: { ...process.env, TZ: timezone }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '05/11/26 30/11/26', timezone);
  }
});

test('los pagos históricos sin fecha no reciben la fecha actual al normalizarlos', () => {
  const lines = [{ method: 'Efectivo', amount: 100 }];
  for (const history of [null, lines, [{ amount: 100, lines }]]) {
    const normalized = normalizeOrderPaymentHistory(history, 'Efectivo', 0, 100);
    assert.equal(normalized[0].createdAt, null);
    assert.equal(normalizeOrderPaymentHistory(JSON.parse(JSON.stringify(normalized)))[0].createdAt, null);
  }
  const historic = normalizeOrderPaymentHistory([{ amount: 100, lines, created_at: '05/11/26' }]);
  assert.equal(formatOrderCreatedDate(historic[0]), '05/11/26');
  const before = Date.now();
  const fresh = createOrderPaymentEntry({ amount: 100, lines });
  assert.ok(Date.parse(fresh.createdAt) >= before && Date.parse(fresh.createdAt) <= Date.now());
});
