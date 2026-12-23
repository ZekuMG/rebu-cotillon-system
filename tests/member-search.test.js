import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemberSearch, getClientSearchTerms, memberMatchesSearchTerms } from '../src/utils/clientSearch.js';
import { createLastPurchaseLookup } from '../src/utils/memberPurchases.js';

test('el índice de socios preserva los campos, el orden y las referencias de cada búsqueda', () => {
  const members = [
    { name: 'Ángela Díaz', memberNumber: 271, phone: '116020', email: 'ad@correo.com' },
    { name: 'Díaz Ángela', member_number: '302', dni: '001234', social_connections: { instagram: { username: '@angela.d' } } },
    { name: 'Javier', number: 74 },
  ];
  const search = createMemberSearch(members);
  for (const query of ['', '  ', 'DIAZ  angela', 'diaz 271', '11602', 'correo', '302', '00123', 'angela.d', '74', 'sin resultados']) {
    const terms = getClientSearchTerms(query);
    const expected = members.filter((member) => memberMatchesSearchTerms(member, terms));
    const actual = search(query);
    assert.deepEqual(actual, expected);
    actual.forEach((member, index) => assert.equal(member, expected[index]));
  }
  assert.deepEqual(search('angela.d'), [members[1]]);
  assert.deepEqual(createMemberSearch(null)(''), []);
});

test('las consultas sucesivas reutilizan el texto preparado, y un catálogo nuevo recibe su propio índice', () => {
  let reads = 0;
  const member = { get name() { reads++; return 'María Jiménez'; } };
  const search = createMemberSearch([member]);
  for (const query of ['m', 'ma', 'maria', 'jimenez maria']) {
    assert.equal(search(query)[0], member);
  }
  assert.equal(reads, 1);
  assert.deepEqual(createMemberSearch([{ name: 'Lucía' }])('maria'), []);
});

test('última compra usa la fecha válida más reciente por ID o número de socio, independientemente del orden', () => {
  const purchases = [
    { client: { id: '7' }, date: '09/12/26' },
    { client: { memberNumber: 45 }, date: '10/12/2026' },
    { client: { memberNumber: '45' }, date: '2026-10-01' },
    { client: { id: 7 }, date: '31/11/26' },
    { client: { id: 7 }, date: '12/12/26', status: 'voided' },
    { client: { memberNumber: 45 }, date: '2027-01-01', status: 'deleted' },
    { client: { id: 8 }, date: '2026-12-15T14:00:00-03:00' },
  ];
  for (const transactions of [purchases, [...purchases].reverse()]) {
    const latest = createLastPurchaseLookup(transactions);
    assert.equal(latest({ id: 7, memberNumber: '45' }).date, '10/12/2026');
    assert.equal(latest({ id: 7 }).date, '09/12/26');
    assert.equal(latest({ memberNumber: 45 }).time, new Date(2026, 11, 10).getTime());
    assert.equal(latest({ id: '8' }).time, Date.parse('2026-12-15T17:00:00Z'));
    assert.equal(latest({ id: 45, memberNumber: 7 }), undefined);
  }
});

test('no asigna una compra por identificadores ausentes, datos inválidos o venta sin socio', () => {
  const latest = createLastPurchaseLookup([
    { client: { id: null, memberNumber: '' }, date: '05/03/26' },
    { client: { name: 'Sin dato' }, date: '06/03/26' },
    { client: { id: 2 }, date: '2026-02-31' },
    { client: null, date: '2026-04-05' },
  ]);
  assert.equal(latest({ id: null, memberNumber: '' }), undefined);
  assert.equal(latest({ id: 2 }), undefined);
  assert.equal(latest({ memberNumber: '23' }), undefined);
});
