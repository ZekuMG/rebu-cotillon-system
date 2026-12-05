import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beginExcelImportCorrection, buildExcelImportApplications, getExcelImportAppliedQuantity,
  getExcelImportPendingStockDelta, getExcelImportSourceSignature, validateExcelImportStockCorrection,
  recoverExcelImportQuantityFromLogs,
} from '../src/utils/excelImportCorrections.js';
import { recordExcelImportApplication } from '../src/utils/productLifecycle.js';

const makeRow = (stockQuantity = 1) => {
  const row = { applied: true, entry: { fileFingerprint: 'compra', rowNumber: 24, quantity: 1, multiplier: 1 },
    approvals: { stock: false, cost: false, price: false }, product: { stock: 1 } };
  row.product.supplierLinks = recordExcelImportApplication({}, {
    signature: getExcelImportSourceSignature(row), stockQuantity,
  });
  return row;
};

test('editar precios despues de crear reabre la fila sin repetir el stock', () => {
  const row = makeRow();
  const correction = beginExcelImportCorrection(row);
  assert.equal(correction.applied, false);
  assert.notEqual(correction.correctionSignature, getExcelImportSourceSignature(row));
  assert.equal(getExcelImportPendingStockDelta(correction), 0);
  assert.equal(buildExcelImportApplications(correction)[0].stockQuantity, 1);
  assert.equal(beginExcelImportCorrection(correction).correctionSignature, correction.correctionSignature);
});

test('corregir de 1 a 12 unidades suma solo 11 y conserva ambas identidades', () => {
  const row = beginExcelImportCorrection(makeRow(), true);
  row.entry = { ...row.entry, multiplier: 12 };
  row.approvals.stock = true;
  assert.equal(getExcelImportPendingStockDelta(row), 11);
  const applications = buildExcelImportApplications(row);
  assert.equal(applications.length, 2);
  assert.equal(applications[0].stockQuantity, 12);
  const links = applications.reduce((state, application) => recordExcelImportApplication(state, application), {});
  assert.equal(getExcelImportAppliedQuantity({ supplierLinks: links }, getExcelImportSourceSignature(row)), 12);
  assert.equal(getExcelImportPendingStockDelta({ ...row, applied: true }), 0);
  assert.notEqual(beginExcelImportCorrection({ ...row, applied: true }).correctionSignature, row.correctionSignature);
});

test('bajar la equivalencia corrige la compra sin restaurar unidades vendidas', () => {
  const row = beginExcelImportCorrection(makeRow(12), true);
  row.product.stock = 10; // Dos unidades vendidas despues de importar.
  row.entry.multiplier = 6;
  const delta = getExcelImportPendingStockDelta(row);
  assert.equal(delta, -6);
  assert.equal(row.product.stock + delta, 4);
  validateExcelImportStockCorrection(row.product, {
    signature: getExcelImportSourceSignature(row), appliedQuantity: 12, targetQuantity: 6,
  }, delta);
});

test('rechaza una correccion basada en otra cantidad ya aplicada', () => {
  const row = makeRow(12);
  assert.throws(() => validateExcelImportStockCorrection(row.product, {
    signature: getExcelImportSourceSignature(row), appliedQuantity: 1, targetQuantity: 6,
  }, 5));
});

test('un precio editado despues de recargar el Excel nunca revierte la equivalencia anterior', () => {
  const row = beginExcelImportCorrection(makeRow(12));
  assert.equal(row.entry.multiplier, 1);
  assert.equal(getExcelImportPendingStockDelta(row), 0);
  assert.equal(buildExcelImportApplications(row)[0].stockQuantity, 12);
});

test('confirmaciones antiguas esperan la cantidad recuperada del historial', () => {
  const row = makeRow();
  row.product.supplierLinks = recordExcelImportApplication({}, { signature: getExcelImportSourceSignature(row) });
  const correction = beginExcelImportCorrection(row, true);
  correction.entry.multiplier = 12;
  assert.equal(getExcelImportPendingStockDelta(correction), 0);
  assert.equal('stockQuantity' in buildExcelImportApplications(correction)[0], false);
  correction.recoveredStockQuantity = 1;
  correction.approvals.stock = true;
  assert.equal(getExcelImportPendingStockDelta(correction), 11);
  assert.equal(buildExcelImportApplications(correction)[0].stockQuantity, 12);
  validateExcelImportStockCorrection(correction.product, {
    signature: getExcelImportSourceSignature(correction), appliedQuantity: 1,
    targetQuantity: 12,
  }, 11, 1);
});

test('recupera el alta desde el historial, sin confundirla con el stock actual', () => {
  const row = makeRow();
  row.product.stock = 5;
  const logs = [{ action: 'Alta de Producto', created_at: new Date().toISOString(),
    details: { id: 71, stock: 1, source: 'excel_import' } }];
  row.product.id = 71;
  assert.equal(recoverExcelImportQuantityFromLogs(row.product, getExcelImportSourceSignature(row), logs), 1);
  assert.equal(recoverExcelImportQuantityFromLogs(row.product, getExcelImportSourceSignature(row), [
    ...logs, { ...logs[0], details: { ...logs[0].details, stock: 2 } },
  ]), null, 'No elige entre historiales ambiguos');
  assert.equal(recoverExcelImportQuantityFromLogs(row.product, getExcelImportSourceSignature(row), [
    { ...logs[0], created_at: '2020-01-01T12:00:00Z' },
  ]), null, 'No toma el alta de otra compra');
});
