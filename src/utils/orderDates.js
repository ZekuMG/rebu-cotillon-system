import { normalizeCalendarDateValue, parseClockValue, parseDateTimeValue, parseDateValue, sortRecordsByDate } from './dateParsing.js';
import { formatDateAR, formatTimeAR } from './helpers.js';

const pad = (value) => String(value).padStart(2, '0');
const hasTimestamp = (value) => value instanceof Date || /^\d{4}-\d{2}-\d{2}[T ]/.test(String(value || '').trim());
const calendarLabel = (date) => `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${String(date.getFullYear()).slice(-2).padStart(2, '0')}`;
const resolveOrderCreation = record => {
  for (const source of [record?.createdAt, record?.created_at, record?.date]) {
    const date = parseDateTimeValue(source, record?.time || record?.timestamp);
    if (date) return { source, date };
  }
  return null;
};

// Creation and pickup are separate facts. An unknown creation day must never
// become the delivery day in a list, PDF or metric.
export const getOrderCreatedDate = record => resolveOrderCreation(record)?.date ?? null;

export const formatOrderCreatedDate = (record, missing = '--/--/--') => {
  const creation = resolveOrderCreation(record);
  if (!creation) return missing;
  return hasTimestamp(creation.source) ? formatDateAR(creation.date) : calendarLabel(creation.date);
};

export const formatOrderCreatedAt = (record) => {
  const creation = resolveOrderCreation(record);
  if (!creation) return 'Sin fecha';
  const { source, date } = creation;
  if (hasTimestamp(source)) return `${formatDateAR(date)} - ${formatTimeAR(date)} hs`;
  const label = calendarLabel(date);
  const clock = parseClockValue(record?.time || record?.timestamp || String(source).split(',')[1]?.trim());
  return clock ? `${label} - ${pad(clock.hour)}:${pad(clock.minute)} hs` : label;
};

export const normalizeOrderPickupDate = normalizeCalendarDateValue;

export const formatOrderPickupDate = (value, missing = 'Sin fecha') => {
  const normalized = normalizeOrderPickupDate(value);
  return normalized ? calendarLabel(parseDateValue(normalized)) : missing;
};

export const getOrderPickupDateError = (value) =>
  value && !normalizeOrderPickupDate(value) ? 'La fecha de retiro no es válida.' : '';

export const sortOrdersByCreatedDate = (records = []) => sortRecordsByDate(records, getOrderCreatedDate);
