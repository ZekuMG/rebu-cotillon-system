import { useMemo } from 'react';
import { createMemberSearch } from '../utils/clientSearch.js';

export default function useMemberSearch(members, query) {
  const search = useMemo(() => createMemberSearch(members), [members]);
  return useMemo(() => search(query), [query, search]);
}
