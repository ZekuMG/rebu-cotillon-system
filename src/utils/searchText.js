export const normalizeSearchText = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

export const getSearchTerms = (value) => normalizeSearchText(value).split(/\s+/).filter(Boolean);
