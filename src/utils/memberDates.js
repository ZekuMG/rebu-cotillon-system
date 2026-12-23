import { parseDateValue, sortRecordsByDate } from './dateParsing.js';

const dateOptions = { day: '2-digit', month: '2-digit', year: '2-digit' };
const calendarFormat = new Intl.DateTimeFormat('es-AR', dateOptions);
const timestampFormat = new Intl.DateTimeFormat('es-AR', {
  ...dateOptions, timeZone: 'America/Argentina/Buenos_Aires',
});

const resolveMemberCreation = (member) => {
  for (const source of [member?.created_at, member?.createdAt, member?.created]) {
    const date = parseDateValue(source);
    if (date) return { source, date };
  }
  return null;
};

export const getMemberCreatedValue = member => resolveMemberCreation(member)?.source ?? null;
export const getMemberCreatedDate = member => resolveMemberCreation(member)?.date ?? null;

export const formatMemberCreatedDate = (member, missing = 'Sin fecha') => {
  const creation = resolveMemberCreation(member);
  if (!creation) return missing;
  const { source, date } = creation;
  const isTimestamp = source instanceof Date || /^\d{4}-\d{2}-\d{2}[T ]/.test(String(source));
  return (isTimestamp ? timestampFormat : calendarFormat).format(date);
};

export const sortMembersByCreatedDate = (members, order) =>
  sortRecordsByDate(members, getMemberCreatedDate, order);

export const compareMemberCreatedDates = (a, b, order = 'desc') => {
  const dateA = getMemberCreatedDate(a);
  const dateB = getMemberCreatedDate(b);
  if (!dateA || !dateB) return Number(Boolean(dateB)) - Number(Boolean(dateA));
  return order === 'asc' ? dateA.getTime() - dateB.getTime() : dateB.getTime() - dateA.getTime();
};
