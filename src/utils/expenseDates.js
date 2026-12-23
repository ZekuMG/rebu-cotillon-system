import { applyDateClock, parseDateValue } from './dateParsing.js';

const padDatePart = (value) => String(value).padStart(2, '0');

export const formatLocalDateInputValue = (value = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';

  return [
    date.getFullYear(),
    padDatePart(date.getMonth() + 1),
    padDatePart(date.getDate()),
  ].join('-');
};

export const parseExpenseDateValue = parseDateValue;

const withExpenseTime = (date, time, fallback) => {
  if (fallback) {
    date.setHours(fallback.getHours(), fallback.getMinutes(), fallback.getSeconds(), fallback.getMilliseconds());
  }
  return applyDateClock(date, time);
};

// JSON snapshots turn Date instances into strings. Resolve both representations
// from the operational date before considering cached or registration dates.
export const getExpenseHistoryDate = (expense) => {
  if (!expense || expense instanceof Date || typeof expense === 'string') {
    return parseExpenseDateValue(expense);
  }

  const operationalDate = parseExpenseDateValue(expense.expenseDate) || parseExpenseDateValue(expense.expense_date);
  const createdAt = parseExpenseDateValue(expense.createdAt) || parseExpenseDateValue(expense.created_at);
  const derivedDate = parseExpenseDateValue(expense.metricDate)
    || parseExpenseDateValue(expense.parsedDate)
    || parseExpenseDateValue(expense.sortDate);
  const time = expense.timestamp || expense.time;

  if (operationalDate) return withExpenseTime(operationalDate, time, createdAt || derivedDate);
  if (derivedDate || createdAt) return derivedDate || createdAt;

  const legacyDate = parseExpenseDateValue(expense.date);
  return legacyDate ? withExpenseTime(legacyDate, time) : null;
};

export const normalizeExpenseDateValue = (value, fallback = new Date()) => {
  const parsedDate = parseExpenseDateValue(value) || parseExpenseDateValue(fallback);
  return parsedDate ? formatLocalDateInputValue(parsedDate) : '';
};

export const isFutureExpenseDate = (value, now = new Date()) => {
  const expenseDate = parseExpenseDateValue(value);
  const currentDate = parseExpenseDateValue(now);
  if (!expenseDate || !currentDate) return true;

  expenseDate.setHours(0, 0, 0, 0);
  currentDate.setHours(0, 0, 0, 0);
  return expenseDate.getTime() > currentDate.getTime();
};
