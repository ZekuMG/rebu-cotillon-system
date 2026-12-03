import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from '@babel/parser';
import { isSafeExcelImportNumber } from '../src/utils/excelImportNumbers.js';
import { normalizeFinalPurchaseCost } from '../src/utils/finalPurchaseCost.js';
import { normalizeFinalSalePrice } from '../src/utils/finalSalePrice.js';
import { productHasExcelImportApplication, recordExcelImportApplication, upsertExcelImportAlias } from '../src/utils/productLifecycle.js';
import { buildExcelImportRowSignature } from '../src/utils/excelImportIdentity.js';

const source = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
const app = ast.program.body.find((node) => node.type === 'ExportDefaultDeclaration').declaration;
const declaration = app.body.body.flatMap((node) => node.declarations || [])
  .find((node) => node.id.name === 'handleCreateExcelProducts');
const callback = source.slice(declaration.init.start, declaration.init.end);

const draft = {
  rowId: 'fila-21', title: 'PINO/CENTRO DE MESA PAPA NOEL ROJO 14X38cm X 1 UNIDAD NA145 PS',
  barcode: '779908805644', category: 'Navidad', stock: 3, purchasePrice: 3604, price: 7000,
  sourceCode: '779908805644', sourceDescription: 'PINO/CENTRO DE MESA PAPA NOEL ROJO 14X38cm X 1 UNIDAD NA145 PS',
  sourceRowNumber: 21, fileFingerprint: 'archivo-casa-alberto',
};

const setup = (overrides = {}) => {
  const stored = [];
  const notifications = [];
  let inventory = [];
  const dependencies = {
    hasPermission: () => true, currentUserRef: { current: {} },
    blockIfOfflineReadonly: async () => false, inventory,
    normalizeFinalPurchaseCost, normalizeFinalSalePrice, isSafeExcelImportNumber, upsertExcelImportAlias,
    productHasExcelImportApplication, recordExcelImportApplication, buildExcelImportRowSignature,
    isLocalDemoMode: () => true, getLocalDemoStore: () => ({ products: stored }),
    supabase: { from: () => {
      const filters = [];
      return {
        select() { return this; },
        contains(_column, value) {
          filters.push((row) => productHasExcelImportApplication(row, value.excel_import.applications[0].signature));
          return this;
        },
        eq(column, value) { filters.push((row) => row[column] === value); return this; },
        is(column, value) { return this.eq(column, value); },
        limit() { return this; },
        abortSignal() { return Promise.resolve({ data: stored.filter((row) => filters.every((filter) => filter(row))) }); },
      };
    } },
    CLOUD_SELECTS: { products: '*' }, console: { error() {} },
    insertWithSchemaFallback: async (_table, payload) => {
      const data = { ...payload, id: stored.length + 1 };
      stored.push(data);
      overrides.afterInsert?.(data);
      return { data };
    },
    mapInventoryRecords: (rows) => rows,
    offlineActionReplayRef: { current: false }, getCloudErrorMessage: (error) => error.message,
    setInventory: (update) => { inventory = update(inventory); }, addLog: async () => {},
    showNotification: (...args) => notifications.push(args),
    ...overrides,
  };
  const handler = new Function(...Object.keys(dependencies), `return (${callback});`)(...Object.values(dependencies));
  return { handler, stored, notifications, getInventory: () => inventory };
};

test('crear desde Casa Alberto guarda producto, cantidad y firma en la misma escritura', async () => {
  const state = setup();
  const result = await state.handler([draft]);
  assert.equal(result.created.length, 1);
  assert.equal(state.stored.length, 1);
  assert.equal(state.stored[0].stock, 3, 'El alta no debe dejar la compra en stock 0');
  assert.equal(productHasExcelImportApplication(state.stored[0], 'excel-v1:archivo-casa-alberto:21'), true);
  assert.equal(state.getInventory()[0].stock, 3);
});

test('sin una cantidad positiva no crea un producto agotado ni comunica exito', async () => {
  for (const stock of [0, '', null, -1, NaN, Infinity]) {
    const state = setup();
    const result = await state.handler([{ ...draft, stock }]);
    assert.equal(result.created.length, 0);
    assert.equal(result.failed.length, 1);
    assert.equal(state.stored.length, 0);
    assert.equal(state.notifications.some(([type]) => type === 'success'), false);
  }
});

test('una escritura rechazada conserva la fila pendiente y no publica un producto vacio', async () => {
  const state = setup({ insertWithSchemaFallback: async () => { throw new Error('Sin conexión'); } });
  const result = await state.handler([draft]);
  assert.equal(result.created.length, 0);
  assert.equal(result.failed.length, 1);
  assert.equal(state.getInventory().length, 0);
});

test('recupera una respuesta perdida en la nube y el reintento no vuelve a crear ni sumar stock', async () => {
  const state = setup({ isLocalDemoMode: () => false, afterInsert: () => { throw new Error('Respuesta perdida'); } });
  const first = await state.handler([draft]);
  assert.equal(first.created.length, 1);
  assert.equal(first.created[0].product.stock, 3);
  const retry = await state.handler([draft]);
  assert.equal(retry.created.length, 1);
  assert.equal(retry.created[0].recovered, true);
  assert.equal(state.stored.length, 1);
  assert.equal(state.getInventory().length, 1);
  assert.equal(state.stored[0].stock, 3);
});

test('sin codigo de barras recupera la misma fila por firma sin duplicar el alta', async () => {
  const state = setup({ isLocalDemoMode: () => false });
  const withoutBarcode = { ...draft, barcode: null };
  await state.handler([withoutBarcode]);
  const retry = await state.handler([withoutBarcode]);
  assert.equal(retry.created.length, 1);
  assert.equal(state.stored.length, 1);
  assert.equal(state.stored[0].stock, 3);
});

test('un lote parcial conserva las cantidades de las filas exitosas y permite reintentar solo el resto', async () => {
  const state = setup();
  const invalid = { ...draft, rowId: 'fila-13', sourceRowNumber: 13, barcode: '000000054761', stock: 0 };
  const result = await state.handler([draft, invalid]);
  assert.equal(result.created.length, 1);
  assert.equal(result.failed.length, 1);
  await state.handler([{ ...invalid, stock: 1 }]);
  assert.deepEqual(state.stored.map((row) => row.stock), [3, 1]);
});

test('el fallo de la bitacora no convierte una compra guardada en una carga pendiente', async () => {
  const state = setup({ addLog: async () => { throw new Error('Bitacora sin conexión'); } });
  const result = await state.handler([draft]);
  assert.equal(result.created.length, 1);
  assert.equal(result.failed.length, 0);
  assert.equal(state.getInventory()[0].stock, 3);
  assert.equal(state.notifications.at(-1)[0], 'warning');
});

const insertDeclaration = ast.program.body.flatMap((node) => node.declarations || [])
  .find((node) => node.id.name === 'insertWithSchemaFallback');
const insertCallback = source.slice(insertDeclaration.init.start, insertDeclaration.init.end);

for (const scenario of ['missing-column', 'invalid-input', 'disabled-column']) {
  test(`el alta no descarta el stock o su firma para eludir un error de esquema: ${scenario}`, async () => {
    for (const required of ['stock', 'supplier_links']) {
      let writes = 0;
      const error = new Error('El esquema no admite el campo requerido');
      const deps = {
        isLocalDemoMode: () => false,
        omitDisabledSchemaColumnsFromPayload: (_table, payload) => {
          if (scenario !== 'disabled-column') return payload;
          const { [required]: omitted, ...rest } = payload;
          void omitted;
          return rest;
        },
        removeDisabledSchemaColumnsFromSelect: (_table, columns) => columns,
        supabase: { from: () => ({ insert: () => {
          writes++;
          return { select: () => ({ single: async () => ({ error }) }) };
        } }) },
        getPayloadKeyForInvalidInput: () => scenario === 'invalid-input' ? required : null,
        extractSchemaMissingColumn: () => required,
        getPayloadKeyForMissingColumn: () => required,
      };
      const insert = new Function(...Object.keys(deps), `return (${insertCallback});`)(...Object.values(deps));
      await assert.rejects(insert('products', { stock: 3, supplier_links: {} }, '*', { requiredColumns: ['stock', 'supplier_links'] }));
      assert.equal(writes, scenario === 'disabled-column' ? 0 : 1, 'No debe reintentar quitando el dato requerido');
    }
  });
}
