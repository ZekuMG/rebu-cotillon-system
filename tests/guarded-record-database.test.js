import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

// Entirely local. Exercise the real Rebu permission and points functions.
const migration = name => readFileSync(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8');
const security = migration('20261020020000_cerrar_anon_sobre_las_tablas_de_la_caja');
const permissions = security.match(/create or replace function private\.rebu_actor_can\([\s\S]*?revoke all on function private\.require_rebu_permission\([^;]+;/i)[0];
const protectPoints = security.match(/create or replace function private\.rebu_protect_client_points\([\s\S]*?execute function private\.rebu_protect_client_points\(\);/i)[0];
const points = migration('20260810_incremental_order_member_points');
const postDelta = points.match(/create or replace function private\.post_member_point_delta\([\s\S]*?\$\$;/i)[0];
const adjust = points.match(/create or replace function public\.adjust_member_points_once\([\s\S]*?\$\$;/i)[0];
const guarded = migration('20261224150000_guard_client_expense_edits');

test('PostgreSQL local compara versiones, separa permisos y conserva la ficha si falla el movimiento de puntos', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const value = async (sql, args = []) => (await db.query(`select (select ${sql}) as result`, args)).rows[0]?.result;
  const revision = () => value('edit_revision from public.clients where id = 1');
  const edit = (rev, patch, balance = null) => value(
    'public.update_client_if_current(p_client_id => 1, p_revision => $1, p_patch => $2, p_points => $3)',
    [rev, JSON.stringify(patch), balance],
  );
  const login = n => value("set_config('request.jwt.claim.sub', $1, false)", [`00000000-0000-0000-0000-00000000000${n}`]);
  await db.exec(`
    create role anon; create role authenticated; create schema private; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create table public.app_users(id uuid primary key default gen_random_uuid(), auth_user_id uuid,
      display_name text, role text, is_active boolean default true, permissions_override jsonb, active_permissions_override jsonb);
    insert into public.app_users(auth_user_id, role, active_permissions_override) values
      ('00000000-0000-0000-0000-000000000001', 'seller', '{"clients.delete":false}'),
      ('00000000-0000-0000-0000-000000000002', 'seller', '{"clients.edit":false}');
    create table public.clients(id bigint primary key, name text, member_number bigint, email text, dni text, phone text,
      "extraInfo" text, birth_date date, social_connections jsonb, is_active boolean default true, points bigint,
      created_at timestamptz default now());
    insert into public.clients(id,name,member_number,points,phone,"extraInfo",social_connections) values
      (1,'Ana',42,10,'555','Conservar','{"instagram":{"handle":"ana"}}');
    create table public.expenses(id bigint primary key, amount numeric);
    insert into public.expenses values (2, 300);
    create table public.member_point_entries(client_id bigint, order_id uuid, sale_id text, operation_key text,
      entry_type text, delta bigint, balance_after bigint check (balance_after < 100), earned_at timestamptz,
      reason text, actor_id uuid, actor_name text, metadata jsonb);
    create table private.rebu_operations(operation_key text primary key, action text, actor_id uuid, result jsonb);
    ${permissions}
    ${protectPoints}
    ${postDelta}
    ${adjust}
  `);
  await db.exec(guarded);
  const before = await revision();
  await db.exec(guarded);
  assert.equal(await revision(), before);

  await db.exec('set role anon');
  await assert.rejects(edit(before, { name: 'Rechazar' }), { code: '42501' });
  await db.exec('set role authenticated');
  await login(1);
  await assert.rejects(edit(before, { is_active: false }), { code: '42501' });
  await assert.rejects(edit(before, { points: 1 }), { code: '22023' });
  await assert.rejects(edit(before, { edit_revision: before }), { code: '22023' });
  const saved = await edit(before, { name: 'Ana María', birth_date: '1990-06-18' });
  assert.notEqual(saved.edit_revision, before);
  assert.equal(saved.phone, '555');
  assert.equal(saved.extraInfo, 'Conservar');
  assert.equal(saved.social_connections.instagram.handle, 'ana');
  assert.equal(saved.birth_date, '1990-06-18');
  assert.equal(saved.points, 10);
  await assert.rejects(edit(before, { phone: '444' }, 14), { code: 'PT409' });

  // The ledger constraint fails after the first UPDATE, rolling back both.
  await assert.rejects(edit(saved.edit_revision, { name: 'No debe quedar' }, 100), { code: '23514' });
  const adjusted = await edit(saved.edit_revision, { phone: '222' }, 14);
  assert.equal(adjusted.name, 'Ana María');
  assert.equal(adjusted.phone, '222');
  assert.equal(adjusted.points, 14);
  await assert.rejects(edit(saved.edit_revision, { phone: '222' }, 14), { code: 'PT409' });
  await db.exec('reset role');
  assert.equal(await value('count(*)::int from public.member_point_entries'), 1);
  assert.equal(await value('delta from public.member_point_entries'), 4);
  assert.equal(await revision(), adjusted.edit_revision);

  // Another PC changes a value and changes it back. Even writing the old
  // revision explicitly must not let the pending deactivation match again.
  await db.exec("update public.clients set name='Otro'; update public.clients set name='Ana María', edit_revision=edit_revision");
  const current = await revision();
  assert.notEqual(current, adjusted.edit_revision);
  await db.exec('set role authenticated');
  await login(2);
  await assert.rejects(edit(current, { name: 'Rechazar' }), { code: '42501' });
  await assert.rejects(edit(current, { is_active: false, name: 'Rechazar' }), { code: '22023' });
  await assert.rejects(edit(adjusted.edit_revision, { is_active: false }), { code: 'PT409' });
  assert.equal((await edit(current, { is_active: false })).is_active, false);
  await db.exec('reset role; delete from public.clients where id=1');
  await login(1);
  await assert.rejects(edit(current, { name: 'No recrear' }), { code: 'PT409' });

  const expenseRevision = await value('edit_revision from public.expenses where id = 2');
  const writeExpense = rev => db.query('update public.expenses set amount=120 where id=2 and edit_revision=$1 returning edit_revision', [rev]);
  const editedExpense = (await writeExpense(expenseRevision)).rows[0];
  assert.notEqual(editedExpense.edit_revision, expenseRevision);
  assert.equal((await writeExpense(expenseRevision)).rows.length, 0);
  await db.exec('delete from public.expenses where id=2');
  await db.query('insert into public.expenses(id, amount, edit_revision) values (2, 760, $1)', [editedExpense.edit_revision]);
  assert.equal((await writeExpense(editedExpense.edit_revision)).rows.length, 0);
  assert.equal(Number(await value('amount from public.expenses where id=2')), 760);
});
