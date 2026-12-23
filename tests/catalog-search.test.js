import test from 'node:test';
import assert from 'node:assert/strict';
import {
  groupProductsByCategory, indexProducts, matchesProductCategory, searchProducts, sortCatalog,
} from '../src/utils/productSearch.js';
import { createCatalogQuery } from '../src/hooks/useCatalogQuery.js';

const products = [
  { id: 1201, barcode: '006725', title: 'Globo de látex azul', price: 300, stock: 9, categories: ['Fiesta', 'Fiesta', 'Azul'] },
  { id: 1202, barcode: 54789, title: 'Vela de cumpleaños', price: 100, stock: 0, category: 'Fiesta' },
  { id: 1203, code: 'ABC103', title: 'Globo azul', price: 250, stock: 9, isActive: false },
];

test('el índice admite varias palabras, tildes, código con ceros e ID sin alterar el orden', () => {
  const index = indexProducts(products);
  const search = query => searchProducts(products, index, query);
  assert.equal(search('  '), products);
  assert.deepEqual(search('AZUL  latex globo'), [products[0]]);
  assert.deepEqual(search('azul 0067'), [products[0]]);
  assert.deepEqual(search('1202 CUMPLEANOS 54789'), [products[1]]);
  assert.deepEqual(search('globo'), [products[0], products[2]]);
  assert.deepEqual(search('abc103'), []);
  assert.deepEqual(search('no existe'), []);
  const custom = indexProducts(products, { includeId: false, includeCode: true });
  assert.deepEqual(searchProducts(products, custom, '1201'), []);
  assert.deepEqual(searchProducts(products, custom, 'abc103'), [products[2]]);
});

test('buscar un código conserva coincidencias parciales, duplicados y el orden del catálogo', () => {
  const catalog = [
    { id: 1, title: 'Globo 006725' },
    { id: 2, title: 'Vela', barcode: '006725' },
    { id: 3006725, title: 'Cinta', barcode: '9900' },
    { id: 4, title: 'Confeti', barcode: '006725' },
    { id: 5, title: 'Globo', barcode: '0067258' },
  ];
  const index = indexProducts(catalog);
  assert.deepEqual(searchProducts(catalog, index, ' 006725 '), catalog);
  assert.deepEqual(searchProducts(catalog, index, '006725 globo'), [catalog[0], catalog[4]]);
  assert.deepEqual(searchProducts(catalog, index, '0067258'), [catalog[4]]);
  assert.deepEqual(searchProducts(catalog, index, '00672581'), []);
});

test('el orden es estable, conserva el inventario original y las categorías no duplican productos', () => {
  const sorted = sortCatalog(products, 'price-asc');
  assert.deepEqual(sorted.map(p => p.id), [1202, 1203, 1201]);
  assert.deepEqual(sortCatalog(products, 'stock-desc').map(p => p.id), [1201, 1203, 1202]);
  assert.deepEqual(products.map(p => p.id), [1201, 1202, 1203]);
  const categories = ['Azul', 'Fiesta', 'Sin artículos'];
  const grouped = groupProductsByCategory(products, categories, p => p.stock > 0);
  assert.deepEqual(grouped, { Azul: [products[0]], Fiesta: [products[0]], 'Sin artículos': [] });
  for (const name of categories) {
    assert.deepEqual(groupProductsByCategory(products, categories)[name],
      products.filter(product => matchesProductCategory(product, name)));
  }
});

test('el lector y la navegación actualizan solo el buscador correspondiente, incluso entre montajes', () => {
  const pos = createCatalogQuery();
  const inventory = createCatalogQuery();
  const queries = [];
  const unsubscribe = pos.subscribe(() => queries.push(pos.get()));
  pos.set('globo');
  pos.set('globo');
  inventory.set('006725');
  pos.set('');
  unsubscribe();
  pos.set('vela');
  assert.deepEqual(queries, ['globo', '']);
  assert.equal(pos.get(), 'vela');
  assert.equal(inventory.get(), '006725');
});
