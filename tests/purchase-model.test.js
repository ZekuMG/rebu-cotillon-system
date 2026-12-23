import test from 'node:test';
import assert from 'node:assert/strict';
import { decimal, emptyProgress, projectBoard, totals, canPlan, isBuyer } from '../purchases/src/model.js';
const item = () => ({ id: 'ca:1', quantity: 2, price: 123450, plan_version: 1, progress: emptyProgress() });
const board = () => ({ trip_id: 'trip', status: 'active', buyer_id: 'ramiro', items: { 'ca:1': item() }, proposals: {} });
test('purchase amounts use centavos and supplier packages without confusing thousands', () => {
  assert.equal(decimal('1234,50', { money: true }), 123450);
  assert.equal(decimal('1,5'), 1.5);
  for (const input of ['', '-1', '1.234,50', '1e3', 'Infinity', '3a']) assert.throws(() => decimal(input));
  assert.throws(() => decimal('1,234', { money: true }));
  assert.throws(() => decimal('0', { zero: false }));
  const b = board(); b.items['ca:1'].progress = { ...emptyProgress(), quantity: 1, price: 120000, status: 'partial' };
  assert.equal(totals(b).estimated, 246900);
  assert.equal(totals(b).purchased, 120000);
});
test('an uncertain HTTP response does not replay optimistic progress over a newer server record', () => {
  const b = board(); b.items['ca:1'].progress = { ...emptyProgress(), version: 2, quantity: 2 };
  const op = { action: 'progress', payload: { trip_id: 'trip', item_id: 'ca:1', expected_progress_version: 0, progress: { quantity: 1 } } };
  assert.equal(projectBoard(b, [op]).items['ca:1'].progress.quantity, 2);
  assert.equal(b.items['ca:1'].progress.quantity, 2);
});
test('offline operations retain their order and stop projecting at a conflict', () => {
  const first = { action: 'progress', payload: { trip_id: 'trip', item_id: 'ca:1', expected_progress_version: 0, progress: { quantity: 1 } } };
  const second = { action: 'progress', payload: { trip_id: 'trip', item_id: 'ca:1', expected_progress_version: 1, progress: { quantity: 2 } } };
  assert.equal(projectBoard(board(), [first, second]).items['ca:1'].progress.quantity, 2);
  assert.equal(projectBoard(board(), [first, { ...second, conflict: 'changed' }]).items['ca:1'].progress.quantity, 1);
  assert.equal(projectBoard(board(), [{ ...first, payload: { ...first.payload, trip_id: 'other' } }]).items['ca:1'].progress.quantity, 0);
});
test('accepting a removal retains what was already bought, including the paid price', () => {
  const b = board(); b.items['ca:1'].progress = { ...emptyProgress(), version: 1, quantity: 1, price: 120000, status: 'partial' };
  b.proposals.p = { item_id: 'ca:1', item: null };
  const result = projectBoard(b, [{ action: 'decide', payload: { trip_id: 'trip', proposal_id: 'p', accept: true, expected_plan_version: 1 } }]);
  assert.equal(result.items['ca:1'].quantity, 0);
  assert.equal(result.items['ca:1'].progress.quantity, 1);
  assert.equal(result.items['ca:1'].progress.price, 120000);
  assert.equal(result.proposals.p, undefined);
});
test('the buyer can add and buy a manual replacement offline without waiting for their own proposal', () => {
  const b = board();
  const manual = { ...item(), id: 'manual:new', replaces_id: 'ca:1' };
  const ops = [{ action: 'plan', payload: { trip_id: 'trip', item_id: manual.id, item: manual, accept_own: true, expected_plan_version: 0 } },
    { action: 'progress', payload: { trip_id: 'trip', item_id: manual.id, expected_progress_version: 0, progress: { quantity: 1, price: 100 } } }];
  assert.equal(projectBoard(b, ops).items[manual.id].progress.quantity, 1);
  assert.equal(projectBoard(b, ops).items[manual.id].replaces_id, 'ca:1');
  assert.equal(canPlan({ id: 'sol', can_plan: true }, b), true);
  assert.equal(isBuyer({ id: 'sol', can_buy: true }, b), false);
});
test('a rejected close keeps its saved data and does not block resolving a later proposal', () => {
  const b = board();
  b.proposals.p = { item_id: 'ca:1', item: { ...item(), quantity: 4 } };
  const close = { action: 'finish', conflict: 'Pending proposals', payload: { paid_total: 123000 } };
  const decision = { action: 'decide', payload: { trip_id: 'trip', proposal_id: 'p', accept: true, expected_plan_version: 1 } };
  const result = projectBoard(b, [close, decision]);
  assert.equal(result.items['ca:1'].quantity, 4);
  assert.equal(close.payload.paid_total, 123000);
  assert.equal(Object.keys(result.proposals).length, 0);
});
