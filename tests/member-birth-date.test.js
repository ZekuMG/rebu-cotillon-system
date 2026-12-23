import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { formatMemberBirthDate, getMemberBirthDateError, getMembersWithBirthdayOnDate, normalizeMemberBirthDate } from '../src/utils/memberBirthDate.js';
import { projectOfflineTarget } from '../src/utils/offlineActionCatalog.js';

test('la fecha de nacimiento es opcional y acepta días de calendario válidos', () => {
  for (const value of [undefined, null, '', '  ']) {
    assert.equal(normalizeMemberBirthDate(value), null);
    assert.equal(getMemberBirthDateError(value), '');
  }
  assert.equal(normalizeMemberBirthDate('29/02/2000'), '2000-02-29');
  assert.equal(formatMemberBirthDate('2000-02-29'), '29/02/2000');
  assert.equal(getMemberBirthDateError('2000-02-29'), '');
});

test('rechaza fechas imposibles y futuras, permite hoy y quitar la fecha', () => {
  const today = new Date(2026, 10, 25, 23, 59);
  for (const value of ['2001-02-29', '2026-04-31', 'invalida', '0000-01-01']) {
    assert.match(getMemberBirthDateError(value, today), /no es válida/);
  }
  assert.equal(getMemberBirthDateError('2026-11-25', today), '');
  assert.match(getMemberBirthDateError('2026-11-26', today), /no puede ser futura/);
  assert.equal(normalizeMemberBirthDate(''), null);
});

test('conserva el cumpleaños al recuperar caché y entre zonas horarias', () => {
  const module = new URL('../src/utils/memberBirthDate.js', import.meta.url).href;
  for (const timezone of ['UTC', 'America/Argentina/Buenos_Aires', 'Asia/Tokyo']) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { normalizeMemberBirthDate, formatMemberBirthDate } from ${JSON.stringify(module)};
      const cached = JSON.parse(JSON.stringify({ birthDate: normalizeMemberBirthDate('1990-05-10') }));
      console.log(formatMemberBirthDate(cached.birthDate));
    `], { env: { ...process.env, TZ: timezone }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '10/05/1990', timezone);
  }
});

test('la confirmación offline detecta un cumpleaños modificado desde otra PC', () => {
  const before = projectOfflineTarget('clients', { id: 1, birthDate: '1990-05-10' });
  const after = projectOfflineTarget('clients', { id: 1, birthDate: '1991-05-10' });
  assert.notDeepEqual(before, after);
  assert.equal(projectOfflineTarget('clients', { id: 1 }).birthDate, null);
});

test('el aviso compara día y mes, excluye socios inactivos y fechas inválidas o futuras', () => {
  const members = [
    { id: 1, name: 'Zoe', birthDate: '1990-11-25' },
    { id: 2, name: 'Ana', birth_date: '25/11/1985' },
    { id: 3, name: 'Otro mes', birthDate: '1990-10-25' },
    { id: 4, name: 'Otro día', birthDate: '1990-11-26' },
    { id: 5, name: 'Inactivo', birthDate: '1990-11-25', is_active: false },
    { id: 6, name: 'Inactivo local', birthDate: '1990-11-25', isActive: false },
    { id: 7, name: 'Futura', birthDate: '2099-11-25' },
    { id: 8, name: 'Inválida', birthDate: '1990-02-30' },
    { id: 9, name: 'Sin fecha' },
    { id: 'guest', name: 'Consumidor final', birthDate: '1990-11-25' },
  ];
  assert.deepEqual(getMembersWithBirthdayOnDate(members, '2026-11-25').map(member => member.id), [2, 1]);
  assert.deepEqual(getMembersWithBirthdayOnDate(members, '2026-11-26').map(member => member.id), [4]);
  assert.deepEqual(getMembersWithBirthdayOnDate(members, 'invalid'), []);
});

test('un cumpleaños del 29 de febrero coincide solo en su día de un año bisiesto', () => {
  const members = [{ id: 1, name: 'Ana', birthDate: '2000-02-29' }];
  assert.equal(getMembersWithBirthdayOnDate(members, '2028-02-29').length, 1);
  assert.equal(getMembersWithBirthdayOnDate(members, '2027-02-28').length, 0);
  assert.equal(getMembersWithBirthdayOnDate(members, '2027-03-01').length, 0);
});
