import test from 'node:test';
import assert from 'node:assert/strict';
import { hydrateBudgetSnapshot } from '../src/utils/budgetHelpers.js';
import { isOrderStockPending, isOrderStockReserved } from '../src/utils/orderStockPolicy.js';
import { buildProductDepositSnapshot, getProductDepositAvailability, getProductDepositStage, getProductDepositStockErrors, getProductDepositValidationError, isProductDeposit } from '../src/utils/productDeposits.js';

const items = [{ id: 'deposit-1', productId: 1, title: 'Producto', qty: 2, newPrice: 1000, product_type: 'quantity', purchasePrice: 500 }];
const validate = (overrides) => getProductDepositValidationError({ memberId: 1, items, depositAmount: 500, ...overrides });

test('a saved deposit keeps its product identity, price and cost through JSON persistence', () => {
  const saved = JSON.parse(JSON.stringify(buildProductDepositSnapshot(items)));
  assert.equal(isProductDeposit({ items_snapshot: saved }), true);
  const hydrated = hydrateBudgetSnapshot(saved);
  assert.equal(hydrated[0].productId, 1);
  assert.equal(hydrated[0].newPrice, 1000);
  assert.equal(hydrated[0].purchasePrice, 500);
  assert.equal(isProductDeposit(buildProductDepositSnapshot(hydrated)), true);
  assert.equal(isProductDeposit({ itemsSnapshot: [{ title: 'PRODUCTOS SEÑADOS' }] }), false);
});

test('a product deposit remains reserved when fully paid and stops reserving after cancellation', () => {
  const order = { itemsSnapshot: buildProductDepositSnapshot(items), paidTotal: 500, remainingAmount: 1500, status: 'Señado' };
  assert.equal(isOrderStockReserved(order), true);
  assert.equal(isOrderStockPending(order), false);
  assert.equal(isOrderStockReserved({ ...order, paidTotal: 2000, remainingAmount: 0, status: 'Pagado' }), true);
  assert.equal(isOrderStockReserved({ ...order, status: 'Cancelado' }), false);
  assert.equal(isOrderStockReserved({ ...order, isActive: false }), false);
});

test('a deposit requires a member, real products, positive quantities and an advance within the total', () => {
  assert.equal(validate({}), '');
  assert.match(validate({ memberId: null }), /socio/i);
  assert.match(validate({ items: [] }), /producto/i);
  assert.match(validate({ depositAmount: 0 }), /mayor a cero/i);
  assert.match(validate({ depositAmount: -1 }), /mayor a cero/i);
  assert.match(validate({ depositAmount: Infinity }), /mayor a cero/i);
  assert.match(validate({ depositAmount: 2001 }), /superar el total/i);
  assert.equal(validate({ depositAmount: 2000 }), '');
  assert.match(validate({ items: [{ ...items[0], qty: 1.5 }] }), /enteras/i);
  assert.match(validate({ items: [{ ...items[0], productId: null }] }), /inventario/i);
});

test('weighted products calculate the deposit limit per kilogram and editing preserves paid money', () => {
  const weighted = [{ ...items[0], product_type: 'weight', qty: 250, newPrice: 10000 }];
  assert.equal(validate({ items: weighted, depositAmount: 2500 }), '');
  assert.match(validate({ items: weighted, depositAmount: 2501 }), /superar/i);
  assert.match(validate({ isEditing: true, paidTotal: 2001 }), /ya abonado/i);
});

test('the next action follows payment and collection state, including cancelled records with zero balance', () => {
  assert.equal(getProductDepositStage({ totalAmount: 2000, paidTotal: 500 }).id, 'pending');
  assert.equal(getProductDepositStage({ remainingAmount: 0, status: 'Pagado' }).id, 'ready');
  assert.equal(getProductDepositStage({ remainingAmount: 0, status: 'Cancelado' }).id, 'cancelled');
  assert.equal(getProductDepositStage({ status: 'Retirado' }).id, 'collected');
  assert.equal(isProductDeposit({ itemsSnapshot: {} }), false);
});

test('editing includes the stock already reserved for this member without counting other reservations', () => {
  const inventory = [{ id: 1, stock: 0 }];
  const original = { status: 'Señado', itemsSnapshot: buildProductDepositSnapshot(items), paidTotal: 500, remainingAmount: 1500 };
  assert.equal(getProductDepositAvailability(1, inventory), 0);
  assert.equal(getProductDepositAvailability(1, inventory, original), 2);
  assert.deepEqual(getProductDepositStockErrors(items, inventory, original), {});
  assert.match(getProductDepositStockErrors([{ ...items[0], qty: 3 }], inventory, original)['deposit-1'], /hasta 2/);
  assert.equal(getProductDepositAvailability(1, inventory, { ...original, status: 'Cancelado' }), 0);
});

test('stock validation detects missing products and aggregates duplicated lines', () => {
  assert.match(getProductDepositStockErrors(items, [])['deposit-1'], /ya no está disponible/);
  const duplicate = [{ ...items[0], qty: 2 }, { ...items[0], id: 'other-line', qty: 2 }];
  const errors = getProductDepositStockErrors(duplicate, [{ id: 1, stock: 3 }]);
  assert.equal(Object.keys(errors).length, 2);
  assert.match(errors['other-line'], /hasta 3/);
});
