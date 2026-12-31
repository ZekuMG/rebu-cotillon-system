import test from 'node:test';
import assert from 'node:assert/strict';
import { capturePosRegister, registerPosSaleForShift } from '../src/utils/posRegisterShift.js';
import { createPosCheckoutJournal, executePosCheckoutAttempt } from '../src/utils/posCheckoutRecovery.js';
import { createOfflineActionQueue, confirmOfflineAction } from '../src/utils/offlineActionQueue.js';

const opening = '2026-12-20T23:30:00.123456-03:00';
const capture = '2026-12-21T02:59:30.123Z';
const makeAttempt = () => ({
  cartId: 'test-1', status: 'pending', createdAt: capture,
  request: {
    operationKey: 'pos-test-1', registerOpenedAt: opening, capturedAt: capture,
    salePayload: { total: 200, pos_user_id: 'seller' }, itemsPayload: [{ product_id: 1, quantity: 2 }],
    stockDeltaByProduct: { 1: -2 }, clientPointUpdates: [],
  },
});
const createStorage = () => {
  const rows = new Map();
  return { getItem: key => rows.get(key) || null, setItem: (key, value) => rows.set(key, value) };
};
const register = (request, rpc) => registerPosSaleForShift({
  request, supabase: { rpc }, canUseTransactionRpcs: async () => true,
  retryOnSupabaseClockSkew: operation => operation(),
});
const shiftError = {
  code: 'PT409', details: 'REBU_POS_SHIFT_NOT_RECORDED',
  message: 'La caja se cerró o cambió de turno. No se registró la venta.',
};

test('el cobro congela la apertura con microsegundos y rechaza una caja incierta sin generar un nuevo intento', () => {
  const request = capturePosRegister({ registerOpenedAt: opening, isRegisterClosed: false });
  assert.equal(request.registerOpenedAt, opening);
  assert.equal(new Date(request.capturedAt).toISOString(), request.capturedAt);
  assert.throws(() => capturePosRegister({ registerOpenedAt: opening, isRegisterClosed: true }), /cerrada/);
  for (const value of [null, '', 'ayer', '2026-12-01', '2026-02-30T12:00:00Z', '2026-12-20T23:30:00']) {
    assert.throws(() => capturePosRegister({ registerOpenedAt: value, isRegisterClosed: false }), /apertura/);
  }
});

test('un intento sin turno anterior a la actualización solo consulta su clave original', async () => {
  const { request } = makeAttempt();
  delete request.registerOpenedAt;
  delete request.capturedAt;
  const result = await register(request, async (name, args) => {
    assert.equal(name, 'register_pos_sale_for_shift');
    assert.equal(args.p_expected_opened_at, null);
    assert.equal(args.p_captured_at, null);
    assert.equal(args.p_operation_key, request.operationKey);
    return { data: [{ sale_id: 15, _duplicate: true }] };
  });
  assert.equal(result.id, 15);
  assert.equal(result._duplicate, true);
});

test('sin la migración, se conserva el carrito y no se usa la operación de venta sin protección', async () => {
  const journal = createPosCheckoutJournal({ storage: createStorage() });
  const names = [];
  await assert.rejects(executePosCheckoutAttempt({
    journal, attempt: makeAttempt(), registerSale: request => register(request, async name => {
      names.push(name);
      return { error: { code: 'PGRST202' } };
    }),
    loadSale: () => assert.fail('La venta no existe'),
  }), /actualizar la base/);
  assert.deepEqual(names, ['register_pos_sale_for_shift']);
  assert.equal(journal.get('test-1'), null);
});

test('una reapertura tras el corte libera el POS solo al verificar que no se registró la venta y conserva el pendiente', async () => {
  const storage = createStorage();
  const journal = createPosCheckoutJournal({ storage });
  const queue = createOfflineActionQueue({ storage, uuid: () => 'entry-1' });
  const attempt = makeAttempt();
  queue.enqueue({ type: 'offlineSale', actor: { userId: 'operator' }, args: [attempt] });
  const calls = [];
  const confirm = rpc => confirmOfflineAction({
    queue, id: 'entry-1', retrySafe: true, isOnline: () => true, authorize: () => {},
    apply: entry => executePosCheckoutAttempt({
      journal, attempt: entry.args[0],
      registerSale: request => register(request, async (name, params) => {
        assert.equal(name, 'register_pos_sale_for_shift');
        calls.push(params);
        return rpc();
      }),
      loadSale: () => assert.fail('No hay venta que leer'),
    }),
  });
  await confirm(() => { throw new Error('Sin conexión'); });
  assert.equal(journal.get(attempt.cartId).submitted, true);
  await confirm(() => ({ error: { ...shiftError, details: 'OTRO_CONFLICTO' } }));
  assert.equal(journal.get(attempt.cartId).submitted, true);
  const refused = await confirm(() => ({ error: shiftError }));
  assert.equal(refused.status, 'conflict');
  assert.match(refused.error, /cambió de turno/);
  assert.deepEqual(refused.args[0], attempt);
  assert.equal(journal.get(attempt.cartId), null);
  assert.equal(calls[0].p_expected_opened_at, opening);
  assert.equal(calls[0].p_captured_at, capture);
  assert.deepEqual(calls[2], calls[0]);
  await assert.rejects(confirm(() => assert.fail('El turno anterior no se puede reintentar')), /Revisá/);
  assert.equal(queue.discard('entry-1').status, 'discarded');
});
