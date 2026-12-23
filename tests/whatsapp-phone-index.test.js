import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildWhatsAppPhoneIndex, linkedMembersForPhone, resolveContactName,
} from '../src/utils/whatsappTags.js';

const members = [
  { name: 'Alma', phone: '011 5555-2222' },
  { name: 'Bruno', phoneNumber: '+54 9 11 5555-2222' },
  { name: 'Carla', telephone: '0351 555-2222' },
  { name: 'Diego', customer_phone: '55552222' },
  { name: 'Eva', phone: 'sin número' },
];

test('WhatsApp prioriza número completo, nacional y sufijo sin elegir arbitrariamente entre socios', () => {
  const index = buildWhatsAppPhoneIndex([], members);
  const match = phone => linkedMembersForPhone(index, phone).map(row => row.name);
  assert.deepEqual(match('5491155552222'), ['Bruno']);
  assert.deepEqual(match('541155552222'), ['Alma', 'Bruno']);
  assert.deepEqual(match('55552222'), ['Diego']);
  assert.deepEqual(match('5492255552222'), ['Alma', 'Bruno', 'Diego']);
  assert.deepEqual(match('0351 555 2222'), ['Carla']);
  assert.deepEqual(match('2222'), []);
  assert.deepEqual(match(''), []);
});

test('el nombre conserva el orden apodo, agenda, teléfono, socio y WhatsApp al renovar los datos', () => {
  const phone = '5491155552222';
  const row = { phone, contact_name: 'Guardado', push_name: 'Original' };
  const agenda = [{ name: 'Comercio', telephone: '01155552222' }];
  const phoneIndex = buildWhatsAppPhoneIndex(agenda, members);
  assert.equal(resolveContactName(row, { phoneIndex, aliases: { [phone]: 'Apodo' } }), 'Apodo');
  assert.equal(resolveContactName(row, { phoneIndex }), 'Comercio');
  const updated = buildWhatsAppPhoneIndex([], members);
  assert.equal(resolveContactName(row, { phoneIndex: updated }), 'Guardado');
  const contact = { ...row, contact_name: '' };
  assert.equal(resolveContactName(contact, { phoneIndex: updated }), 'Alma');
  assert.equal(resolveContactName(contact, { phoneIndex: buildWhatsAppPhoneIndex() }), 'Original');
  assert.equal(resolveContactName({ phone: '5492255552222' }, { phoneIndex }), 'Contacto 2222');
});
