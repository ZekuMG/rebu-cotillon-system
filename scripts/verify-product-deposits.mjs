// Exercise the real order/points/stock RPCs in a transaction that always rolls back.
// --apply installs only this additive migration after all scenarios pass.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { parse } from 'dotenv';
import { Client } from 'pg';

const env = parse(readFileSync('.env'));
const db = new Client({ host: env.SUPABASE_DB_HOST, port: Number(env.SUPABASE_DB_PORT || 5432), database: env.SUPABASE_DB_NAME || 'postgres', user: env.SUPABASE_DB_USER, password: env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
const filename = readdirSync('supabase/migrations').find((file) => file.endsWith('_product_deposits_reserved_stock.sql'));
const sql = readFileSync(`supabase/migrations/${filename}`, 'utf8');
let checks = 0;
const check = (actual, expected) => { assert.deepEqual(actual, expected); checks++; };
const key = () => `qa:deposit:${randomUUID()}`;
let product, member;
const items = (quantity = 1) => [{ id: `deposit-${product.id}`, product_id: product.id, title: product.title, quantity, unit_price: 1000, subtotal: quantity * 1000, product_type: 'quantity', _rebu_record_kind: 'product_deposit', _rebu_order_stock_policy: 'reserved_on_deposit' }];
const payment = (amount, entryType = 'deposit') => [{ id: randomUUID(), entryType, amount, createdAt: new Date().toISOString(), lines: [{ method: 'Efectivo', amount, cashReceived: amount }] }];
const call = async (action, order = null, payload = {}, operationKey = key(), version = order?.version) => (await db.query('select public.save_product_deposit_once($1,$2,$3,$4,$5) as value', [operationKey, action, order?.id || null, payload, version || null])).rows[0].value;
const create = (quantity = 1, deposit = 400, operationKey = key()) => call('create', null, { member_id: member.id, customer_name: 'QA producto señado', document_title: 'PRODUCTOS SEÑADOS', items_snapshot: items(quantity), total_amount: quantity * 1000, deposit_amount: deposit, paid_total: deposit, status: deposit === quantity * 1000 ? 'Pagado' : 'Señado', payment_breakdown: payment(deposit), is_active: true }, operationKey);
const stock = async () => Number((await db.query('select stock from public.products where id=$1', [product.id])).rows[0].stock);
const denied = async (fn, message) => {
  await db.query('savepoint rejected_action');
  let error;
  try { await fn(); } catch (caught) { error = caught; }
  await db.query('rollback to savepoint rejected_action');
  assert.ok(error, 'Expected the operation to be rejected');
  if (message) assert.match(error.message, message);
  checks++;
};

try {
  await db.connect();
  await db.query('begin');
  await db.query(sql);
  const actor = (await db.query("select auth_user_id from public.app_users where is_active is true and auth_user_id is not null and role in ('owner','admin') order by case when role='owner' then 0 else 1 end limit 1")).rows[0];
  assert.ok(actor, 'An existing administrator is required for rollback-only verification');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [actor.auth_user_id]);
  product = (await db.query("select id,title from public.products where coalesce(product_type,'quantity')='quantity' order by id limit 1")).rows[0];
  member = (await db.query('select id,points from public.clients where is_active is true order by id limit 1')).rows[0];
  assert.ok(product && member, 'A product and a member are required for transaction tests');
  await db.query('update public.products set stock=20 where id=$1', [product.id]);
  const initialPoints = Number(member.points || 0);
  await db.query('set local role authenticated');

  await db.query("select set_config('request.jwt.claim.sub','',true)");
  await denied(() => create(), /ingresá|sesión|operar/i);
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [actor.auth_user_id]);

  const createKey = key();
  let order = await create(2, 400, createKey);
  await denied(() => call('retire', order, { status: 'Retirado' }), /completá el pago/i);
  check(await stock(), 18);
  check(order.remaining_amount, 1600);
  check((await create(2, 400, createKey))._duplicate, true);
  check(await stock(), 18);
  order = await call('edit', order, { items_snapshot: items(3), total_amount: 3000 });
  check(await stock(), 17);
  const beforeRejected = await db.query('select count(*)::int as count from public.orders');
  await denied(() => create(30), /stock|insuficiente/i);
  check(await stock(), 17);
  check((await db.query('select count(*)::int as count from public.orders')).rows[0].count, beforeRejected.rows[0].count);
  await denied(() => call('edit', order, { items_snapshot: items(4), total_amount: 4000 }, key(), order.version - 1), /cambió/i);
  check(await stock(), 17);
  await denied(() => create(1, 0), /mayor a cero/i);
  await denied(() => call('edit', order, { member_id: null }), /socio/i);
  await denied(() => call('deposit', order, { deposit_amount: 0, paid_total: 0, payment_breakdown: [] }), /mayor a cero/i);

  const history = [...order.payment_breakdown, ...payment(600, 'payment')];
  order = await call('payment', order, { paid_total: 1000, payment_breakdown: history, status: 'Señado' });
  check(await stock(), 17);
  check(order.points_credited, 2);
  order = await call('payment', order, { paid_total: 3000, payment_breakdown: [...history, ...payment(2000, 'payment')], status: 'Pagado' });
  check(await stock(), 17);
  const sale = (await db.query('select public.register_order_sale_once($1,$2,$3,$4,$5) as value', [key(), order.id, { total: 3000, payment_method: 'Efectivo' }, JSON.stringify([{ product_id: product.id, product_title: product.title, quantity: 3, price: 1000, subtotal: 3000, product_type: 'quantity', cost: 0 }]), {}])).rows[0].value;
  check(await stock(), 17);
  order = await call('retire', order, { status: 'Retirado' });
  check(await stock(), 17);
  order = await call('delete', order, { is_active: false });
  check(await stock(), 20);
  check((await db.query('select status from public.sales where id=$1', [sale.id])).rows[0].status, 'voided');

  let cancelOrder = await create();
  check(await stock(), 19);
  const cancelKey = key();
  cancelOrder = await call('cancel_refund', cancelOrder, { status: 'Cancelado', paid_total: 0, deposit_amount: 0, payment_breakdown: [] }, cancelKey);
  check(await stock(), 20);
  check((await call('cancel_refund', cancelOrder, {}, cancelKey))._duplicate, true);
  check(await stock(), 20);
  await call('delete', cancelOrder, { is_active: false });
  check(await stock(), 20);

  let retained = await create(1, 500);
  retained = await call('cancel_keep_deposit', retained, { status: 'Cancelado' });
  check(await stock(), 20);
  check(retained.paid_total, 500);
  check(retained.points_credited, 1);
  retained = await call('delete', retained, { is_active: false });
  check(await stock(), 20);
  check(Number((await db.query('select points from public.clients where id=$1', [member.id])).rows[0].points), initialPoints);

  // A fully paid deposit still reserves exactly once, including recovery when
  // the final sale request has not yet completed.
  let fullyPaid = await create(1, 1000);
  check(await stock(), 19);
  fullyPaid = await call('cancel_refund', fullyPaid, { status: 'Cancelado', paid_total: 0, deposit_amount: 0, payment_breakdown: [] });
  check(await stock(), 20);
  const invalidTotal = { member_id: member.id, items_snapshot: items(), total_amount: 999, deposit_amount: 100, paid_total: 100 };
  await denied(() => call('create', null, invalidTotal), /total no coincide/i);
  await db.query('reset role');
  await db.query("update public.products set stock=500, product_type='weight' where id=$1", [product.id]);
  await db.query('set local role authenticated');
  const weightedItems = [{ ...items()[0], quantity: 250, product_type: 'weight', subtotal: 250 }];
  const weighted = await call('create', null, { member_id: member.id, items_snapshot: weightedItems, total_amount: 250, deposit_amount: 100, paid_total: 100, status: 'Señado' });
  check(await stock(), 250);
  await call('cancel_refund', weighted, { status: 'Cancelado', paid_total: 0, deposit_amount: 0, payment_breakdown: [] });
  check(await stock(), 500);

  await db.query('rollback');
  console.log(`PASS: ${checks} product-deposit checks. All business data rolled back.`);
  if (process.argv.includes('--apply')) {
    await db.query('begin');
    await db.query(sql);
    await db.query('insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,$3) on conflict(version) do nothing', [filename.split('_')[0], 'product_deposits_reserved_stock', [sql]]);
    await db.query('commit');
    console.log('Installed product-deposit migration; existing records unchanged.');
  }
} catch (error) {
  await db.query('rollback').catch(() => {});
  console.error(error.message, error.detail || '', error.where || '');
  process.exitCode = 1;
} finally { await db.end(); }
