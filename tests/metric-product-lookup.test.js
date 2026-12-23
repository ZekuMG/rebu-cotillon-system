import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { getSearchTerms } from '../src/utils/searchText.js';

const { outputFiles } = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      export * from './src/utils/metricProductLookup.js';
      export { buildInventoryLookups } from './src/utils/salesMetricsCore.js';
    `,
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const {
  buildInventoryLookups, createMetricCatalog, createMetricProductLookup, prepareMetricProductLookup,
} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

const catalogFor = products => createMetricCatalog(products, buildInventoryLookups(products));
const search = (lookup, text, filters = {}) =>
  lookup.search(getSearchTerms(text), { productType: 'all', ...filters });

test('las ventas por ID evitan crear el índice por título y las antiguas pueden usarlo enseguida', () => {
  let reads = 0;
  const products = [
    { id: 7, title: 'Vela', stock: 9 },
    { id: 8, get title() { reads++; return 'Globo de látex'; }, barcode: '74008', stock: 12 },
  ];
  const lookups = buildInventoryLookups(products);
  assert.equal(reads, 0);
  const catalog = createMetricCatalog(products, lookups);
  assert.equal(catalog.soldRow({ key: '7', name: 'Vela' }).stock, 9);
  assert.equal(reads, 1); // Solo la comprobación de que el catálogo tiene nombres e IDs.
  const historical = { key: 'anterior', name: 'Globo de latex', revenue: 10 };
  const lookup = createMetricProductLookup(catalog, [historical]);
  const [row] = search(lookup, '74008');
  assert.equal(row.hasSales, true);
  assert.equal(row.stock, 12);
  assert.equal(lookups.byTitle.get('globo de latex'), products[1]);
  assert.equal(lookups.byTitle, lookups.byTitle);
});

test('buscar por códigos, nombres históricos y categorías mantiene tildes y términos en cualquier orden', () => {
  const catalog = catalogFor([
    { id: 1, title: 'Vela azul', name: 'Bujía', product_title: 'Aniversario',
      barCode: '00442', code: 0, sku: 'V-A', internalCode: 'r77', internal_code: 's01',
      category: 'Fiesta', categories: ['Fiesta', 'Decoración'] },
    { id: 2, title: 'Bolsa verde', category: 'Papel', barcode: 7790001 },
  ]);
  const lookup = createMetricProductLookup(catalog, [{ key: '1', name: 'Cumpleaños', revenue: 12 }]);
  const query = 'decoracion bujia 00442 V-A R77 s01 0 azul aniversario cumpleanos';
  assert.equal(search(lookup, query)[0].hasSales, true);
  assert.equal(search(lookup, '7790001 papel BOLSA')[0].stock, null);
  while (lookup.prepareBatch()) { /* preparar el resto del catálogo */ }
  assert.equal(search(lookup, query)[0].name, 'Cumpleaños');
  assert.equal(search(lookup, '7790001 papel BOLSA')[0].name, 'Bolsa verde');
});

test('un código inmediato conserva alias, tildes y búsquedas posteriores con el índice frío o listo', () => {
  const lookup = createMetricProductLookup(catalogFor([
    { id: 1, title: 'Látex', barcode: 7790012345678 },
    { id: 2, title: 'Vela', internal_code: 'SKU-001234' },
    { id: 3, title: 'Cinta 001234', category: 'Decoración' },
    { id: 4, title: 'Moño', categories: ['00\u03011234'] },
  ]), [{ key: '2', name: 'Vela antigua', revenue: 200 }]);
  for (const ready of [false, true]) {
    if (ready) while (lookup.prepareBatch()) { /* completar el índice */ }
    assert.deepEqual(search(lookup, '001234').map(row => row.name), ['Vela antigua', 'Cinta 001234', 'Látex', 'Moño']);
    assert.equal(search(lookup, '7790012345678 latex')[0].name, 'Látex');
    assert.equal(search(lookup, '001234', { category: 'Decoración' }).at(-1).name, 'Cinta 001234');
  }
});

test('la primera consulta incluye los empates del puesto 60 y evita recorrer el resto del catálogo', () => {
  const sales = Array.from({ length: 59 }, (_, i) => ({
    key: String(i), name: 'Globo ' + i, revenue: 100 - i,
  }));
  sales.push(
    { key: 'z', name: 'Globo verde', revenue: 10 },
    { key: 'a', name: 'Globo azul', revenue: 10 },
    { key: 'b', name: 'Globo amarillo', revenue: 9 },
  );
  const catalog = catalogFor([{ id: 99, title: 'Globo de látex' }]);
  let reads = 0;
  const lookup = createMetricProductLookup({
    ...catalog, text: i => { reads++; return catalog.text(i); },
  }, sales);
  const rows = search(lookup, 'globo');
  assert.equal(rows.length, 60);
  assert.equal(rows.at(-1).name, 'Globo azul');
  assert.equal(reads, 0);
  assert.equal(search(lookup, 'LATEX globo')[0].name, 'Globo de látex');
});

test('un importe cero deja competir al inventario, sin ocultar ventas negativas ni duplicar productos', () => {
  const sales = Array.from({ length: 59 }, (_, i) => ({
    key: String(i), name: 'Producto ' + i, revenue: 10,
  }));
  sales.push(
    { key: '60', name: 'Producto Z', revenue: 0 },
    { key: '61', name: 'Producto reintegro', revenue: -1 },
  );
  const lookup = createMetricProductLookup(catalogFor([
    { id: 60, title: 'Producto Z', price: 45 },
    { id: 62, title: 'Producto A' },
  ]), sales);
  assert.equal(search(lookup, 'producto').at(-1).name, 'Producto A');
  assert.deepEqual(search(lookup, 'producto z').map(row => row.revenue), [0]);
  assert.equal(search(lookup, 'producto reintegro')[0].revenue, -1);
});

test('consultar antes, durante y después de preparar el índice respeta alias, filtros y cambios de período', () => {
  const products = [
    { id: 1, title: 'Cinta de raso', stock: 10, price: 45, barcode: '001' },
    { id: 2, title: 'Cinta de rasó', stock: 1, internal_code: 'RZ-5' },
    { product_title: 'Maní', sku: 'A10', productType: 'weight', categories: ['Fiesta', 'Dulces'] },
    ...Array.from({ length: 200 }, (_, i) => ({ title: 'Vela ' + i, id: i + 3 })),
  ];
  const sales = [{ key: '1', name: 'Cinta de raso', revenue: 90 }];
  for (const batches of [0, 1, 4]) {
    const catalog = catalogFor(products);
    const lookup = createMetricProductLookup(catalog, sales);
    for (let i = 0; i < batches; i++) {
      assert.equal(lookup.prepareBatch(), i < 3);
    }
    const rows = search(lookup, 'raso');
    assert.deepEqual(rows.map(row => row.productKey), ['1']);
    assert.equal(rows[0].salePrice, 45);
    assert.equal(search(lookup, 'RZ-5')[0].stock, 1);
    assert.equal(search(lookup, 'a10 MANI', { category: 'Dulces', productType: 'weight' })[0].type, 'weight');
    assert.deepEqual(search(lookup, 'mani', { productType: 'quantity' }), []);
    assert.deepEqual(search(lookup, 'mani', { category: 'Otra' }), []);
    assert.equal(search(lookup, 'vela', { product: '202' })[0].name, 'Vela 199');
    assert.equal(search(createMetricProductLookup(catalog, []), '001')[0].lookupOnly, true);
  }
  const updated = createMetricProductLookup(catalogFor([{ ...products[0], stock: 7 }]), sales);
  assert.equal(search(updated, '001')[0].stock, 7);
  assert.deepEqual(search(updated, 'RZ-5'), []);
});

test('la preparación se pospone hasta después del primer cuadro, cede el hilo y se puede cancelar', () => {
  let frame, idle, calls = 0;
  const host = {
    requestAnimationFrame(callback) { frame = callback; return 1; },
    requestIdleCallback(callback) { idle = callback; return 2; },
    cancelAnimationFrame() { frame = null; },
    cancelIdleCallback() { idle = null; },
    performance: { now: () => calls * 2 },
  };
  const lookup = { prepareBatch() { calls++; return true; } };
  const cancel = prepareMetricProductLookup(lookup, host);
  assert.equal(calls, 0);
  assert.equal(idle, undefined);
  frame();
  idle({ timeRemaining: () => 0 });
  assert.equal(calls, 0);
  idle({ timeRemaining: () => 15 });
  assert.equal(calls, 2);
  cancel();
  assert.equal(idle, null);
  assert.equal(prepareMetricProductLookup(lookup, {}), undefined);
});
