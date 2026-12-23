// Local only. Run npm run test:sale-documentation after npm ci.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve(process.env.REBU_PGLITE_DIR || '.', 'package.json'));
const { PGlite } = require('@electric-sql/pglite');
const migration = name => readFileSync(`supabase/migrations/${name}.sql`, 'utf8');
const permissions = migration('20261020020000_cerrar_anon_sobre_las_tablas_de_la_caja')
  .match(/create or replace function private\.rebu_actor_can\([\s\S]*?revoke all on function private\.require_rebu_permission\([^;]+;/i);
assert.ok(permissions, 'Could not load the Rebu permission helpers');

const db = new PGlite();
const value = async (sql, params = []) => (await db.query(`select ${sql} as result`, params)).rows[0].result;
const login = n => value("set_config('request.jwt.claim.sub', $1, false)", [n ? `00000000-0000-0000-0000-00000000000${n}` : '']);
const documentation = migration('20261219225809_sale_documentation');
// PostgREST resolves each RPC by its argument names.
const get = id => value('public.get_sale_documentation(p_sale_id => $1)', [id]);
const ids = () => value('public.sale_documentation_ids(p_sale_ids => array[1,2,3,4]::bigint[])');
const download = (sale, file) => value('public.download_sale_attachment(p_sale_id => $1, p_file_id => $2)', [sale, file]);
const save = (sale, revision, note, remove = [], files = []) =>
  value(`public.save_sale_documentation(p_sale_id => $1, p_revision => $2, p_note => $3,
    p_remove_ids => $4::uuid[], p_files => $5::jsonb)`,
    [sale, revision, note, remove, JSON.stringify(files)]);
const denied = promise => assert.rejects(promise, { code: '42501' });
const invalid = promise => assert.rejects(promise, { code: '22023' });
const unavailable = promise => assert.rejects(promise, { code: 'P0002' });
const invoice = { name: 'factura.pdf', content: Buffer.from('%PDF-1.7\nFactura\n%%EOF').toString('base64') };

try {
  await db.exec(`
    create role authenticated; create role anon; create role service_role;
    create schema private; create schema auth;
    grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create table public.app_users(id uuid primary key default gen_random_uuid(), auth_user_id uuid,
      display_name text, role text, is_active boolean default true, permissions_override jsonb, active_permissions_override jsonb);
    insert into public.app_users (auth_user_id,role,active_permissions_override) values
      ('00000000-0000-0000-0000-000000000001','owner',null),
      ('00000000-0000-0000-0000-000000000002','seller',null),
      ('00000000-0000-0000-0000-000000000003','owner','{"history.view":false}'),
      ('00000000-0000-0000-0000-000000000004','seller','{"history.editSale":true}'),
      ('00000000-0000-0000-0000-000000000005','seller','{"history.view":false,"history.editSale":true}');
    insert into public.app_users (auth_user_id,role,is_active) values
      ('00000000-0000-0000-0000-000000000006','seller',false);
    create table public.sales (id bigint primary key, status text);
    insert into public.sales values (1,'completed'), (2,'completed'), (3,'voided'), (4,'completed');
    ${permissions[0]}
  `);
  await db.exec(documentation);
  await db.exec('set role authenticated');
  await login(1);
  assert.deepEqual(await get(1), { revision: 0, note: '', files: [], editable: true });
  assert.equal(await save(1, 0, 'Pagada', [], [invoice]), 1);
  const original = await get(1);
  const file = original.files[0].id;
  assert.equal(original.note, 'Pagada');
  assert.deepEqual(original.files, [{ id: file, name: invoice.name, size: Buffer.from(invoice.content, 'base64').length }]);
  assert.deepEqual(await ids(), [1]);
  assert.equal(await download(1, file), invoice.content);
  await unavailable(download(2, file));
  // Reapplying the migration must preserve the revision and file IDs. Resending
  // the original payload after a lost response must not duplicate the file.
  await db.exec('reset role');
  await db.exec(documentation);
  await db.exec('set role authenticated');
  await login(1);
  assert.deepEqual(await get(1), original);
  await assert.rejects(save(1, 0, 'Pagada', [], [invoice]), { code: 'PT409' });
  await assert.rejects(save(1, 0, 'Cambio desde otra caja'), { code: 'PT409' });
  assert.deepEqual(await get(1), original);
  await invalid(save(1, 1, 'Incompleto', [file], [invoice, { ...invoice, name: 'falsa.png' }]));
  await invalid(save(1, 1, '', [], [{ ...invoice, name: '../factura.pdf' }]));
  await invalid(save(1, 1, 'a'.repeat(2001)));
  await invalid(save(1, 1, '', [], Array.from({ length: 5 }, (_, n) => ({ ...invoice, name: `${n}.pdf` }))));
  const large = Buffer.alloc(8 * 1024 * 1024);
  large.write('%PDF-1.7');
  await invalid(save(1, 1, '', [], [{ name: 'grande.pdf', content: large.toString('base64') }]));
  assert.deepEqual(await get(1), original);
  assert.equal(await download(1, file), invoice.content);
  assert.equal((await get(3)).editable, false);
  await unavailable(save(3, 0, 'Anulada'));

  for (const table of ['sale_documentation', 'sale_attachments']) {
    await denied(db.query(`select * from private.${table}`));
    await denied(db.query(`delete from private.${table} where false`));
  }
  await login(2);
  assert.deepEqual(await ids(), [1]);
  assert.equal((await get(1)).editable, false);
  assert.equal(await download(1, file), invoice.content);
  await denied(save(1, 1, 'Sin permiso de edición'));
  for (const [role, user] of [
    ['authenticated', 3], ['authenticated', 5], ['authenticated', 6],
    ['authenticated', 7], ['authenticated', null], ['anon', 1],
  ]) {
    // An owner claim alone cannot confer RPC access to anon.
    await login(user);
    await db.exec(`set role ${role}`);
    await denied(get(1));
    await denied(ids());
    await denied(download(1, file));
    await denied(save(1, 1, 'Sin acceso al historial'));
  }

  await db.exec('set role authenticated');
  // Explicitly authorized sellers can edit a completed sale. Voiding the sale
  // keeps documentation readable and removes write access.
  await login(4);
  assert.equal((await get(4)).editable, true);
  assert.equal(await save(4, 0, 'Recibo del vendedor', [], [invoice]), 1);
  const receipt = await get(4);
  await db.exec("reset role; update public.sales set status='voided' where id=4; set role authenticated");
  assert.deepEqual(await get(4), { ...receipt, editable: false });
  assert.equal(await download(4, receipt.files[0].id), invoice.content);
  await unavailable(save(4, 1, 'Ya no editable'));
  await db.exec('reset role; delete from public.sales where id=4');
  assert.equal(await value('exists(select 1 from private.sale_documentation where sale_id=4)'), false);
  assert.equal(await value('exists(select 1 from private.sale_attachments where sale_id=4)'), false);
  await db.exec('set role authenticated');
  await login(1);
  assert.equal(await save(1, 1, 'Solo nota', [file]), 2);
  await unavailable(download(1, file));
  assert.deepEqual(await get(1), { revision: 2, note: 'Solo nota', files: [], editable: true });
  assert.deepEqual(await ids(), [1]);
  assert.equal(await save(1, 2, ''), 3);
  assert.deepEqual(await ids(), []);
  await assert.rejects(save(1, 0, 'Borrador obsoleto'), { code: 'PT409' });

  const images = { jpeg: 'ffd8ff', png: '89504e470d0a1a0a', webp: '524946460000000057454250' };
  const photos = Object.entries(images).map(([ext, signature]) => ({
    name: `foto.${ext}`, content: Buffer.from(signature, 'hex').toString('base64'),
  }));
  assert.equal(await save(2, 0, '', [], photos), 1);
  const { files } = await get(2);
  assert.equal(files.length, photos.length);
  assert.deepEqual(await ids(), [2]);
  await db.exec("reset role; update public.sales set status='deleted' where id=2; set role authenticated");
  await unavailable(get(2));
  await unavailable(download(2, files[0].id));
  await unavailable(save(2, 1, 'Borrada'));
  assert.deepEqual(await ids(), []);
  console.log('PASS · Sale documentation, atomic updates, limits and access permissions in local PostgreSQL');
} finally {
  await db.close();
}
