import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createCloudSourceTracker,
  describeCloudSourceFailures,
  formatCloudConnectionReport,
} from '../src/utils/cloudConnectionDiagnostics.js';
import { fetchCloudPayloadWithRetries } from '../src/utils/cloudLoadControl.js';

test('al vencer la carga quedan identificadas las fuentes lentas aunque respondan tarde', async () => {
  let clock = 0;
  let expire;
  let tracker;
  let resolveProducts;
  const load = fetchCloudPayloadWithRetries({
    timeoutMs: 30000,
    setTimeoutFn: (callback) => { expire = callback; },
    clearTimeoutFn: () => {},
    fetchPayload: async ({ signal }) => {
      tracker = createCloudSourceTracker({ signal, now: () => clock });
      const products = tracker.track('productos', () => new Promise((resolve) => {
        resolveProducts = resolve;
      }));
      const clients = { data: [{ name: 'Dato privado' }] };
      assert.equal(await tracker.track('clientes', async () => {
        clock = 120;
        return clients;
      }), clients);
      assert.deepEqual(tracker.snapshot(), [
        { source: 'productos', status: 'pending', elapsedMs: 120 },
        { source: 'clientes', status: 'ok', elapsedMs: 120 },
      ]);
      clock = 30000;
      expire();
      return products;
    },
  });

  await assert.rejects(load, { code: 'REBU_TIMEOUT' });
  const atTimeout = tracker.snapshot();
  assert.deepEqual(atTimeout, [
    { source: 'productos', status: 'aborted', elapsedMs: 30000 },
    { source: 'clientes', status: 'ok', elapsedMs: 120 },
  ]);
  clock = 45000;
  resolveProducts({ data: [] });
  await Promise.resolve();
  assert.deepEqual(tracker.snapshot(), atTimeout);
  await assert.rejects(tracker.track('caja', () => assert.fail('No debe iniciarse')), { name: 'AbortError' });
});

test('medir conserva tanto los errores devueltos por Supabase como las excepciones', async () => {
  let clock = 10;
  const { track, snapshot } = createCloudSourceTracker({ now: () => clock });
  const failure = { error: { code: '42501', message: 'permission denied' } };
  const exception = new Error('Failed to fetch');
  assert.equal(await track('clientes', () => {
    clock += 5;
    return failure;
  }), failure);
  await assert.rejects(track('agenda', () => {
    clock += 12;
    throw exception;
  }), (error) => error === exception);
  assert.deepEqual(snapshot(), [
    { source: 'clientes', status: 'error', elapsedMs: 5 },
    { source: 'agenda', status: 'error', elapsedMs: 12 },
  ]);
});

test('identifica la consulta critica que fallo y conserva su codigo', () => {
  const failures = describeCloudSourceFailures([
    ['productos', { status: 'fulfilled', value: { data: [] } }],
    ['clientes', { status: 'fulfilled', value: { error: { code: '42501', status: 403, message: 'permission denied' } } }],
    ['agenda', { status: 'rejected', reason: new Error('Failed to fetch') }],
  ], ['agenda']);

  assert.deepEqual(failures, [
    { source: 'clientes', critical: true, code: '42501', status: 403, message: 'permission denied' },
    { source: 'agenda', critical: false, code: null, status: null, message: 'Failed to fetch' },
  ]);
});

test('el reporte comparte solo incidentes de nube y datos de diagnostico', () => {
  const report = JSON.parse(formatCloudConnectionReport({
    appVersion: '1.2.52',
    online: true,
    now: new Date('2026-10-19T12:00:00.000Z'),
    entries: [
      { scope: 'checkout', message: 'Datos de una venta' },
      { scope: 'cloud:core', at: '2026-10-19T11:00:00.000Z', code: 'REBU_TIMEOUT', message: 'Carga inicial excedio el tiempo de espera.', elapsedMs: 10000 },
    ],
  }));

  assert.equal(report.appVersion, '1.2.52');
  assert.equal(report.incidents.length, 1);
  assert.equal(report.incidents[0].code, 'REBU_TIMEOUT');
  assert.equal(JSON.stringify(report).includes('Datos de una venta'), false);
});

test('el informe incluye el intento y las duraciones sin copiar el contenido de las consultas', () => {
  const measurement = { source: 'productos', status: 'aborted', elapsedMs: 30000 };
  const report = JSON.parse(formatCloudConnectionReport({
    entries: [{
      scope: 'cloud:core',
      attempt: 2,
      timeoutMs: 30000,
      productSyncMode: 'incremental',
      sourceTimings: [null, { ...measurement, data: [{ barcode: '12345' }], headers: { token: 'privado' } }],
    }],
  }));

  const [incident] = report.incidents;
  assert.equal(incident.attempt, 2);
  assert.equal(incident.timeoutMs, 30000);
  assert.equal(incident.productSyncMode, 'incremental');
  assert.deepEqual(incident.sourceTimings, [measurement]);
});
