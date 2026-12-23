// Business scenarios against PostgreSQL, always rolled back. --apply installs
// only the migration chain after the complete transaction test has passed.
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { parse } from 'dotenv';
import { Client } from 'pg';

const env = parse(readFileSync('.env'));
const db = new Client({ host: env.SUPABASE_DB_HOST, port: Number(env.SUPABASE_DB_PORT || 5432), database: env.SUPABASE_DB_NAME || 'postgres', user: env.SUPABASE_DB_USER, password: env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
const migrations = readdirSync('supabase/migrations')
  .filter((f) => /_(rebu_mobile_purchases|rebu_purchase_photo_cleanup|rebu_purchase_http_conflicts)\.sql$/.test(f)).sort()
  .map((file) => ({ file, version: file.split('_')[0], name: file.replace(/^\d+_|\.sql$/g, ''),
    source: readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/^begin;\s*/i, '').replace(/commit;\s*$/i, '') }));
let checks = 0;
let actors, boardId, state, currentActor;
const item = (id, quantity = 2) => ({ id, title: 'Producto de prueba x12', code: id.slice(3), quantity, price: 123450, pack_size: 12, presentation: 'Paquete x12', image_url: '' });
async function as(name, role = 'authenticated') {
  currentActor = actors[name];
  await db.query('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [actors[name]]);
  await db.query(`set local role ${role}`);
}
async function act(action, payload, operationId = randomUUID()) {
  payload = { ...payload, actor_auth_id: currentActor };
  const result = (await db.query('select public.rebu_purchase_act($1,$2,$3,$4) as value', [operationId, boardId, action, payload])).rows[0].value;
  state = result.board;
  return result;
}
async function denied(fn, expected) {
  await db.query('savepoint denied'); let code;
  try { await fn(); } catch (error) { code = error.code; }
  await db.query('rollback to savepoint denied');
  assert.equal(code, expected); checks++;
}
function check(value, expected) { assert.deepEqual(value, expected); checks++; }
let time = Date.now() - 10000;
async function snapshot(items) { time += 1000; return act('source_snapshot', { verified_cart: true, captured_at: new Date(time).toISOString(), items }); }
try {
  await db.connect();
  const installed = new Set((await db.query('select version from supabase_migrations.schema_migrations where version=any($1::text[])', [migrations.map((m) => m.version)])).rows.map((r) => r.version));
  const missing = migrations.filter((m) => !installed.has(m.version));
  await db.query('begin');
  for (const migration of missing) await db.query(migration.source);
  const users = (await db.query('select id,display_name,auth_user_id from public.app_users where is_active is true and auth_user_id is not null')).rows;
  actors = Object.fromEntries(users.map((u) => [u.display_name, u.auth_user_id]));
  assert.ok(actors.Ramiro && actors.Sol && actors.ANA);
  boardId = (await db.query('insert into private.rebu_purchase_boards(source_key) values($1) returning id', [`qa:transaction:${randomUUID()}`])).rows[0].id;
  await as('Ramiro', 'anon');
  await denied(() => db.query('select public.rebu_purchase_state()'), '42501');
  await as('ANA');
  await denied(() => db.query('select * from private.rebu_purchase_boards'), '42501');
  await denied(() => act('source_snapshot', { verified_cart: true, captured_at: new Date().toISOString(), items: [] }), '42501');
  await denied(() => act('plan', { item_id: 'ca:1', expected_plan_version: 0, item: item('ca:1') }), '42501');
  await denied(() => act('start', {}), '42501');
  await as('Sol');
  await snapshot([item('ca:1'), item('ca:2', 3)]);
  check(state.items['ca:1'].quantity, 2);
  check(state.items['ca:1'].pack_size, 12);
  await snapshot([item('ca:1'), item('ca:2', 3)]);
  check(state.items['ca:1'].plan_version, 1);
  await as('Ramiro');
  await act('start', { expected_revision: state.revision });
  const trip = state.trip_id;
  const progress = { item_id: 'ca:1', trip_id: trip, expected_progress_version: 0, progress: { quantity: 1, price: 120000, status: 'partial', note: 'Un paquete' } };
  const op = randomUUID();
  await act('progress', progress, op);
  check(state.items['ca:1'].progress.quantity, 1);
  const revision = state.revision;
  check((await act('progress', progress, op)).replayed, true);
  check(state.revision, revision);
  await denied(() => act('progress', { ...progress, progress: { ...progress.progress, quantity: 2 } }, op), '22023');
  await denied(() => act('progress', progress), 'PT409');
  await denied(() => act('progress', { ...progress, trip_id: randomUUID(), expected_progress_version: 1 }), 'PT409');
  await as('Sol');
  await denied(() => act('progress', { ...progress, expected_progress_version: 1 }), '42501');
  await snapshot([item('ca:1', 4), item('ca:2', 3)]);
  check(state.items['ca:1'].quantity, 2);
  check(Object.keys(state.proposals).length, 1);
  const sourceProposal = Object.keys(state.proposals)[0];
  await act('plan', { item_id: 'ca:1', trip_id: trip, expected_plan_version: 1, item: item('ca:1', 5) });
  check(Object.keys(state.proposals).length, 2);
  await denied(() => act('decide', { trip_id: trip, proposal_id: sourceProposal, accept: true, expected_plan_version: 1 }), '42501');
  await as('Ramiro');
  await act('decide', { trip_id: trip, proposal_id: sourceProposal, accept: true, expected_plan_version: 1 });
  check(state.items['ca:1'].quantity, 4);
  check(state.items['ca:1'].progress.quantity, 1);
  const appProposal = Object.keys(state.proposals)[0];
  await denied(() => act('decide', { trip_id: trip, proposal_id: appProposal, accept: true, expected_plan_version: 1 }), 'PT409');
  await act('decide', { trip_id: trip, proposal_id: appProposal, accept: false });
  await as('Sol');
  await snapshot([item('ca:2', 3)]);
  const remove = Object.keys(state.proposals)[0];
  await as('Ramiro');
  await act('decide', { trip_id: trip, proposal_id: remove, accept: true, expected_plan_version: 2 });
  check(state.items['ca:1'].removed, true);
  check(state.items['ca:1'].progress.quantity, 1);
  await as('Sol');
  const manualId = `manual:${randomUUID()}`;
  await act('plan', { item_id: manualId, trip_id: trip, expected_plan_version: 0, item: { ...item(manualId), replaces_id: 'ca:1' } });
  await snapshot([item('ca:2', 3)]);
  check(Object.keys(state.proposals).length, 1);
  await as('Ramiro');
  await denied(() => act('finish', { trip_id: trip, expected_revision: state.revision, paid_total: 120000, carry_ids: ['ca:2'] }), 'PT409');
  await act('decide', { trip_id: trip, proposal_id: Object.keys(state.proposals)[0], accept: true, expected_plan_version: 0 });
  check(state.items[manualId].replaces_id, 'ca:1');
  const ownManual = `manual:${randomUUID()}`;
  await act('plan', { item_id: ownManual, trip_id: trip, expected_plan_version: 0, item: item(ownManual), accept_own: true });
  check(state.items[ownManual].quantity, 2);
  check(Object.keys(state.proposals).length, 0);
  await act('progress', { trip_id: trip, item_id: ownManual, expected_progress_version: 0, progress: { quantity: 2, price: 10000, status: 'bought', note: 'Agregado sin señal' } });
  check(state.items[ownManual].progress.quantity, 2);
  await denied(() => act('progress', { trip_id: trip, item_id: ownManual, expected_progress_version: 1, progress: { price: 1, status: 'bought' } }), '22023');
  await denied(() => db.query('select public.rebu_purchase_act($1,$2,$3,$4)', [randomUUID(), boardId, 'request_refresh', { actor_auth_id: actors.Sol }]), '42501');
  await act('progress', { trip_id: trip, item_id: 'ca:2', expected_progress_version: 0, progress: { quantity: 1, status: 'partial', price: 123450, note: '' } });
  const finish = await act('finish', { trip_id: trip, expected_revision: state.revision, paid_total: 250000, carry_ids: ['ca:2'], note: 'Total del comprobante' });
  check(state.status, 'draft');
  check(state.items['ca:2'].quantity, 2);
  check(Object.keys(state.items).length, 1);
  const history = (await db.query('select public.rebu_purchase_history($1,null) as value', [finish.operation.history_id])).rows[0].value;
  check(history.items['ca:1'].progress.quantity, 1);
  check(history.paid_total, 250000);
  check(history.items[manualId].replaces_id, 'ca:1');
  check((await db.query('select jsonb_array_length(public.rebu_purchase_history()) as count')).rows[0].count > 0, true);
  await as('Sol');
  await snapshot([item('ca:2', 3)]);
  check(state.items['ca:2'].quantity, 2); // unchanged origin must not repeat an old trip
  await snapshot([item('ca:2', 1)]);
  check(state.items['ca:2'].quantity, 2); // a new snapshot cannot silently lose carried quantities
  await snapshot([item('ca:2', 3)]);
  await as('Ramiro');
  await act('import_current', { expected_revision: state.revision });
  check(state.items['ca:2'].quantity, 3); // merge, never 2+3
  await act('start', { expected_revision: state.revision });
  await denied(() => act('progress', { trip_id: trip, item_id: 'ca:2', expected_progress_version: 0, progress: { quantity: 1, status: 'partial', price: null, note: '' } }), 'PT409');
  await denied(() => act('set_access', { user_id: users.find((u) => u.display_name === 'Ramiro').id, can_view: false }), '22023');
  await as('Sol');
  await denied(() => act('set_access', { user_id: users.find((u) => u.display_name === 'ANA').id, can_view: true, can_manage: true }), '42501');
  await db.query('reset role');
  const stockWrites = (await db.query("select coalesce(sum(n_tup_ins+n_tup_upd+n_tup_del),0)::integer as writes from pg_stat_xact_user_tables where relid='public.products'::regclass")).rows[0].writes;
  check(stockWrites, 0);
  check((await db.query("select count(*)::integer as leaks from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'rebu_purchase_%' and has_function_privilege('anon',p.oid,'execute')")).rows[0].leaks, 0);
  check((await db.query("select count(*)::integer as leaks from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relname like 'rebu_purchase_%' and c.relkind='r' and (not c.relrowsecurity or has_table_privilege('authenticated',c.oid,'select,insert,update,delete'))")).rows[0].leaks, 0);
  check((await db.query("select public from storage.buckets where id='rebu-purchase-photos'")).rows[0].public, false);
  await db.query('rollback');
  console.log(`PASS: ${checks} purchase checks; all synthetic lists, purchases, permissions and photos bucket rolled back.`);
  if (process.argv.includes('--apply') && missing.length) {
    await db.query('begin');
    for (const migration of missing) {
      await db.query(migration.source);
      await db.query('insert into supabase_migrations.schema_migrations(version,statements,name) values($1,$2,$3)', [migration.version, [migration.source], migration.name]);
    }
    await db.query('commit');
    console.log('Installed purchase endpoints and private photo bucket. Desktop data and stock unchanged.');
  }
} catch (error) {
  console.error(error.message, error.code, error.where || '');
  process.exitCode = 1;
} finally { await db.query('rollback').catch(() => {}); await db.end(); }
