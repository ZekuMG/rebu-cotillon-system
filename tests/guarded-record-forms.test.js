import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from '@babel/parser';
import { normalizeMemberBirthDate, getMemberBirthDateError } from '../src/utils/memberBirthDate.js';
import { getCouponUsageOverrides, getInstagramFormValues, normalizeInstagramHandle, getSocialConnections, getInstagramConnection } from '../src/utils/socialConnections.js';
import { normalizeExpenseDateValue, getExpenseHistoryDate, isFutureExpenseDate, formatLocalDateInputValue } from '../src/utils/expenseDates.js';
import { getExpensePaymentBreakdown, getExpensePaymentMethod, getExpensePaymentError } from '../src/utils/expensePayments.js';

// Exercise the actual form callbacks without mounting the app or connecting
// to Supabase. The selected record and live list deliberately disagree.
const source = readFileSync(new URL('../src/views/ClientsView.jsx', import.meta.url), 'utf8');
const body = parse(source, { sourceType: 'module', plugins: ['jsx'] }).program.body;
const view = body.find(node => node.type === 'ExportDefaultDeclaration').declaration;
const declarations = [...body, ...view.body.body].flatMap(node => node.declarations || []);
const callbacks = [
  'sanitizeOptionalMemberField', 'sanitizeMemberFormData', 'createEmptyMemberFormData', 'buildMemberFormData',
  'saveMemberChanges', 'handleDrawerEditSubmit', 'handleToggleCouponAvailability', 'confirmDelete',
].map(name => {
  const node = declarations.find(d => d.id.name === name);
  return 'const ' + source.slice(node.start, node.end) + ';';
}).join('\n');

const selectedMember = {
  id: 5, name: 'Mara', edit_revision: 'original', extraInfo: 'Entregar por la tarde',
  phone: null, points: 25, socialConnections: { instagram: { handle: 'mara', isConnected: true } },
};
const event = { preventDefault() {} };

function form({ changes, result } = {}) {
  const calls = [];
  const state = { selected: selectedMember, editing: true, deleting: true };
  const deps = {
    selectedMember, memberToDelete: selectedMember, members: [{ ...selectedMember, edit_revision: 'nueva' }],
    normalizeMemberBirthDate, normalizeInstagramHandle, getInstagramFormValues, getCouponUsageOverrides,
    duplicateDrawerMember: null, changes,
    runAction: async (_name, action) => action(),
    updateMember: async (...args) => { calls.push(args); return result; },
    deleteMember: async (...args) => { calls.push(args); return result; },
    setSelectedMember: value => { state.selected = value; },
    setIsDrawerEditMode: value => { state.editing = value; },
    setIsDeleteModalOpen: value => { state.deleting = value; },
    setMemberToDelete: () => {},
  };
  const execute = new Function(...Object.keys(deps), callbacks + `
    const drawerFormData = { ...buildMemberFormData(selectedMember), ...changes };
    return { handleDrawerEditSubmit, handleToggleCouponAvailability, confirmDelete };
  `);
  return { state, calls, ...execute(...Object.values(deps)) };
}

test('si se rechaza la edición o la baja, conserva la ficha original y el formulario abierto', async () => {
  const f = form({ changes: { name: '  Mara Díaz  ' }, result: null });
  await f.handleDrawerEditSubmit(event);
  await f.confirmDelete();
  assert.deepEqual(f.calls, [[5, { name: 'Mara Díaz' }, selectedMember], [5, selectedMember]]);
  assert.deepEqual(f.state, { selected: selectedMember, editing: true, deleting: true });
});

test('el formulario guarda sólo los cambios y conserva la nueva versión devuelta por el servidor', async () => {
  const result = { ...selectedMember, points: 0, extraInfo: '', edit_revision: 'guardada' };
  const f = form({ changes: { points: '0', extraInfo: '' }, result });
  await f.handleDrawerEditSubmit(event);
  assert.deepEqual(f.calls, [[5, { points: 0, extraInfo: '' }, selectedMember]]);
  assert.equal(f.state.selected, result);
  assert.equal(f.state.editing, false);
  const unchanged = form({ changes: { points: '25', phone: '' } });
  await unchanged.handleDrawerEditSubmit(event);
  assert.deepEqual(unchanged.calls, []);
});

test('habilitar un cupón no reemplaza las notas del socio ni simula un cambio aún pendiente', async () => {
  const f = form();
  await f.handleToggleCouponAvailability(' test ', true);
  assert.deepEqual(f.calls, [[5, { couponUsageReenabledCodes: ['TEST'] }, selectedMember]]);
  assert.equal(f.state.selected, selectedMember);
});

const appSource = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const app = parse(appSource, { sourceType: 'module', plugins: ['jsx'] }).program.body
  .find(node => node.type === 'ExportDefaultDeclaration').declaration;

function replay(name, original, deps) {
  const { init } = app.body.body.flatMap(node => node.declarations || []).find(d => d.id.name === name);
  const context = {
    offlineActionReplayRef: { current: { original } }, isLocalDemoMode: () => false,
    hasPermission: () => true, currentUser: {}, blockIfOfflineReadonly: async () => false,
    showNotification() {}, supabase: {}, ...deps,
  };
  return new Function(...Object.keys(context), 'return (' + appSource.slice(init.start, init.end) + ');')(...Object.values(context));
}

test('al confirmar un gasto usa el original del pendiente y refleja la nueva fecha y revisión', async () => {
  const original = { id: 2, expenseDate: '2024-03-01', edit_revision: 'pendiente', description: 'Flete' };
  const saved = {};
  const submit = replay('handleUpdateExpense', original, {
    expenseToEdit: { ...original, edit_revision: 'formulario' }, dataStateRef: { current: {} },
    normalizeExpenseDateValue, isFutureExpenseDate, getExpensePaymentBreakdown, getExpensePaymentError, getExpensePaymentMethod,
    mapExpenseRecords: rows => rows.map(row => ({ ...row, expenseDate: formatLocalDateInputValue(getExpenseHistoryDate(row)) })),
    updateGuardedRecord: async options => {
      assert.equal(options.original, original);
      return { data: { id: 2, ...options.payload, edit_revision: 'nueva' } };
    },
    setExpenses: update => { [saved.expense] = update([original]); },
    addLog: async (_action, log) => { saved.log = log; }, markCloudSourceMutation() {},
  });
  await submit(2, { amount: 80, expenseDate: '2024-03-02' });
  assert.equal(saved.expense.expenseDate, '2024-03-02');
  assert.equal(saved.expense.edit_revision, 'nueva');
  assert.equal(saved.log.previous.expenseDate, '2024-03-01');
  assert.equal(saved.log.next.expenseDate, '2024-03-02');
});

test('la confirmación de un cambio de nombre no ajusta ni registra puntos en cero', async () => {
  let log;
  const submit = replay('handleUpdateMemberWithLog', selectedMember, {
    members: [{ ...selectedMember, edit_revision: 'otra' }], getMemberBirthDateError,
    getSocialConnections, getInstagramConnection, mapMemberRecords: rows => rows,
    updateGuardedRecord: async options => {
      assert.equal(options.original, selectedMember);
      assert.deepEqual(options.payload, { name: 'Mara Díaz' });
      assert.equal(options.points, undefined);
      return { data: { ...selectedMember, ...options.payload, edit_revision: 'nueva' } };
    },
    setMembers() {}, addLog: (_action, details) => { log = details; },
  });
  const member = await submit(selectedMember.id, { name: 'Mara Díaz' });
  assert.equal(member.edit_revision, 'nueva');
  assert.equal(member.extraInfo, selectedMember.extraInfo);
  assert.equal(log.newPoints, 25);
  assert.equal(log.pointsDelta, 0);
});
