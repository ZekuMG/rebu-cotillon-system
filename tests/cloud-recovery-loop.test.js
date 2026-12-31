import assert from 'node:assert/strict';
import test from 'node:test';
import { createCloudRecoveryLoop } from '../src/utils/cloudRecoveryLoop.js';

const createTimers = () => {
  let nextId = 1;
  const pending = new Map();
  return {
    pending,
    setTimeoutFn(callback, delayMs) {
      const id = nextId++;
      pending.set(id, { callback, delayMs });
      return id;
    },
    clearTimeoutFn(id) {
      pending.delete(id);
    },
    delay() {
      assert.equal(pending.size, 1, 'Debe haber un solo temporizador de recuperación');
      return pending.values().next().value.delayMs;
    },
    fire() {
      assert.equal(pending.size, 1, 'No debe superponer intentos');
      const [id, timer] = pending.entries().next().value;
      pending.delete(id);
      return timer.callback();
    },
  };
};

test('la recuperación espera 15, 30 y hasta 60 segundos; un éxito reinicia la pausa', async () => {
  const timers = createTimers();
  const results = [false, false, false, true];
  let calls = 0;
  const loop = createCloudRecoveryLoop({
    ...timers,
    shouldAttempt: () => true,
    recover: async () => { calls++; return results.shift(); },
  });

  assert.equal(timers.delay(), 15000);
  for (const expectedDelay of [30000, 60000, 60000, 15000]) {
    await timers.fire();
    assert.equal(timers.delay(), expectedDelay);
  }
  assert.equal(calls, 4);
  loop.dispose();
});

test('omitir la recuperación no consulta la nube y reinicia la pausa tras un fallo', async () => {
  const timers = createTimers();
  let allowed = false;
  let calls = 0;
  const loop = createCloudRecoveryLoop({
    ...timers,
    shouldAttempt: () => allowed,
    recover: async () => { calls++; return false; },
  });

  await timers.fire();
  assert.equal(calls, 0);
  assert.equal(timers.delay(), 15000);
  allowed = true;
  await timers.fire();
  assert.equal(calls, 1);
  assert.equal(timers.delay(), 30000);
  allowed = false;
  await timers.fire();
  assert.equal(calls, 1);
  assert.equal(timers.delay(), 15000);
  loop.dispose();
});

test('no programa otro intento hasta que termina la lectura en curso', async () => {
  const timers = createTimers();
  let finish;
  let calls = 0;
  const loop = createCloudRecoveryLoop({
    ...timers,
    shouldAttempt: () => true,
    recover: () => {
      calls++;
      return new Promise((resolve) => { finish = resolve; });
    },
  });

  const running = timers.fire();
  assert.equal(calls, 1);
  assert.equal(timers.pending.size, 0);
  await Promise.resolve();
  assert.equal(timers.pending.size, 0);
  finish(false);
  await running;
  assert.equal(calls, 1);
  assert.equal(timers.delay(), 30000);
  loop.dispose();
});

test('desmontar cancela el temporizador antes de consultar la nube', () => {
  const timers = createTimers();
  const loop = createCloudRecoveryLoop({
    ...timers,
    shouldAttempt: () => assert.fail('No debe comprobar una recuperación cancelada'),
    recover: () => assert.fail('No debe consultar después de desmontar'),
  });

  assert.equal(timers.pending.size, 1);
  loop.dispose();
  loop.dispose();
  assert.equal(timers.pending.size, 0);
});

test('una lectura que termina después de desmontar no reactiva los reintentos', async () => {
  const timers = createTimers();
  let finish;
  const loop = createCloudRecoveryLoop({
    ...timers,
    shouldAttempt: () => true,
    recover: () => new Promise((resolve) => { finish = resolve; }),
  });

  const running = timers.fire();
  loop.dispose();
  finish(false);
  await running;
  assert.equal(timers.pending.size, 0);
});

test('un error se registra y permite recuperar en el siguiente intento', async () => {
  const timers = createTimers();
  const failure = new TypeError('Failed to fetch');
  const errors = [];
  let calls = 0;
  const loop = createCloudRecoveryLoop({
    ...timers,
    shouldAttempt: () => true,
    recover: async () => {
      calls++;
      if (calls === 1) throw failure;
      return true;
    },
    onError: (error) => errors.push(error),
  });

  await timers.fire();
  assert.deepEqual(errors, [failure]);
  assert.equal(timers.delay(), 30000);
  await timers.fire();
  assert.equal(calls, 2);
  assert.equal(timers.delay(), 15000);
  loop.dispose();
});

test('los avisos de red y del canal comparten el intento en curso y respetan la espera', async () => {
  const timers = createTimers();
  const attempts = [];
  let finish;
  const loop = createCloudRecoveryLoop({
    ...timers, shouldAttempt: () => true,
    recover: (attempt) => {
      attempts.push(attempt);
      return new Promise((resolve) => { finish = resolve; });
    },
  });
  const first = loop.request({ networkRestored: true });
  loop.request({ networkRestored: true });
  loop.request();
  assert.deepEqual(attempts, [1]);
  assert.equal(timers.pending.size, 0);
  finish(false);
  await first;
  loop.request();
  assert.equal(timers.delay(), 30000);
  const retry = timers.fire();
  assert.deepEqual(attempts, [1, 2]);
  finish(true);
  await retry;
  assert.equal(timers.delay(), 15000);
  loop.dispose();
  loop.request();
  assert.equal(timers.pending.size, 0);
});
