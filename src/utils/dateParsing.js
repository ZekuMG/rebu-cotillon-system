const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATE = /^(\d{1,2})([/-])(\d{1,2})\2(\d{4}|\d{2})$/;
const ISO_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?$/i;

const localCalendarDate = (year, month, day) => {
  const date = new Date(0);
  date.setHours(0, 0, 0, 0);
  date.setFullYear(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? date
    : null;
};

// Date-only values are local calendar days. Timestamps retain their UTC offset.
// Never let Date interpret DD/MM as MM/DD or roll an impossible day into a month.
export const parseDateValue = (value) => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  const isoDate = ISO_DATE.exec(raw);
  if (isoDate) return localCalendarDate(Number(isoDate[1]), Number(isoDate[2]), Number(isoDate[3]));

  const localDate = LOCAL_DATE.exec(raw.split(',')[0].trim());
  if (localDate) {
    const year = Number(localDate[4]) + (localDate[4].length === 2 ? 2000 : 0);
    return localCalendarDate(year, Number(localDate[3]), Number(localDate[1]));
  }

  const timestamp = ISO_TIMESTAMP.exec(raw);
  if (!timestamp || !localCalendarDate(Number(timestamp[1]), Number(timestamp[2]), Number(timestamp[3]))) return null;
  if (Number(timestamp[4]) > 23 || Number(timestamp[5]) > 59 || Number(timestamp[6] || 0) > 59) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
};

// Date columns describe calendar days, even in old UTC-midnight JSON snapshots.
export const normalizeCalendarDateValue = (value) => {
  const parsed = parseDateValue(value);
  if (!parsed) return '';
  const date = typeof value === 'string' && ISO_TIMESTAMP.test(value.trim())
    ? parseDateValue(value.trim().slice(0, 10))
    : parsed;
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
};

export const parseClockValue = (value) => {
  const match = String(value).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] || 0);
  const meridiem = String(match[4] || '').replace(/[.\s]/g, '').toLowerCase();
  if (minute > 59 || second > 59 || hour > 23 || (meridiem && (hour < 1 || hour > 12))) return null;
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  return { hour, minute, second };
};

export const applyDateClock = (date, value) => {
  if (!date || !value) return date;
  const clock = parseClockValue(value);
  if (!clock) return date;
  const result = new Date(date.getTime());
  result.setHours(clock.hour, clock.minute, clock.second, 0);
  return result;
};

export const parseDateTimeValue = (value, clock) => {
  const date = parseDateValue(value);
  if (!date || typeof value !== 'string') return date;
  const raw = value.trim();
  if (ISO_DATE.test(raw) || LOCAL_DATE.test(raw)) return applyDateClock(date, clock);
  if (LOCAL_DATE.test(raw.split(',')[0].trim())) {
    return applyDateClock(date, clock || raw.split(',')[1]?.trim());
  }
  return date;
};

// Validar cada fecha una sola vez, incluso si el ordenamiento compara la
// misma fila muchas veces. Las fechas desconocidas siempre se muestran al final.
export const sortRecordsByDate = (records, getDate, order = 'desc') =>
  records.map(record => ({ record, time: getDate(record)?.getTime() }))
    .sort((a, b) => {
      if (a.time == null || b.time == null) return Number(b.time != null) - Number(a.time != null);
      return order === 'asc' ? a.time - b.time : b.time - a.time;
    })
    .map(entry => entry.record);
