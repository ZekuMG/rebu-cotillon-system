import test from 'node:test';
import assert from 'node:assert/strict';
import { getRegisterPreview, parseRegisterDate } from '../src/utils/registerPreview.js';

test('el resumen de caja incluye la apertura y separa el efectivo de pagos y gastos combinados', () => {
  const start = new Date(2026, 11, 15, 10);
  const before = new Date(start.getTime() - 1).toISOString();
  const sale = { date: '15/12/26', time: '10:00:00', total: 300, payment: 'Efectivo' };
  const split = [{ method: 'Efectivo', amount: 70 }, { method: 'Debito', amount: 180 }];
  const transactions = [
    sale, { created_at: start.toISOString(), total: 250, paymentBreakdown: split },
    { ...sale, status: 'voided' }, { ...sale, status: 'deleted' }, { ...sale, isTest: true },
    { total: 1000, created_at: before }, { total: 250, created_at: 'fecha inválida' },
  ];
  const expenses = [
    { amount: 250, payment_breakdown: split, createdAt: start.toISOString() },
    { amount: 25, created_at: before }, { amount: 100, isTest: true, created_at: start.toISOString() },
  ];
  assert.deepEqual(getRegisterPreview(transactions, expenses, start.toISOString()), {
    salesCount: 2, totalSales: 550, totalExpenses: 250, cashSales: 370, cashExpenses: 70,
    paymentMethodsSummary: { Efectivo: 370, 'Débito': 180 },
  });
  assert.equal(parseRegisterDate(sale).getTime(), start.getTime());
});

test('sin fecha de apertura conserva las operaciones antiguas y excluye pruebas', () => {
  assert.deepEqual(getRegisterPreview([{ total: 20, payment: 'Debito' }, { total: 300, isTest: true }],
    [{ amount: 5 }, { amount: 500, isTest: true }], null), {
    salesCount: 1, totalSales: 20, totalExpenses: 5, cashSales: 0, cashExpenses: 5,
    paymentMethodsSummary: { 'Débito': 20 },
  });
});
