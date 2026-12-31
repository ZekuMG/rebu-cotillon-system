import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { getRegisterPreview } from '../src/utils/registerPreview.js';

const load = name => readFileSync(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8');
const original = load('20261020020000_cerrar_anon_sobre_las_tablas_de_la_caja');
const migration = load('20261224152000_register_order_movements');
const order = '00000000-0000-4000-8000-000000000012';
const line = (amount, method = 'Efectivo') => ({ method, amount });
const payments = (...lines) => JSON.stringify(lines.map((l, index) => ({ id: 'p' + index, lines: [l] })));

const registerTest = (name, run) => test(name, async () => {
  const db = new PGlite();
  const query = async (sql, values = []) => (await db.query(sql, values)).rows[0];
  try {
    await db.exec(`
      create schema private;
      create role anon;
      create role authenticated;
      create table public.register_state(id int primary key, is_open boolean, opening_balance numeric, opened_at timestamptz, closing_time text, last_updated_by text);
      insert into public.register_state values(1,false,0,null,'21:00',null);
      create table public.cash_closures(
        id bigserial primary key, created_at timestamptz default now(), date text, open_time text, close_time text, user_id text,
        user_role text, user_name text, type text, opening_balance numeric,total_sales numeric,final_balance numeric,
        total_cost numeric,total_expenses numeric,net_profit numeric,sales_count integer,average_ticket numeric,
        payment_methods_summary jsonb,items_sold_list jsonb,new_clients_list jsonb,expenses_snapshot jsonb,transactions_snapshot jsonb);
      create table public.orders(id uuid primary key, paid_total numeric, payment_breakdown jsonb, payment_method text, is_active boolean default true, customer_name text, items_snapshot jsonb);
      create table public.sales(id bigint primary key, total numeric, payment_method text, payment_breakdown jsonb, order_id uuid, status text default 'completed', created_at timestamptz default clock_timestamp(), user_name text, client_id bigint);
      create table public.sale_items(sale_id bigint, product_title text);
      create table public.clients(id bigint, name text);
      create table public.expenses(id bigint primary key, amount numeric, payment_method text, payment_breakdown jsonb, created_at timestamptz default clock_timestamp(), description text, category text);
      create function private.current_rebu_transaction_actor() returns jsonb language sql as $$ select '{"display_name":"Caja"}'::jsonb $$;
      create function private.rebu_actor_can(jsonb,text) returns boolean language sql as $$ select true $$;
      create function public.save_order_with_points_once(text,text,uuid,jsonb,bigint,jsonb) returns jsonb language sql as $$
        insert into public.orders(id,paid_total,payment_breakdown,items_snapshot)
        values($3,400,$4,'[{"isTest":false,"title":"Globos"}]') returning jsonb_build_object('id',id)
      $$;
      create function public.save_product_deposit_once(text,text,uuid,jsonb,bigint,jsonb) returns jsonb language sql as $$
        select public.save_order_with_points_once($1,$2,$3,$4,$5,$6)
      $$;
    `);
    await db.exec(original.slice(original.indexOf('create or replace function public.close_register_once('),
      original.indexOf('-- Las tablas de datos no aceptan anon')));
    await db.exec(migration);
    let start;
    const open = async () => {
      start = (await query(`update register_state set is_open=true,opening_balance=100 where id=1 returning opened_at::text as start`)).start;
      return start;
    };
    const orderMethods = async () => (await query('select public.register_order_payments($1) as methods',[start])).methods;
    const report = async (sales = [], expenses = []) => {
      const totals = getRegisterPreview(sales, expenses, null, { orderMethods: await orderMethods() });
      return { type:'Manual', total_sales:totals.totalSales, sales_count:totals.salesCount,
        total_expenses:totals.totalExpenses, final_balance:100+totals.cashSales-totals.cashExpenses,
        opening_balance:100, total_cost:0, payment_methods_summary:totals.paymentMethodsSummary,
        transactions_snapshot:sales, expenses_snapshot:expenses };
    };
    const close = async (payload, save = true, origin = start) =>
      (await query('select public.close_register_verified($1,$2,$3,$4) as result',[origin,JSON.stringify(payload),save,'Caja'])).result.status;
    await run({ db, query, open, orderMethods, report, close });
  } finally { await db.close(); }
});

registerTest('cierres verificados en PostgreSQL aislado con señas, saldos, gastos y otra caja',
  async ({ db, query, open, orderMethods, report, close }) => {
    const save = (opening, product = false) => query(
      "select public.save_order_for_shift($1,$2,'op','create',$3,$4,null,'{}') as result",
      [opening,product,order,payments(line(400))]);
    await assert.rejects(save(null), e => e.code==='PT409');
    await assert.rejects(query('insert into orders(id,paid_total) values($1,400)',[order]), /Abrí la caja/);
    const start = await open();
    const stale = await report();
    await assert.rejects(save('2026-12-01T10:00:00Z'), e => e.code==='PT409');
    await assert.rejects(save(null,true), e => e.code==='PT409');
    assert.equal((await save(start,true)).result.id,order);
    await assert.rejects(query('update orders set paid_total=650'), e => e.code==='22023');
    await query("update orders set items_snapshot='[]'");
    assert.deepEqual(await orderMethods(), { Efectivo:400 });
    assert.equal(await close(stale), 'movements_changed');
    assert.equal(await close(await report()), 'closed');
    await assert.rejects(query('update orders set paid_total=0'), /Abrí la caja/);
    assert.equal(await close(stale), 'already_closed');
    await open();
    assert.equal(await close(stale,true,start),'cycle_changed');
    await query('update register_state set opened_at=clock_timestamp() where id=1');
    assert.deepEqual(await orderMethods(), {});
    await query('update orders set paid_total=1000,payment_breakdown=$1',[payments(line(400),line(600))]);
    await query('insert into sales(id,total,order_id,payment_method) values(1,1000,$1,$2)',[order,'Efectivo']);
    const sales = [{ id:1, total:1000, orderId:order, payment:'Efectivo' }];
    await query('update sales set order_id=null,payment_breakdown=$1 where id=1',
      [JSON.stringify([{entryId:'p0',amount:400,method:'Efectivo'},{entryId:'p1',amount:600,method:'Efectivo'}])]);
    sales[0] = { id:1, total:1000, hasOrderPaymentEntry:true, payment:'Efectivo' };
    const beforeExpense = await report(sales);
    assert.equal(beforeExpense.final_balance,700);
    await query('insert into expenses(id,amount,payment_breakdown) values(2,90,$1)',[JSON.stringify([line(50),line(40,'Debito')])]);
    assert.equal(await close(beforeExpense,false),'movements_changed');
    const expenses = [{id:2, amount:90,paymentBreakdown:[line(50),line(40,'Debito')]}];
    const beforeSale = await report(sales,expenses);
    assert.equal(beforeSale.final_balance,650);
    const split = [line(60), {method:'Credito', amount:100, chargedAmount:110}];
    await query('insert into sales(id,total,payment_breakdown) values(3,170,$1)',[JSON.stringify(split)]);
    assert.equal(await close(beforeSale),'movements_changed');
    sales.push({id:3,total:170,paymentBreakdown:split});
    const final = await report(sales,expenses);
    assert.equal(await close({...final,final_balance:1}), 'movements_changed');
    assert.equal(await close({...final,transactions_snapshot:[sales[0],sales[0]]}), 'movements_changed');
    await db.exec(`insert into sales(id,total,status) values (4,5,'deleted'),(5,42,'voided');
      insert into expenses(id,amount,category) values(6,999,'TEST');
      insert into sales(id,total) values(7,222); insert into sale_items values(7,'test');
      set role authenticated;`);
    assert.equal(await close(final), 'closed');
    await db.exec('reset role');
    const results = (await db.query('select total_sales::int sales,final_balance::int balance from cash_closures order by id')).rows;
    assert.deepEqual(results,[{sales:0,balance:500},{sales:1170,balance:710}]);
    await open();
    await query('update orders set paid_total=400,payment_breakdown=$1',[payments(line(400))]);
    assert.deepEqual(await orderMethods(), { Efectivo:-600 });
    await query('update orders set paid_total=0,payment_breakdown=$1',['[]']);
    assert.deepEqual(await orderMethods(),{Efectivo:-1000});
    const refund = await report();
    assert.equal(await close(refund,false),'closed');
    await query('update orders set customer_name=$1',['Solo edición']);
    assert.equal((await query('select count(*)::int as n from cash_closures')).n,2);
    await db.exec('set role anon');
    await assert.rejects(close(refund), e => e.code==='42501');
    await db.exec('reset role;set role authenticated');
    await assert.rejects(query('select * from private.register_order_movements'),e=>e.code==='42501');
    await assert.rejects(query('select private.close_register_once(null,null,false,null)'),e=>e.code==='42501');
  });

registerTest('un cierre que omite dos gastos conserva el turno y el reintento completo guarda un solo informe',
  async ({ db, query, open, report, close }) => {
    const start = await open();
    await db.exec(`
      insert into sales(id,total,payment_method) select id,100,'Efectivo' from generate_series(1,53) id;
      insert into expenses(id,amount,payment_method) values (1,40,'Efectivo'),(2,20,'Debito');
    `);
    const readMovements = () => query(`
      select
        (select jsonb_agg(jsonb_build_object('id',id,'total',total,'payment',payment_method) order by id) from sales) sales,
        (select jsonb_agg(jsonb_build_object('id',id,'amount',amount,'paymentMethod',payment_method) order by id) from expenses) expenses
    `);
    const originalRows = await readMovements();
    assert.equal(originalRows.sales.length, 53);
    assert.equal(originalRows.expenses.length, 2);

    // Una carga de Dashboard omitió los gastos y reemplazó los ya leídos por [].
    assert.equal(await close(await report(originalRows.sales, [])), 'movements_changed');
    assert.deepEqual(await query(`
      select is_open, opened_at::text as start, (select count(*)::int from cash_closures) as reports
      from register_state where id=1
    `), { is_open: true, start, reports: 0 });
    const refreshed = await readMovements();
    assert.deepEqual(refreshed, originalRows);

    const complete = await report(refreshed.sales, refreshed.expenses);
    assert.equal(await close(complete), 'closed');
    assert.equal(await close(complete), 'already_closed');
    assert.equal((await query('select is_open from register_state where id=1')).is_open, false);
    assert.deepEqual(await readMovements(), originalRows);
    const { rows } = await db.query(`
      select sales_count, total_sales::int, total_expenses::int, final_balance::int,
             transactions_snapshot, expenses_snapshot from cash_closures
    `);
    assert.deepEqual(rows, [{
      sales_count: 53, total_sales: 5300, total_expenses: 60, final_balance: 5360,
      transactions_snapshot: originalRows.sales, expenses_snapshot: originalRows.expenses,
    }]);
  });
