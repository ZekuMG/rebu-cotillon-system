import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCurrency, formatDateAR, formatNumber, formatPrice, formatTimeAR, formatTimeFullAR,
} from '../src/utils/helpers.js';

test('fecha y hora mantienen la medianoche de Buenos Aires al alternar formatos', () => {
  for (const [iso, date, time] of [
    ['2026-12-31T02:59:59.999Z', '30/12/26', '23:59:59'],
    ['2026-12-31T03:00:00.000Z', '31/12/26', '00:00:00'],
    ['2026-12-31T23:04:06-03:00', '31/12/26', '23:04:06'],
    ['2024-03-01T01:09:05Z', '29/02/24', '22:09:05'],
  ]) {
    for (const value of [iso, new Date(iso)]) {
      assert.equal(formatDateAR(value), date);
      assert.equal(formatTimeAR(value), time.slice(0, 5));
      assert.equal(formatTimeFullAR(value), time);
    }
  }
});

test('las fechas ausentes o inválidas conservan sus indicadores', () => {
  for (const value of [null, undefined, '', 'inválida', new Date(NaN)]) {
    assert.equal(formatDateAR(value), '--/--/--');
    assert.equal(formatTimeAR(value), '--:--');
    assert.equal(formatTimeFullAR(value), '--:--:--');
  }
});

test('precios y moneda conservan miles, redondeo y centavos', () => {
  for (const [value, price, currency] of [
    [0, '0', '$0,00'],
    ['1500.5', '1.501', '$1.500,50'],
    [-1234567.895, '-1.234.568', '$-1.234.567,90'],
    [1.005, '1', '$1,01'],
  ]) {
    assert.equal(formatPrice(value), price);
    assert.equal(formatCurrency(value), currency);
  }
});

test('formatNumber reutiliza cada precisión sin mezclar los decimales', () => {
  assert.equal(formatNumber('1500.5'), '1.501');
  assert.equal(formatNumber('1500.5', 3), '1.500,500');
  assert.equal(formatNumber(-1250.149, 2), '-1.250,15');
  assert.equal(formatNumber(0, 3), '0,000');
  assert.equal(formatNumber(1234.4), '1.234');
});

test('los importes ausentes o inválidos no reutilizan un resultado anterior', () => {
  for (const value of [null, undefined, '', 'inválido', NaN]) {
    assert.equal(formatPrice(value), '0');
    assert.equal(formatCurrency(value), '$0,00');
    assert.equal(formatNumber(value, 2), '0');
  }
});
