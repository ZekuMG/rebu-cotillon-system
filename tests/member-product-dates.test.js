import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { compareMemberCreatedDates, formatMemberCreatedDate, getMemberCreatedDate, getMemberCreatedValue, sortMembersByCreatedDate } from '../src/utils/memberDates.js';
import { formatProductExpirationDate, getProductExpirationDateError, getProductExpirationInfo, normalizeProductExpirationDate } from '../src/utils/productExpirationDates.js';

test('el alta de socios conserva fechas ISO, argentinas y el día local de un timestamp', () => {
  for (const createdAt of ['2026-11-05', '05/11/26', '05/11/2026']) {
    assert.equal(formatMemberCreatedDate({ createdAt }), '05/11/26');
    assert.equal(getMemberCreatedDate({ createdAt }).getTime(), new Date(2026, 10, 5).getTime());
  }
  assert.equal(formatMemberCreatedDate({ created_at: '2026-11-24T02:30:00Z' }), '23/11/26');
  assert.equal(formatMemberCreatedDate({ created_at: '2026-11-24T03:00:00Z' }), '24/11/26');
});

test('el alta inválida puede recuperar otra fuente válida y no se reemplaza por hoy', () => {
  const member = { created_at: 'invalid', createdAt: '2026-11-05' };
  assert.equal(getMemberCreatedValue(member), '2026-11-05');
  assert.equal(formatMemberCreatedDate(member), '05/11/26');
  for (const row of [{}, { created_at: '31/02/26' }, { createdAt: '2026-02-31T10:00:00Z' }]) {
    assert.equal(getMemberCreatedDate(row), null);
    assert.equal(formatMemberCreatedDate(row), 'Sin fecha');
  }
});

test('el orden por alta deja las fechas desconocidas al final y sobrevive a la caché', () => {
  const members = [{ id: 1, createdAt: '05/11/26' }, { id: 2, createdAt: '2026-11-06' }, { id: 3, createdAt: '2026-02-31' }];
  assert.deepEqual([...members].sort(compareMemberCreatedDates).map((member) => member.id), [2, 1, 3]);
  assert.deepEqual([...members].sort((a, b) => compareMemberCreatedDates(a, b, 'asc')).map((member) => member.id), [1, 2, 3]);
  const cached = JSON.parse(JSON.stringify(members));
  assert.deepEqual(cached.sort(compareMemberCreatedDates).map((member) => member.id), [2, 1, 3]);
});

test('el orden por alta resuelve una fecha por socio y respeta empates, alias y faltantes', () => {
  const rows = [
    { id: 1, created_at: 'inválida', createdAt: '2026-10-10' },
    { id: 2, created: '31/02/26' },
    { id: 3, created: '10/10/26' },
    { id: 4, created_at: '2027-01-02T04:05:00Z' },
    { id: 5 },
    { id: 6, createdAt: new Date(0) },
  ];
  let reads = 0;
  const members = rows.map(row => ({ ...row, get created_at() { reads++; return row.created_at; } }));
  for (const order of ['desc', 'asc']) {
    reads = 0;
    const result = sortMembersByCreatedDate(members, order);
    assert.equal(reads, members.length);
    assert.deepEqual(result.map(m => m.id), [...rows].sort((a, b) => compareMemberCreatedDates(a, b, order)).map(m => m.id));
    assert.deepEqual(result.slice(-2).map(m => m.id), [2, 5]);
  }
  assert.deepEqual(members.map(m => m.id), [1, 2, 3, 4, 5, 6]);
});

test('el vencimiento conserva su día de calendario sin usar una hora artificial', () => {
  for (const value of ['2026-11-24', '24/11/26', '2026-11-24T00:00:00Z']) {
    assert.equal(normalizeProductExpirationDate(value), '2026-11-24');
    assert.equal(formatProductExpirationDate(value, { day: '2-digit', month: '2-digit', year: '2-digit' }), '24/11/26');
    assert.equal(getProductExpirationDateError(value), '');
  }
  assert.equal(normalizeProductExpirationDate('29/02/2024'), '2024-02-29');
});

test('vencimientos imposibles no crean alertas ni se convierten en otro día', () => {
  for (const value of ['2026-02-31', '31/02/26', '2026-13-01', '2026-11-24T25:00:00Z']) {
    assert.equal(normalizeProductExpirationDate(value), '');
    assert.equal(getProductExpirationInfo(value), null);
    assert.equal(formatProductExpirationDate(value), 'Sin fecha');
    assert.match(getProductExpirationDateError(value), /no es válida/);
  }
  assert.equal(getProductExpirationDateError(null), '');
  assert.equal(getProductExpirationDateError(''), '');
});

test('un producto vence al terminar su día y la alerta incluye exactamente catorce días', () => {
  const now = new Date(2026, 10, 24, 23, 59, 59);
  assert.equal(getProductExpirationInfo('2026-11-24', now).isExpired, false);
  assert.equal(getProductExpirationInfo('2026-11-24', now).label, 'Vence hoy');
  assert.equal(getProductExpirationInfo('2026-11-24', new Date(2026, 10, 25)).isExpired, true);
  assert.equal(getProductExpirationInfo('2026-12-08', now).daysUntil, 14);
  assert.equal(getProductExpirationInfo('2026-12-08', now).isAlert, true);
  assert.equal(getProductExpirationInfo('2026-12-09', now).isAlert, false);
});

test('calendario y ventana de vencimiento son estables entre zonas horarias y cambios de hora', () => {
  const memberModule = new URL('../src/utils/memberDates.js', import.meta.url).href;
  const productModule = new URL('../src/utils/productExpirationDates.js', import.meta.url).href;
  for (const timezone of ['UTC', 'America/Argentina/Buenos_Aires', 'America/New_York', 'Asia/Tokyo']) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { formatMemberCreatedDate } from ${JSON.stringify(memberModule)};
      import { formatProductExpirationDate, getProductExpirationInfo } from ${JSON.stringify(productModule)};
      console.log(JSON.stringify({
        member: formatMemberCreatedDate({ createdAt: '2026-11-05' }),
        product: formatProductExpirationDate('2026-11-05T00:00:00Z', { day: '2-digit', month: '2-digit', year: '2-digit' }),
        days: getProductExpirationInfo('2026-11-08', new Date(2026, 9, 25, 10)).daysUntil,
      }));
    `], { env: { ...process.env, TZ: timezone }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { member: '05/11/26', product: '05/11/26', days: 14 }, timezone);
  }
});
