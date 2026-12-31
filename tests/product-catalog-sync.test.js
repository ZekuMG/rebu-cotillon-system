import test from 'node:test';
import assert from 'node:assert/strict';
import { loadProductCatalog, reconcileProductCatalog } from '../src/utils/productCatalogSync.js';

const product = (id, extra) => ({
  id, updated_at: '2026-12-28T12:00:00.000001Z', barcode: String(id).padStart(7, '0'),
  title: 'Globo ' + id, price: 100, stock: 2, is_active: true, ...extra,
});
const indexFor = (rows) => rows.map(({ id, updated_at, barcode }) => ({ id, updated_at, barcode }));
const fixture = (inventory, remote = inventory) => ({
  inventory,
  fetchFull: () => assert.fail('No hacía falta descargar todo el catálogo'),
  fetchChanged: () => assert.fail('No había cambios para descargar'),
  fetchIndex: async () => ({ data: indexFor(remote) }),
});

test('un catálogo idéntico conserva todos los registros sin descargar sus detalles', async () => {
  const inventory = [product(1), product(2)];
  const result = await loadProductCatalog(fixture(inventory));
  assert.deepEqual(result.data, []);
  assert.equal(result.syncMode, 'incremental');
  assert.deepEqual(reconcileProductCatalog(inventory, result.data, result.activeIds), inventory);
});

test('repara huecos, altas, bajas físicas y cambios de código, incluso con timestamps casi iguales', async () => {
  const inventory = [product(1), product(2), product(3), product(4)];
  const remote = [
    product(1), product(2, { price: 125, updated_at: '2026-12-28T12:00:00.000002Z' }),
    product(3, { barcode: '0000431' }), product(5),
  ];
  const result = await loadProductCatalog({
    ...fixture(inventory, remote),
    fetchChanged: async (ids) => {
      assert.deepEqual(ids, [2, 3, 5]);
      return { data: remote.slice(1).reverse() };
    },
  });
  assert.deepEqual(reconcileProductCatalog(inventory, result.data, result.activeIds), remote);
  assert.equal(inventory[1].price, 100);
  assert.equal(inventory[3].id, 4);
});

test('no publica detalles parciales si una tanda falla o se interrumpe la conexión', async () => {
  const inventory = [product(1)];
  const remote = Array.from({ length: 170 }, (_, i) => product(i + 1));
  const error = new Error('sin conexión');
  let calls = 0;
  const result = await loadProductCatalog({
    ...fixture(inventory, remote),
    fetchChanged: async (ids) => ++calls === 1 ? { data: ids.map((id) => product(id)) } : { data: null, error },
  });
  assert.equal(calls, 2);
  assert.equal(result.error, error);
  assert.equal(result.data, null);
  const controller = new AbortController();
  await assert.rejects(loadProductCatalog({
    ...fixture(inventory, remote),
    signal: controller.signal,
    fetchChanged: async (ids) => {
      controller.abort();
      return { data: ids.map((id) => product(id)) };
    },
  }), { name: 'AbortError' });
  assert.deepEqual(inventory, [product(1)]);
});

test('índice inválido, caché no apta, cambios a mitad de lectura y lotes truncados fuerzan la carga completa', async () => {
  const remote = [product(1), product(2)];
  for (const options of [
    { inventory: null }, { inventory: [] }, { inventory: [product(1), product(1)] },
    { fetchIndex: async () => ({ data: [] }) },
    { fetchIndex: async () => ({ data: [product(1)], count: 2 }) },
    { fetchIndex: async () => ({ error: { message: 'column products.is_active does not exist' } }) },
    { fetchIndex: async () => ({ data: [{ id: 1, barcode: null }] }) },
    { fetchIndex: async () => ({ data: [product(1), product(1)] }) },
    { fetchChanged: async () => ({ data: [] }) },
    { fetchChanged: async () => ({ data: [product(1)] }) },
    { fetchChanged: async () => ({ data: [product(2, { is_active: false })] }) },
    { fetchChanged: async () => ({ data: [product(2, { barcode: 'otro' })] }) },
  ]) {
    const result = await loadProductCatalog({
      ...fixture([product(1)], remote), ...options, fetchFull: async () => ({ data: remote }),
    });
    assert.equal(result.syncMode, 'full');
    assert.deepEqual(result.data, remote);
  }
});

test('la descarga completa con páginas superpuestas no puede declararse válida', async () => {
  const result = await loadProductCatalog({ fetchFull: async () => ({ data: [product(1), product(1)] }) });
  assert.match(result.error.message, /repetidos/);
  assert.equal(result.data, null);
  const missing = await loadProductCatalog({ fetchFull: async () => ({ data: [product(1)], count: 2 }) });
  assert.equal(missing.data, null);
  assert.match(missing.error.message, /incompleta/);
});
