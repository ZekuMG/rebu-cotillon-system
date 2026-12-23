import { parseClockValue, parseDateTimeValue, parseDateValue } from './dateParsing.js';

const pad = (value) => String(value).padStart(2, '0');

// The report's recorded closing day takes precedence over when it was uploaded.
export const getCashClosureDate = (closure = {}) => {
  if (!closure || typeof closure !== 'object') return null;
  const closingDate = parseDateTimeValue(closure.date, formatCashClosureTime(closure.closeTime || closure.close_time));
  if (closingDate) return closingDate;
  for (const value of [closure.createdAt, closure.created_at, closure.metricDate]) {
    const date = parseDateValue(value);
    if (date) return date;
  }
  return null;
};

const dayKey = date => date
  ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  : 'sin-fecha';

const dayLabel = date => date
  ? `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${String(date.getFullYear()).slice(-2).padStart(2, '0')}`
  : '--/--/--';

export const getCashClosureDayKey = closure => dayKey(getCashClosureDate(closure));
export const formatCashClosureDate = closure => dayLabel(getCashClosureDate(closure));

export const formatCashClosureTime = (value) => {
  const clock = parseClockValue(value);
  if (clock) return `${pad(clock.hour)}:${pad(clock.minute)}:${pad(clock.second)}`;
  // Older snapshots can hold the full timestamp instead of a clock string.
  const date = value instanceof Date || /[T ]\d{2}:\d{2}/.test(String(value || ''))
    ? parseDateValue(value)
    : null;
  return date ? `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` : '--:--';
};

// El orden, la búsqueda y la agrupación usan la misma fecha ya interpretada.
export const indexCashClosureDates = (closures = []) =>
  closures.map(report => {
    const date = getCashClosureDate(report);
    return {
      report,
      date,
      dayKey: dayKey(date),
      label: dayLabel(date),
      id: parseInt(String(report?.id || '').replace(/\D/g, ''), 10) || 0,
    };
  }).sort((a, b) => {
    if (!a.date || !b.date) return Number(Boolean(b.date)) - Number(Boolean(a.date));
    return b.date.getTime() - a.date.getTime() || b.id - a.id;
  });

export const sortCashClosuresDesc = (closures = []) =>
  indexCashClosureDates(closures).map(entry => entry.report);
