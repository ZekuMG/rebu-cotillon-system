import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  formatCashClosureDate,
  formatCashClosureTime,
  getCashClosureDate,
  getCashClosureDayKey,
  sortCashClosuresDesc,
} from '../src/utils/cashClosureDates.js';

test('los cierres priorizan su día registrado sobre la fecha de carga', () => {
  for (const date of ['2026-11-05', '05/11/26', '5/11/2026']) {
    const closure = { date, closeTime: '9:30 p. m.', createdAt: new Date(2026, 10, 6, 1).toISOString() };
    assert.equal(getCashClosureDate(closure).getTime(), new Date(2026, 10, 5, 21, 30).getTime());
    assert.equal(getCashClosureDayKey(closure), '2026-11-05');
    assert.equal(formatCashClosureDate(closure), '05/11/26');
  }
});

test('cierres sin fecha válida usan una fuente real o permanecen sin fecha', () => {
  const createdAt = new Date(2026, 10, 23, 23, 30).toISOString();
  assert.equal(getCashClosureDate({ date: '31/02/26', created_at: createdAt }).getTime(), Date.parse(createdAt));
  assert.equal(getCashClosureDate({ date: 'invalid', createdAt: 'invalid', created_at: createdAt }).getTime(), Date.parse(createdAt));
  for (const closure of [null, {}, { date: '2026-02-31' }, { date: '31/02/26', createdAt: 'invalid' }]) {
    assert.equal(getCashClosureDate(closure), null);
    assert.equal(getCashClosureDayKey(closure), 'sin-fecha');
    assert.equal(formatCashClosureDate(closure), '--/--/--');
  }
});

test('el día del reporte no cambia al agrupar en distintas zonas horarias', () => {
  const moduleUrl = new URL('../src/utils/cashClosureDates.js', import.meta.url).href;
  for (const timezone of ['America/Argentina/Buenos_Aires', 'UTC', 'Asia/Tokyo']) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { getCashClosureDayKey, formatCashClosureDate } from ${JSON.stringify(moduleUrl)};
      console.log(getCashClosureDayKey({ date: '2026-11-05' }), formatCashClosureDate({ date: '05/11/26' }));
    `], { env: { ...process.env, TZ: timezone }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '2026-11-05 05/11/26', timezone);
  }
});

test('el orden de los reportes sigue la hora de cierre y deja los desconocidos al final', () => {
  const closures = [
    { id: 900, date: '05/11/26', closeTime: '10:30' },
    { id: 1, date: '2026-11-05', closeTime: '21:30' },
    { id: 3, date: '06/11/26', closeTime: '09:00' },
    { id: 1000, date: '31/02/26' },
  ];
  assert.deepEqual(sortCashClosuresDesc(closures).map((closure) => closure.id), [3, 1, 900, 1000]);
  assert.deepEqual(closures.map((closure) => closure.id), [900, 1, 3, 1000]);
});

test('la caché conserva el día y la hora de los cierres', () => {
  const closure = { date: '2026-11-05', close_time: '23:59:59', createdAt: new Date(2026, 10, 6, 1) };
  const cached = JSON.parse(JSON.stringify(closure));
  assert.equal(getCashClosureDate(cached).getTime(), getCashClosureDate(closure).getTime());
  assert.equal(formatCashClosureTime(cached.close_time), '23:59:59');
});

test('lista e impresión validan y normalizan las horas antiguas', () => {
  for (const [value, expected] of [['9:05', '09:05:00'], ['9:05:30 PM', '21:05:30'], ['12:00 a. m.', '00:00:00']]) {
    assert.equal(formatCashClosureTime(value), expected);
  }
  for (const value of [null, '', '25:00', '10:90', '12:00:60', '0:00 PM', '2026-02-31T10:00:00Z']) {
    assert.equal(formatCashClosureTime(value), '--:--');
  }
  const timestamp = new Date(2026, 10, 5, 21, 30).toISOString();
  assert.equal(getCashClosureDate({ date: '2026-11-05', closeTime: timestamp }).getTime(), new Date(2026, 10, 5, 21, 30).getTime());
  assert.equal(formatCashClosureTime(timestamp), '21:30:00');
});
