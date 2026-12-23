import { normalizeCalendarDateValue, parseDateValue } from './dateParsing.js';

export const normalizeProductExpirationDate = normalizeCalendarDateValue;

export const getProductExpirationDateError = (value) =>
  value && !normalizeProductExpirationDate(value) ? 'La fecha de vencimiento no es válida.' : '';

export const formatProductExpirationDate = (value, options = {}) => {
  const date = parseDateValue(normalizeProductExpirationDate(value));
  return date ? date.toLocaleDateString('es-AR', options) : 'Sin fecha';
};

export const getProductExpirationInfo = (value, now = new Date()) => {
  const date = parseDateValue(normalizeProductExpirationDate(value));
  const today = parseDateValue(now);
  if (!date || !today) return null;
  // Count calendar days instead of elapsed 24-hour periods across DST changes.
  const daysUntil = Math.round((
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
    - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  ) / 86400000);
  const isExpired = daysUntil < 0;
  const isExpiringSoon = daysUntil >= 0 && daysUntil <= 14;
  const label = isExpired ? 'Vencido' : daysUntil === 0 ? 'Vence hoy'
    : isExpiringSoon ? `Por vencer en ${daysUntil} día${daysUntil === 1 ? '' : 's'}` : null;
  return { date, daysUntil, isExpired, isExpiringSoon, isAlert: daysUntil <= 14, label };
};
