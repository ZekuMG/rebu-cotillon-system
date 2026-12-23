import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareSupplierCartItem } from '../src/utils/supplierCartPresentation.js';
const source = (title) => ({ id: 'ca:123', title, quantity: 2, price: 150050, presentation: '' });
test('shopping keeps supplier package quantities and prices, and counts explicit units', () => {
  const item = prepareSupplierCartItem(source('Globo estrella dorada x12'));
  assert.equal(item.quantity, 2); assert.equal(item.price, 150050);
  assert.equal(item.pack_size, 12); assert.equal(item.presentation, 'Paquete x12');
});
test('a ten-kilo bulto is not displayed as ten loose units', () => {
  const item = prepareSupplierCartItem(source('Coco rallado (bulto x10kg)'));
  assert.equal(item.pack_size, null); assert.equal(item.presentation, '10 kg');
  assert.equal(item.quantity, 2); assert.equal(item.price, 150050);
});
test('a bulto with eight 500g bags can count its eight actual presentations', () => {
  assert.equal(prepareSupplierCartItem(source('Coco rallado (bulto8x500grs)')).pack_size, 8);
});
test('dimensions, roll lengths and assorted variants do not invent unit counts', () => {
  assert.equal(prepareSupplierCartItem(source('Cinta doble faz 18mm x10mts')).pack_size, null);
  assert.equal(prepareSupplierCartItem(source('Caretas x6 modelos')).pack_size, null);
  assert.equal(prepareSupplierCartItem(source('Caja (10x10x5cm)x25u')).pack_size, 25);
});
