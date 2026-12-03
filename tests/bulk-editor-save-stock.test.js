import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from '@babel/parser';
import { isSafeExcelImportNumber } from '../src/utils/excelImportNumbers.js';
import { getStoredProductPurchaseCost } from '../src/utils/finalPurchaseCost.js';
import { getStoredProductSalePrice } from '../src/utils/finalSalePrice.js';

const source = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
const app = ast.program.body.find((node) => node.type === 'ExportDefaultDeclaration').declaration;
const product = { id: 7, title: 'Pino', price: 1000, purchasePrice: 500, stock: 5, product_type: 'quantity' };

const setup = (name, beforeWrite = () => {}) => {
  const writes = [];
  let inventory = [{ ...product }];
  const declaration = app.body.body.flatMap((node) => node.declarations || []).find((node) => node.id.name === name);
  const callback = source.slice(declaration.init.start, declaration.init.end);
  const deps = {
    blockIfOfflineReadonly: async () => false, getStoredProductPurchaseCost, getStoredProductSalePrice, isSafeExcelImportNumber,
    isLocalDemoMode: () => false, supabase: {}, CLOUD_SELECTS: { products: '*' },
    updateReviewedProduct: async ({ payload }) => {
      writes.push(payload);
      beforeWrite(inventory);
      return { ...inventory[0], ...payload };
    },
    setInventory: (update) => { inventory = update(inventory); },
    syncStockLifecycleForDeltas() {}, addLog: async () => {}, showNotification() {}, showOfflineAwareActionDialog() {},
    Swal: { close() {} }, offlineActionReplayRef: { current: false }, console: { error() {} },
    getCloudErrorMessage: (error) => error.message,
  };
  const handler = new Function(...Object.keys(deps), `return (${callback});`)(...Object.values(deps));
  const save = (edits) => name === 'handleBulkSaveSingle' ? handler(product, edits) : handler([{ product, edits }]);
  return { save, writes, inventory: () => inventory };
};

for (const name of ['handleBulkSaveSingle', 'handleBulkSaveMasive']) {
  test(`${name}: un stock vacio o invalido nunca se transforma en cero`, async () => {
    for (const stock of ['', ' ', null, NaN, -1, Infinity]) {
      const state = setup(name);
      assert.equal(await state.save({ price: 1200, purchasePrice: 500, stock }), undefined);
      assert.equal(state.writes.length, 0);
    }
  });
  test(`${name}: un cero escrito explicitamente se guarda como cantidad absoluta`, async () => {
    const state = setup(name);
    assert.equal(await state.save({ price: 1000, purchasePrice: 500, stock: '0' }), true);
    assert.deepEqual(state.writes, [{ stock: 0 }]);
  });
  test(`${name}: un cambio solo de precio conserva stock y costo recibidos durante el guardado`, async () => {
    const state = setup(name, (inventory) => { inventory[0].stock = 4; inventory[0].purchasePrice = 600; });
    assert.equal(await state.save({ price: 1200, purchasePrice: 500, stock: 5 }), true);
    assert.deepEqual(state.writes, [{ price: 1200 }]);
    assert.equal(state.inventory()[0].stock, 4);
    assert.equal(state.inventory()[0].purchasePrice, 600);
  });
}
