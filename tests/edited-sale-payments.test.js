import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getPaymentBreakdownTotals,
  normalizePaymentBreakdown,
  rebuildEditedSalePayments,
} from '../src/utils/paymentBreakdown.js';

test('al editar una venta se actualizan el faltante y el vuelto sin cambiar el pago original', () => {
  const original = normalizePaymentBreakdown([{ method: 'Efectivo', amount: 3500, cashReceived: 4000 }]);
  const edited = rebuildEditedSalePayments(original, 4300);
  const totals = getPaymentBreakdownTotals(edited);
  assert.equal(totals.chargedTotal, 4300);
  assert.equal(totals.cashMissingTotal, 300);
  assert.equal(totals.cashChangeTotal, 0);
  assert.equal(original[0].chargedAmount, 3500);
  assert.equal(original[0].cashChange, 500);

  const paid = rebuildEditedSalePayments([{ ...edited[0], cashReceived: 5000 }], 4300);
  assert.equal(paid[0].cashReceived, 5000);
  assert.equal(paid[0].cashChange, 700);
  assert.deepEqual(rebuildEditedSalePayments(paid, 4300), paid);
});

test('repartir un subtotal con centavos recalcula solo el recargo de la parte a crédito', () => {
  const original = normalizePaymentBreakdown([
    { id: 'a', method: 'Efectivo', amount: 1200, cashReceived: 2000 },
    { id: 'b', method: 'Credito', amount: 1000, installments: 3 },
  ]);
  const edited = rebuildEditedSalePayments(original, 2685.15);
  assert.equal(edited[0].cashReceived, 1200);
  assert.equal(edited[0].cashChange, 0);
  assert.equal(edited[1].amount, 1485.15);
  assert.equal(edited[1].installments, 3);
  assert.equal(edited[1].surcharge, 148.52);
  assert.equal(getPaymentBreakdownTotals(edited).chargedTotal, 2833.67);

  const reduced = rebuildEditedSalePayments(edited, 750);
  assert.equal(reduced[0].amount, 750);
  assert.equal(reduced[1].amount, 0);
  assert.equal(getPaymentBreakdownTotals(reduced).chargedTotal, 750);
});

test('al quitar el crédito no se arrastran el recargo ni las cuotas del pago guardado', () => {
  const [credit] = normalizePaymentBreakdown([{ method: 'Credito', amount: 500, installments: 6 }]);
  const [debit] = rebuildEditedSalePayments([{ ...credit, method: 'Debito' }], 450.75);
  assert.equal(debit.chargedAmount, 450.75);
  assert.equal(debit.surcharge, 0);
  assert.equal(debit.installments, 0);
});
