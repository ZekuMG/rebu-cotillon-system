import { getInstagramConnection } from './socialConnections.js';
import { normalizeSearchText, getSearchTerms } from './searchText.js';

export { normalizeSearchText as normalizeClientSearchValue, getSearchTerms as getClientSearchTerms };

const getMemberSearchText = (member) => {
  const instagram = getInstagramConnection(member).handle;
  return normalizeSearchText([
    member?.name,
    member?.memberNumber,
    member?.member_number,
    member?.number,
    member?.dni,
    member?.phone,
    member?.email,
    instagram,
  ].filter(Boolean).join(' '));
};

const matchesTerms = (text, terms) => terms.every((term) => text.includes(term));

export const memberMatchesSearchTerms = (member, searchTerms) =>
  !searchTerms?.length || matchesTerms(getMemberSearchText(member), searchTerms);

export const createMemberSearch = (members) => {
  const list = Array.isArray(members) ? members.filter(Boolean) : [];
  const texts = list.map(getMemberSearchText);
  return (query) => {
    const terms = getSearchTerms(query);
    if (!terms.length) return list;
    return list.filter((_, index) => matchesTerms(texts[index], terms));
  };
};
