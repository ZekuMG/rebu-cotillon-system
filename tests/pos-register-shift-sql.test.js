import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Base PostgreSQL local en memoria. Carga las funciones reales de permisos,
// idempotencia y selección del vendedor. Solo se sustituye el INSERT histórico
// de ventas e ítems, que no se distribuye con las migraciones del proyecto.
const sql = file => readFileSync(new URL('../supabase/migrations/' + file + '.sql', import.meta.url), 'utf8');
const shift = sql('20261224151000_pos_register_shift');
const permissionFunctions = sql('20261020020000_cerrar_anon_sobre_las_tablas_de_la_caja')
  .match(/create or replace function private\.rebu_actor_can\([\s\S]*?revoke all on function private\.require_rebu_permission\([^;]+;/i)[0];
const lockPoints = sql('20260825091150_reconcile_historical_sales_and_indexes')
  .match(/create or replace function private\.lock_expected_client_points\([\s\S]*?\$\$;/i)[0];
const operationTable = sql('20260810_incremental_order_member_points')
  .match(/create table if not exists private\.rebu_operations \([\s\S]*?\);/i)[0];

test('la base valida la apertura, permite recuperar ventas confirmadas y protege los importes de un nuevo turno', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const userId = '00000000-0000-4000-8000-000000000001';
  const otherUser = '00000000-0000-4000-8000-000000000002';
  const opened = '2026-02-07T23:30:00.123456-03:00';
  const captured = '2026-02-07T23:59:59-03:00';
  const sale = JSON.stringify({ total: 200, pos_user_id: userId, created_at: '2000-01-01T00:00:00Z' });
  const value = async (query, args = []) => (await db.query('select (select ' + query + ') as result', args)).rows[0].result;
  const confirm = (key, start = opened, capturedAt = captured) => value(`
    public.register_pos_sale_for_shift(
      p_operation_key => $1, p_expected_opened_at => $2, p_captured_at => $3,
      p_sale => $4::jsonb, p_items => '[]'::jsonb, p_stock_deltas => '{}'::jsonb, p_client_points => '[]'::jsonb
    )`, [key, start, capturedAt, sale]);
  const changed = attempt => assert.rejects(attempt, {code:'PT409', detail:'REBU_POS_SHIFT_NOT_RECORDED'});
  const login = id => value("set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec(`
    create role authenticated;
    create role anon;
    create schema private;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create table public.app_users(
      id uuid primary key, auth_user_id uuid, display_name text, role text, is_active boolean default true,
      permissions_override jsonb, active_permissions_override jsonb
    );
    insert into public.app_users(id,auth_user_id,display_name,role,active_permissions_override) values
      ('${userId}','${userId}','Operador','seller',null),
      ('${otherUser}','${otherUser}','Sin acceso','owner','{"pos.view":false}');
    create table public.register_state(id int primary key, is_open boolean, opened_at timestamptz);
    insert into public.register_state values(1,true,'${opened}');
    create table public.sales(id integer generated always as identity, sale jsonb);
    ${operationTable}
    ${permissionFunctions}
    ${lockPoints}
    create function public.register_sale_transaction_unchecked_20260710(jsonb,jsonb,jsonb,jsonb)
    returns jsonb language sql as $$
      insert into public.sales(sale) values ($1) returning jsonb_build_object('id',id)
    $$;
  `);
  await db.exec(sql('20261030030809_pos_sale_user_selection'));
  await db.exec(shift);
  await db.exec('set role anon');
  await assert.rejects(confirm('pos-1'), {code:'42501'});
  await db.exec('set role authenticated');
  await assert.rejects(confirm('pos-1'), {code:'42501'});
  await login(otherUser);
  await assert.rejects(confirm('pos-1'), {code:'42501'});
  await login(userId);
  await changed(confirm('legacy-missing', null, null));
  await changed(confirm('missing-time', opened, null));
  await changed(confirm('truncated', '2026-02-07T23:30:00.123-03:00'));
  await assert.rejects(confirm(' '), {code:'22023'});
  // La captura fue antes de medianoche y se envía días después. Sigue siendo
  // la misma apertura, aun expresada con otra zona horaria.
  const result = await confirm('pos-1', '2026-02-08T02:30:00.123456Z');
  assert.deepEqual(result, {id:1});
  await db.exec('reset role');
  assert.equal(await value("count(*)::int from public.sales"), 1);
  assert.equal(await value(`(s.sale->>'created_at')::timestamptz = op.created_at
    from public.sales s join private.rebu_operations op on (op.result->>'id')::int = s.id
    where op.operation_key = 'pos-1'`), true);
  assert.equal(await value("sale->>'user_name' from public.sales"), 'Operador');
  assert.equal(await value(`pos_register_opened_at = $1 and pos_captured_at = $2
    from private.rebu_operations where operation_key = 'pos-1'`, [opened, captured]), true);
  await db.exec(shift);
  await db.exec('set role authenticated');
  const legacy = await value("public.register_sale_transaction($1::jsonb, '[]', '{}', '[]', 'legacy-1')", [sale]);
  await db.exec('reset role; update public.register_state set is_open = false, opened_at = null; set role authenticated');
  await changed(confirm('closed'));
  assert.deepEqual(await confirm('pos-1'), { ...result, _duplicate: true });
  assert.deepEqual(await confirm('legacy-1', null, null), { ...legacy, _duplicate: true });
  await db.exec(`reset role; update public.register_state set is_open=true, opened_at = now(); set role authenticated`);
  await changed(confirm('shift-changed'));
  assert.deepEqual(await confirm('pos-1'), { ...result, _duplicate: true });
  await login(otherUser);
  await assert.rejects(confirm('pos-1'), {code:'42501'});
  await login(userId);
  await db.exec('reset role; delete from public.register_state; set role authenticated');
  await changed(confirm('shift-unknown'));
  await db.exec('reset role');
  assert.equal(await value('count(*)::int from public.sales'), 2);
  assert.equal(await value('count(*)::int from private.rebu_operations'), 2);
});
