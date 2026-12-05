import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { updateExcelImportProduct, updateReviewedProduct } from '../src/utils/excelImportCloudUpdate.js';
import { productHasExcelImportApplication, recordExcelImportApplication } from '../src/utils/productLifecycle.js';

const application = { signature: 'excel-v1:compra:21', fileFingerprint: 'compra', rowNumber: 21 };
const initial = { id: 7, title: 'Pino', stock: 5, price: 200, purchasePrice: 100, barcode: 'P-7', supplier_links: null, is_active: true };
const payload = { stock: 8, supplier_links: recordExcelImportApplication({}, application) };
const clone = (value) => JSON.parse(JSON.stringify(value));

const fixture = ({ beforeWrite, failWrite, loseResponse = false, failReads = false } = {}) => {
  let row = clone(initial);
  const writes = [];
  let commits = 0;
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const client = createClient('https://rebu-fixture.invalid', 'fixture-anon-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, options) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      assert.equal(url.hostname, 'rebu-fixture.invalid', 'La prueba no debe consultar la base real');
      if (options.method === 'GET') {
        if (failReads && commits > 0) throw new TypeError('Sin conexión');
        return json(row);
      }
      assert.equal(options.method, 'PATCH');
      const changes = JSON.parse(options.body);
      writes.push({ changes, filters: Object.fromEntries(url.searchParams) });
      beforeWrite?.(row);
      if (failWrite) return json({ code: '42703', message: 'Campo requerido ausente' }, 400);
      for (const [key, filter] of url.searchParams) {
        if (key === 'select') continue;
        const expected = filter.slice(filter.indexOf('.') + 1);
        const actual = row[key];
        const matches = filter.startsWith('is.') ? actual === null
          : typeof actual === 'object' ? JSON.stringify(actual) === expected : String(actual) === expected;
        if (!matches) return json({ code: 'PGRST116', message: '0 rows' }, 406);
      }
      row = { ...row, ...changes };
      commits++;
      if (loseResponse) throw new TypeError('Respuesta perdida');
      return json(row);
    } },
  });
  return { client, writes, get row() { return row; }, get commits() { return commits; } };
};

const apply = (state, product = initial, changes = payload) => updateExcelImportProduct({
  client: state.client, product, payload: changes, applications: [application],
});

test('la reposicion y su confirmacion viajan juntas en una sola escritura condicional', async () => {
  const state = fixture();
  const result = await apply(state);
  assert.equal(result.stock, 8);
  assert.equal(productHasExcelImportApplication(result, application.signature), true);
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].filters.stock, 'eq.5');
  assert.equal(state.writes[0].filters.supplier_links, 'is.null');
  assert.deepEqual(Object.keys(state.writes[0].changes).sort(), ['stock', 'supplier_links']);
});

test('una venta durante el guardado evita sobrescribir stock y no marca la fila como aplicada', async () => {
  const state = fixture({ beforeWrite: (row) => { row.stock = 4; } });
  await assert.rejects(apply(state), { code: 'REBU_IMPORT_CONFLICT' });
  assert.equal(state.row.stock, 4);
  assert.equal(state.row.supplier_links, null);
  assert.equal(state.commits, 0);
});

test('un rechazo del servidor no deja la firma guardada sin sus cantidades', async () => {
  const state = fixture({ failWrite: true });
  await assert.rejects(apply(state), { code: '42703' });
  assert.deepEqual(state.row, initial);
  assert.equal(state.commits, 0);
});

test('recupera una respuesta perdida sin sumar de nuevo, incluso con un inventario viejo', async () => {
  const state = fixture({ loseResponse: true });
  assert.equal((await apply(state)).stock, 8);
  assert.equal((await apply(state)).stock, 8);
  assert.equal(state.commits, 1);
  assert.equal(state.row.stock, 8);
  await apply(state, clone(state.row));
  assert.equal(state.commits, 1, 'La misma fila ya confirmada no se vuelve a escribir');
});

test('un resultado incierto exige actualizar la nube y no ejecuta una compensacion ciega', async () => {
  const state = fixture({ loseResponse: true, failReads: true });
  await assert.rejects(apply(state), { code: 'REBU_IMPORT_UNCONFIRMED' });
  assert.equal(state.row.stock, 8);
  assert.equal(state.commits, 1);
  assert.equal(state.writes.length, 1);
});

test('aprobar solo un precio conserva una venta concurrente sin restaurar su stock', async () => {
  const state = fixture({ beforeWrite: (row) => { row.stock = 4; } });
  const result = await apply(state, initial, { price: 250, supplier_links: payload.supplier_links });
  assert.equal(result.stock, 4);
  assert.equal(result.price, 250);
  assert.equal('stock' in state.writes[0].changes, false);
});

test('rechaza sumar stock sin una identidad durable antes de escribir', async () => {
  const state = fixture();
  await assert.rejects(updateExcelImportProduct({ client: state.client, product: initial, payload, applications: [] }));
  assert.equal(state.writes.length, 0);
});

test('los costos historicos con decimales usan su valor real como condicion sin crear un falso conflicto', async () => {
  const state = fixture();
  state.row.purchasePrice = 100.5;
  const reviewed = { ...initial, purchasePrice: 101 };
  const result = await apply(state, reviewed, { ...payload, purchasePrice: 120 });
  assert.equal(result.purchasePrice, 120);
  assert.equal(state.writes[0].filters.purchasePrice, 'eq.100.5');
});

test('una edicion manual de stock recupera su resultado absoluto sin descontar o sumar dos veces', async () => {
  const state = fixture({ loseResponse: true });
  const options = { client: state.client, product: initial, payload: { stock: 3, price: 250 } };
  assert.equal((await updateReviewedProduct(options)).stock, 3);
  assert.equal((await updateReviewedProduct(options)).stock, 3);
  assert.equal(state.commits, 1);
});

test('una edicion manual no pisa otro costo al cambiar solo la venta', async () => {
  const state = fixture({ beforeWrite: (row) => { row.purchasePrice = 150; } });
  const result = await updateReviewedProduct({ client: state.client, product: initial, payload: { price: 250 } });
  assert.equal(result.purchasePrice, 150);
  assert.equal(result.price, 250);
  assert.equal('purchasePrice' in state.writes[0].changes, false);
});

test('una correccion tiene identidad propia y una respuesta perdida no repite sus unidades', async () => {
  const state = fixture({ loseResponse: true });
  state.row.supplier_links = recordExcelImportApplication({}, { ...application, stockQuantity: 1 });
  const reviewed = clone(state.row);
  const correction = { ...application, signature: `${application.signature}:edit:correccion`, stockQuantity: 12 };
  const links = recordExcelImportApplication(recordExcelImportApplication(reviewed.supplier_links,
    { ...application, stockQuantity: 12 }), correction);
  const options = { client: state.client, product: reviewed,
    payload: { stock: 16, price: 1430, supplier_links: links }, applications: [application, correction] };
  assert.equal((await updateExcelImportProduct(options)).stock, 16);
  assert.equal((await updateExcelImportProduct(options)).stock, 16);
  assert.equal(state.commits, 1);
  assert.equal(state.row.price, 1430);
});
