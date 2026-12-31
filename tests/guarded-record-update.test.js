import assert from 'node:assert/strict';
import test from 'node:test';
import { updateGuardedRecord } from '../src/utils/guardedRecordUpdate.js';
import { projectOfflineTarget } from '../src/utils/offlineActionCatalog.js';
import { confirmOfflineAction, createOfflineActionQueue } from '../src/utils/offlineActionQueue.js';
import { CLOUD_SELECTS } from '../src/utils/cloudSelects.js';

const first = '60c98c12-ff44-4ca3-a4eb-3c1cebd22957';
const second = '8a78f549-24a6-42d8-86b1-5c50ba1ffd0b';
const expense = { id: 17, amount: 20, description: 'Flete', paymentMethod: 'Efectivo', edit_revision: first };
const member = { id: 1, name: 'Alicia', points: 25, is_active: true, edit_revision: first };
const conflict = { code: 'REBU_RECORD_CONFLICT' };

function mockExpenseTable({ current = expense, result, atWrite } = {}) {
  const writes = [];
  const reads = [];
  const supabase = {
    from(table) {
      assert.equal(table, 'expenses');
      const filters = {};
      let patch;
      return {
        select(columns) { assert.equal(columns, CLOUD_SELECTS.expenses); return this; },
        eq(key, value) { filters[key] = value; return this; },
        update(data) { patch = data; return this; },
        async maybeSingle() {
          if (!patch) { reads.push(filters); return { data: current }; }
          writes.push({ filters, patch });
          if (result) return result;
          const row = atWrite ? atWrite() : current;
          return { data: row && row.id === filters.id && row.edit_revision === filters.edit_revision
            ? { ...row, ...patch, edit_revision: second }
            : null };
        },
      };
    },
  };
  const apply = (original = expense) => updateGuardedRecord({
    supabase, table: 'expenses', id: 17, original, payload: { amount: 45 }, mapRows: rows => rows,
  });
  return { reads, writes, apply };
}

test('gastos filtra por ID y revisión original en la propia escritura y devuelve la versión nueva', async () => {
  assert.ok(CLOUD_SELECTS.clients.split(',').includes('edit_revision'));
  assert.ok(CLOUD_SELECTS.expenses.split(',').includes('edit_revision'));
  const { apply, writes, reads } = mockExpenseTable();
  const saved = await apply();
  assert.deepEqual(writes, [{ filters: { id: 17, edit_revision: first }, patch: { amount: 45 } }]);
  assert.deepEqual(reads, []);
  assert.deepEqual(saved.data, { ...expense, amount: 45, edit_revision: second });
});

test('faltantes, ediciones simultáneas y cambios revertidos no autorizan otra escritura sin revisión', async () => {
  for (const current of [null, { ...expense, edit_revision: second }]) {
    const { apply, writes } = mockExpenseTable({ current });
    await assert.rejects(apply(), conflict);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].filters.edit_revision, first);
  }
  const { apply, writes } = mockExpenseTable({ result: { error: { code: '42703' } } });
  await assert.rejects(apply(), { code: 'REBU_RECORD_UPDATE_UNAVAILABLE' });
  assert.equal(writes.length, 1);
});

test('una caché antigua requiere coincidencia completa y vincula el guardado a la revisión recién leída', async () => {
  const legacy = { ...expense };
  delete legacy.edit_revision;
  const changed = mockExpenseTable({ current: { ...expense, description: 'Gasto corregido' } });
  await assert.rejects(changed.apply(legacy), conflict);
  assert.equal(changed.writes.length, 0);
  const oldDb = mockExpenseTable({ current: legacy });
  await assert.rejects(oldDb.apply(legacy), { code: 'REBU_RECORD_UPDATE_UNAVAILABLE' });
  assert.equal(oldDb.writes.length, 0);
  const race = mockExpenseTable({ atWrite: () => ({ ...expense, edit_revision: second }) });
  await assert.rejects(race.apply(legacy), conflict);
  assert.equal(race.writes[0].filters.edit_revision, first);
  const match = mockExpenseTable();
  assert.equal((await match.apply(legacy)).data.amount, 45);
  assert.equal(match.reads.length, 1);
});

test('un conflicto después de verificar un pendiente legado conserva el original y bloquea su reenvío', async () => {
  const memory = new Map();
  const queue = createOfflineActionQueue({ storage: { getItem: key => memory.get(key), setItem: (k, v) => memory.set(k, v) } });
  const value = projectOfflineTarget('expenses', expense);
  delete value.edit_revision;
  const { id } = queue.enqueue({
    type: 'handleUpdateExpense', actor: { userId: 3 }, args: [17, { amount: 45 }],
    targets: [{ id: '17', table: 'expenses', value }],
  });
  const db = mockExpenseTable({ atWrite: () => null });
  const confirm = () => confirmOfflineAction({
    queue, id, isOnline: () => true, authorize: async () => {},
    loadTarget: async () => projectOfflineTarget('expenses', expense),
    apply: entry => db.apply(entry.targets[0].value),
  });
  const result = await confirm();
  assert.equal(result.status, 'conflict');
  assert.equal(result.targets[0].value.edit_revision, undefined);
  assert.deepEqual(result.args, [17, { amount: 45 }]);
  assert.equal(db.reads.length, 0);
  assert.equal(db.writes[0].filters.edit_revision, first);
  await assert.rejects(confirm(), /Revisá/);
  assert.equal(db.writes.length, 1);
});

test('un pendiente sin ficha o con otro ID no usa la última versión de la lista abierta', async () => {
  const memory = new Map();
  const queue = createOfflineActionQueue({ storage: { getItem: key => memory.get(key), setItem: (k, v) => memory.set(k, v) } });
  let attempts = 0;
  for (const [type, targets] of [
    ['handleUpdateExpense', []],
    ['handleUpdateMemberWithLog', [{ table: 'clients', id: '1', value: null }]],
    ['handleDeleteMemberWithLog', [{ table: 'clients', id: '1', value: { ...member, id: 2 } }]],
    ['handleUpdateExpense', [{ table: 'clients', id: '1', value: member }]],
  ]) {
    const { id } = queue.enqueue({ type, actor: { userId: 3 }, args: [1], targets });
    const result = await confirmOfflineAction({
      queue, id, isOnline: () => true, authorize: async () => {},
      loadTarget: async target => target.value, apply: async () => { attempts++; },
    });
    assert.equal(result.status, 'conflict');
  }
  assert.equal(attempts, 0);
});

test('socios edita la ficha y los puntos en una sola llamada, y la baja se envía sin otros campos', async () => {
  const calls = [];
  const run = (payload, points) => updateGuardedRecord({
    supabase: { rpc: async (name, args) => {
      calls.push({ name, args });
      return { data: { ...member, ...payload, points: points ?? member.points, edit_revision: second } };
    } },
    table: 'clients', id: member.id, original: member, payload, points,
  });
  const saved = await run({ name: 'Ana' }, 50);
  assert.equal(saved.data.points, 50);
  await run({ is_active: false });
  await assert.rejects(run({ is_active: false, name: 'Otro' }), /baja/);
  await assert.rejects(run({ points: 10 }), /campos/);
  await assert.rejects(run({ edit_revision: second }), /campos/);
  assert.deepEqual(calls, [
    { name: 'update_client_if_current', args: { p_client_id: 1, p_revision: first, p_patch: { name: 'Ana' }, p_points: 50 } },
    { name: 'update_client_if_current', args: { p_client_id: 1, p_revision: first, p_patch: { is_active: false }, p_points: null } },
  ]);
});

test('una baja en conflicto o sin permiso nunca reintenta por ID ni confunde un fallo de red con un rechazo', async () => {
  for (const [code, expected] of [
    ['PT409', 'REBU_RECORD_CONFLICT'], ['42501', '42501'], ['PGRST202', 'REBU_RECORD_UPDATE_UNAVAILABLE'],
    ['ECONNRESET', 'ECONNRESET'],
  ]) {
    let calls = 0;
    await assert.rejects(updateGuardedRecord({
      supabase: { rpc: async () => { calls++; return { error: { code } }; } },
      table: 'clients', id: 1, original: member, payload: { is_active: false },
    }), { code: expected });
    assert.equal(calls, 1);
  }
});
