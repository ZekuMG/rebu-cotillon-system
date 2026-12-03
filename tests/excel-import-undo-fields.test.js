import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from '@babel/parser';
import { buildExcelImportUndoPayload, getExcelImportUndoConflicts, runExcelImportBatch } from '../src/utils/excelImportOperations.js';
import { getProductActiveState, getProductSupplierLinks } from '../src/utils/productLifecycle.js';
import { normalizeStoredProductPurchaseCost } from '../src/utils/finalPurchaseCost.js';

const source = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
const app = ast.program.body.find((node) => node.type === 'ExportDefaultDeclaration').declaration;
const declaration = app.body.body.flatMap((node) => node.declarations || [])
  .find((node) => node.id.name === 'handleUndoExcelProductImport');
const callback = source.slice(declaration.init.start, declaration.init.end);

const runUndo = async ({ before, after, current }) => {
  const writes = [];
  const dependencies = {
    currentUserRef: { current: {} }, hasPermission: () => true, blockIfOfflineReadonly: async () => false,
    showOfflineAwareActionDialog: async () => ({ isConfirmed: true }), Swal: { close() {} },
    inventory: [{ id: 7, product_type: 'quantity', ...current }],
    buildExcelImportUndoPayload, getExcelImportUndoConflicts, runExcelImportBatch, getProductActiveState, getProductSupplierLinks,
    normalizeStoredProductPurchaseCost,
    updateWithSchemaFallback: async (_table, id, payload) => {
      writes.push(payload);
      return { data: { id, ...current, ...payload } };
    },
    CLOUD_SELECTS: { products: '*' }, mapInventoryRecords: (rows) => rows,
    setInventory() {}, addLog: async () => {}, showNotification() {},
    offlineActionReplayRef: { current: false }, getCloudErrorMessage: (error) => error.message,
  };
  const handler = new Function(...Object.keys(dependencies), `return (${callback});`)(...Object.values(dependencies));
  const result = await handler([{ rowId: 'fila-1', productId: 7, before, after }]);
  assert.deepEqual(result.undoneRowIds, ['fila-1']);
  return writes;
};

test('deshacer solo stock conserva los precios y el codigo editados despues', async () => {
  const before = { stock: 5, purchasePrice: 100, price: 200, barcode: 'A', supplierLinks: {}, isActive: true };
  const after = { ...before, stock: 8 };
  const current = { ...after, purchasePrice: 125, price: 300, barcode: 'B', isActive: false };
  assert.deepEqual(await runUndo({ before, after, current }), [{ stock: 5 }]);
});

test('deshacer solo precio no repone unidades vendidas despues de importar', async () => {
  const before = { stock: 8, purchasePrice: 100, price: 200, barcode: 'A', supplierLinks: {}, isActive: true };
  const after = { ...before, price: 300 };
  const current = { ...after, stock: 7 };
  assert.deepEqual(await runUndo({ before, after, current }), [{ price: 200 }]);
});
