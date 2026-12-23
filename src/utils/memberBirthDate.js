import { normalizeCalendarDateValue, parseDateValue } from './dateParsing.js';

export const normalizeMemberBirthDate = (value) => normalizeCalendarDateValue(value) || null;

export const getMemberBirthDateError = (value, now = new Date()) => {
  if (value == null || String(value).trim() === '') return '';
  const date = normalizeMemberBirthDate(value);
  if (!date || date < '0001-01-01') return 'La fecha de nacimiento no es válida.';
  return date > normalizeMemberBirthDate(now) ? 'La fecha de nacimiento no puede ser futura.' : '';
};

export const formatMemberBirthDate = (value) => {
  const date = parseDateValue(normalizeMemberBirthDate(value));
  return date ? date.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : 'Sin fecha';
};

export const getMembersWithBirthdayOnDate = (members = [], today = new Date()) => {
  const day = normalizeMemberBirthDate(today);
  if (!day) return [];
  return members.filter((member) => {
    if (!member || member.id === 'guest' || member.is_active === false || member.isActive === false) return false;
    const birthDate = normalizeMemberBirthDate(member.birthDate ?? member.birth_date);
    return birthDate && birthDate >= '0001-01-01' && birthDate <= day && birthDate.slice(5) === day.slice(5);
  }).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es'));
};
