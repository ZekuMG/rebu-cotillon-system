import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptOfflineBackup, decryptOfflineBackup, previewOfflineRestore, commitOfflineRestore } from '../src/utils/offlineActionBackup.js';
import { createOfflineActionQueue, confirmOfflineAction, OFFLINE_ACTIONS_KEY } from '../src/utils/offlineActionQueue.js';
import { createPosCheckoutJournal, POS_CHECKOUT_JOURNAL_KEY } from '../src/utils/posCheckoutRecovery.js';

const actor = { userId: 'caja-1', userName: 'Caja' };
const credentials = { project: 'https://rebu.invalid', ownerId: 'owner', password: 'clave de prueba local' };
const now = '2026-12-24T15:12:03.000Z';
const sale = (cartId = 'cart-1', client_id = null) => ({
  type: 'offlineSale', actor, dedupeKey: 'offline-sale:' + cartId,
  args: [{
    cartId, createdAt: now, status: 'pending', actor: { userId: 'empleado' },
    request: {
      operationKey: 'pos-' + cartId + '-test-id', registerOpenedAt: '2026-12-24T11:35:01.033014+00:00', capturedAt: now,
      salePayload: { total: 1000, client_id, pos_user_id: 'empleado' },
      itemsPayload: [{ product_title: 'Producto de prueba', quantity: 1 }],
      stockDeltaByProduct: { 8: -1 }, clientPointUpdates: [],
    },
    logDetails: { items: [{ title: 'Producto de prueba' }], sessionUser: actor, couponCodes: [] },
  }],
});
const expense = { type: 'handleUpdateExpense', actor, args: [8, { description: 'Flete', amount: 4321 }],
  targets: [{ table: 'expenses', id: '8', value: { id: 8, edit_revision: 'version-1' } }] };
function createProfile() {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const queue = createOfflineActionQueue({ storage });
  const journal = createPosCheckoutJournal({ storage });
  return { storage, queue, journal };
}
const backupOf = (...commands) => {
  const { queue } = createProfile();
  return { createdAt: now, entries: commands.map(command => queue.enqueue(command)) };
};

test('exporta únicamente acciones abiertas, cifra la copia y exige la misma cuenta, clave y negocio', async () => {
  const { queue } = createProfile();
  queue.enqueue(expense);
  queue.discard(queue.enqueue(expense).id);
  queue.patch(queue.enqueue(expense).id, { status: 'applied' });
  queue.enqueue(sale());
  const before = queue.read();
  const bytes = await encryptOfflineBackup(before, credentials);
  assert.doesNotMatch(new TextDecoder().decode(bytes), /Flete|prueba|caja-1|empleado/);
  const data = await decryptOfflineBackup(bytes, credentials);
  assert.deepEqual(data.entries, [before[0], before[3]]);
  assert.deepEqual(queue.read(), before);
  for (const patch of [{ ownerId: 'other' }, { password: 'otra clave de prueba' }, { project: 'https://other.invalid' }]) {
    await assert.rejects(decryptOfflineBackup(bytes, { ...credentials, ...patch }), /No se pudo abrir/);
  }
  bytes[bytes.length - 1] ^= 1;
  await assert.rejects(decryptOfflineBackup(bytes, credentials), /No se pudo abrir/);
  await assert.rejects(decryptOfflineBackup(bytes.subarray(2), credentials), /respaldo válido/);
});

test('bloquea contenido inválido, secretos y operaciones todavía en curso', async () => {
  const { entries } = backupOf(sale());
  await assert.rejects(encryptOfflineBackup([], credentials), /No hay pendientes/);
  await assert.rejects(encryptOfflineBackup(entries, { ...credentials, ownerId: null }), /propietario/);
  await assert.rejects(encryptOfflineBackup(entries, { ...credentials, password: 'corta' }), /12/);
  await assert.rejects(encryptOfflineBackup([{ ...entries[0], status: 'applying' }], credentials), /en curso/);
  await assert.rejects(encryptOfflineBackup([{ ...entries[0], password: 'prohibida' }], credentials), /respaldo válido/);
  for (const patch of [{ args: [] }, { saleId: 2 }, { type: 'toString' }, { actor: { userId: 'otro', userName: 'Otra caja' } }]) {
    await assert.rejects(encryptOfflineBackup([{ ...entries[0], ...patch }], credentials), /respaldo válido/);
  }
  for (const change of [
    attempt => { attempt.request.salePayload.pos_user_id = 'otro'; },
    attempt => { attempt.logDetails.items[0].title = 'Otro artículo'; },
    attempt => { attempt.request.itemsPayload[0].quantity = 10; },
    attempt => { attempt.request.clientPointUpdates = [{ client_id: 9, points: 50 }]; },
    attempt => { attempt.couponUpdate = { clientId: 9 }; },
  ]) {
    const altered = structuredClone(entries);
    change(altered[0].args[0]);
    await assert.rejects(encryptOfflineBackup(altered, credentials), /respaldo válido/);
  }
  await assert.rejects(encryptOfflineBackup([entries[0], { ...entries[0], id: 'second' }], credentials), /respaldo válido/);
});

test('permite revisar sin escribir y conserva la venta congelada, su turno y la revisión del gasto', async () => {
  const source = backupOf(expense, sale());
  const { storage, queue } = createProfile();
  const before = queue.enqueue({ ...expense, actor: { ...actor, userId: 'otro' } });
  const plan = previewOfflineRestore(storage, source);
  assert.deepEqual(queue.read(), [before]);
  assert.equal(plan.sales, 1);
  assert.equal(plan.skipped, 0);
  assert.equal(commitOfflineRestore(storage, plan), 2);
  const [local, restoredExpense, restoredSale] = queue.read();
  assert.deepEqual(local, before);
  assert.deepEqual(restoredExpense.targets, expense.targets);
  assert.equal(restoredExpense.status, 'review');
  assert.equal(restoredSale.status, 'review');
  assert.deepEqual(restoredSale.args, source.entries[1].args);
  assert.equal(storage.getItem(POS_CHECKOUT_JOURNAL_KEY), null);
  await assert.rejects(confirmOfflineAction({ queue, id: restoredExpense.id, apply: assert.fail }), /Revisá/);
  const calls = [];
  await confirmOfflineAction({ queue, id: restoredSale.id, retrySafe: true, isOnline: () => true,
    authorize: async () => {}, apply: async entry => calls.push(entry.args[0].request) });
  assert.deepEqual(calls, [sale().args[0].request]);
  const repeated = previewOfflineRestore(storage, source);
  assert.equal(repeated.skipped, 2);
  assert.equal(commitOfflineRestore(storage, repeated), 0);
  assert.equal(queue.read()[2].status, 'applied');
});

test('respaldo viejo nunca reactiva acciones descartadas, confirmadas o en conflicto', () => {
  const { storage, queue } = createProfile();
  const source = { createdAt: now, entries: [queue.enqueue(expense), queue.enqueue(sale()), queue.enqueue(expense)] };
  queue.discard(source.entries[0].id);
  queue.patch(source.entries[1].id, { status: 'applied' });
  queue.patch(source.entries[2].id, { status: 'conflict' });
  const before = storage.getItem(OFFLINE_ACTIONS_KEY);
  assert.equal(commitOfflineRestore(storage, previewOfflineRestore(storage, source)), 0);
  assert.equal(storage.getItem(OFFLINE_ACTIONS_KEY), before);
  const newProfile = createProfile();
  const conflict = previewOfflineRestore(newProfile.storage, { createdAt: now, entries: [queue.read()[2]] });
  assert.equal(conflict.additions[0].status, 'conflict');
});

test('omite cobros ya presentes en el diario del POS o la bandeja aunque cambie el ID local', () => {
  const { storage, queue, journal } = createProfile();
  const source = backupOf(sale(), sale('cart-2'));
  journal.ensure({ ...sale().args[0], submitted: true });
  queue.enqueue(sale('cart-2'));
  const before = storage.getItem(POS_CHECKOUT_JOURNAL_KEY);
  assert.equal(commitOfflineRestore(storage, previewOfflineRestore(storage, source)), 0);
  assert.equal(storage.getItem(POS_CHECKOUT_JOURNAL_KEY), before);
  assert.equal(queue.read().length, 1);
});

test('conserva el orden entre ventas del mismo socio y evita mezclar dos secuencias', () => {
  const { storage, queue } = createProfile();
  const source = backupOf(sale('a', 5), sale('b', 5));
  commitOfflineRestore(storage, previewOfflineRestore(storage, source));
  assert.deepEqual(queue.read().map(entry => entry.id), source.entries.map(entry => entry.id));
  assert.throws(() => previewOfflineRestore(storage, backupOf(sale('c', 5))), /mismo socio/);
  const other = backupOf(sale('a'));
  other.entries[0].args[0].request.operationKey += '-other';
  assert.throws(() => previewOfflineRestore(storage, other), /mismo carrito/);
});

test('rechaza cambios simultáneos, falta de espacio y bandejas ilegibles sin reemplazar el registro', () => {
  const { storage, queue, journal } = createProfile();
  const source = backupOf(sale(), expense);
  let plan = previewOfflineRestore(storage, source);
  queue.enqueue(expense);
  assert.throws(() => commitOfflineRestore(storage, plan), /cambió/);
  plan = previewOfflineRestore(storage, source);
  journal.ensure(sale('otro').args[0]);
  assert.throws(() => commitOfflineRestore(storage, plan), /cambió/);
  plan = previewOfflineRestore(storage, source);
  const before = storage.getItem(OFFLINE_ACTIONS_KEY);
  assert.throws(() => commitOfflineRestore({ ...storage, setItem: () => { throw Error('quota'); } }, plan), /espacio/);
  assert.equal(storage.getItem(OFFLINE_ACTIONS_KEY), before);
  storage.setItem(OFFLINE_ACTIONS_KEY, 'dañado');
  assert.throws(() => previewOfflineRestore(storage, source));
  assert.equal(storage.getItem(OFFLINE_ACTIONS_KEY), 'dañado');
});
