import { getExpenseCashAmount } from './expensePayments.js';
import { getPaymentMethodTotals } from './paymentBreakdown.js';

export const parseRegisterDate = (record) => {
  try {
    if (record.date && record.time) {
      const [day, month, year] = record.date.split('/');
      let fullYear = parseInt(year, 10);
      if (fullYear < 100) fullYear += 2000;
      const timeClean = record.time.split(' ')[0];
      return new Date(fullYear, parseInt(month, 10) - 1, parseInt(day, 10),
        ...timeClean.split(':').map(Number));
    }
    const rawDate = record.createdAt || record.created_at || null;
    if (rawDate) {
      const parsedDate = new Date(rawDate);
      return Number.isNaN(parsedDate.getTime()) ? null : parsedDate;
    }
    return null;
  } catch { return null; }
};

export const getTransactionPaymentTotals = (tx) =>
  getPaymentMethodTotals(
    tx?.paymentBreakdown,
    tx?.primaryPaymentMethod || tx?.payment,
    tx?.installments,
    tx?.cashReceived,
    tx?.cashChange,
    tx?.total,
  );

export function getRegisterPreview(transactions, expenses, registerOpenedAt) {
  const start = registerOpenedAt ? new Date(registerOpenedAt) : null;
  const summary = { salesCount: 0, totalSales: 0, totalExpenses: 0, cashExpenses: 0, paymentMethodsSummary: {} };
  for (const tx of transactions || []) {
    if (!tx || tx.isTest || tx.status === 'voided' || tx.status === 'deleted') continue;
    if (start) {
      const date = parseRegisterDate(tx);
      if (!date || !(date >= start)) continue;
    }
    summary.salesCount++;
    summary.totalSales += Number(tx.total) || 0;
    for (const [method, amount] of Object.entries(getTransactionPaymentTotals(tx))) {
      const totals = summary.paymentMethodsSummary;
      totals[method] = (totals[method] || 0) + (Number(amount) || 0);
    }
  }
  for (const expense of expenses) {
    if (expense.isTest) continue;
    if (start) {
      const date = parseRegisterDate(expense);
      if (!date || !(date >= start)) continue;
    }
    summary.totalExpenses += Number(expense.amount) || 0;
    summary.cashExpenses += getExpenseCashAmount(expense);
  }
  return { ...summary, cashSales: Number(summary.paymentMethodsSummary.Efectivo || 0) };
}
