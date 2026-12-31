import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOrderMovement, getRegisterPreview, getScheduledRegisterCloseAt, parseRegisterDate } from '../src/utils/registerPreview.js';
import { orderActionMovesMoney } from '../src/utils/offlineActionCatalog.js';

test('el resumen de caja incluye la apertura y separa el efectivo de pagos y gastos combinados', () => {
  const start = new Date('2026-12-15T10:00:00-03:00');
  const before = new Date(start.getTime() - 1).toISOString();
  const sale = { date: '15/12/26', time: '10:00:00', total: 300, payment: 'Efectivo' };
  const split = [{ method: 'Efectivo', amount: 70 }, { method: 'Debito', amount: 180 }];
  const transactions = [
    sale, { created_at: start.toISOString(), total: 250, paymentBreakdown: split },
    { ...sale, status: 'voided' }, { ...sale, status: 'deleted' }, { ...sale, isTest: true },
    { total: 1000, created_at: before }, { total: 250, created_at: 'fecha inválida' },
  ];
  const expenses = [
    { amount: 250, payment_breakdown: split, createdAt: start.toISOString() },
    { amount: 25, created_at: before }, { amount: 100, isTest: true, created_at: start.toISOString() },
  ];
  assert.deepEqual(getRegisterPreview(transactions, expenses, start.toISOString()), {
    salesCount: 2, totalSales: 550, totalExpenses: 250, cashSales: 370, cashExpenses: 70,
    paymentMethodsSummary: { Efectivo: 370, 'Débito': 180 },
  });
  assert.equal(parseRegisterDate(sale).getTime(), start.getTime());
});

test('distingue movimientos a ambos lados de una apertura dentro del mismo milisegundo', () => {
  const at = micro => '2026-12-22T12:00:00.003' + micro + 'Z';
  const result = getRegisterPreview(
    [{total:1,createdAt:at('003')},{total:2,createdAt:at('004')}],
    [{amount:5,created_at:at('002')},{amount:7,created_at:at('008')}],at('004'));
  assert.equal(result.totalSales,2);
  assert.equal(result.totalExpenses,7);
});

test('la apertura y los pagos se comparan por instante aunque cambie la zona de la PC', () => {
  const tz = process.env.TZ;
  try {
    const open = '2026-12-22T12:00:00.000Z';
    const closedAt = '2026-12-22T13:00:00.000Z';
    for (const zone of ['UTC','America/Argentina/Buenos_Aires','Asia/Tokyo','America/Los_Angeles']) {
      process.env.TZ = zone;
      assert.equal(getScheduledRegisterCloseAt('21:00', open).toISOString(),'2026-12-23T00:00:00.000Z');
      const night = '2026-12-23T01:30:00Z';
      assert.equal(getScheduledRegisterCloseAt('23:00:00',night).toISOString(),'2026-12-23T02:00:00.000Z');
      assert.equal(getScheduledRegisterCloseAt('02:00',night).toISOString(),'2026-12-23T05:00:00.000Z');
      assert.equal(getScheduledRegisterCloseAt('24:30',night),null);
      const legacy = { date:'22/12/26', time:'9:30 a. m.' };
      const sale = { ...legacy, createdAt:'2026-12-22T12:30:00.000123Z', total:1000 };
      const expense = { ...legacy, date:'01/12/26', amount:75, created_at:'2026-12-22T12:31:00Z' };
      const next = { ...sale, createdAt:'2026-12-22T13:01:00.000Z' };
      const summary = getRegisterPreview([sale,next],[expense],open,{closedAt});
      assert.equal(summary.cashSales,1000);
      assert.equal(summary.cashExpenses,75);
      assert.equal(parseRegisterDate(legacy).toISOString(),'2026-12-22T12:30:00.000Z');
      assert.equal(parseRegisterDate({ ...sale, createdAt:'2026-12-22T09:30:00' }).toISOString(),'2026-12-22T12:30:00.000Z');
      assert.equal(parseRegisterDate({ date:'30/02/26', time:'09:00' }),null);
    }
  } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});

test('un pedido factura una sola vez y cada turno registra sus propios cobros', () => {
  const cash = amount => ({ method:'Efectivo', amount });
  const deposit = {paid_total:400, payment_breakdown:[{lines:[cash(400)]}]};
  const paid = {paid_total:1000, payment_breakdown:[...deposit.payment_breakdown,{lines:[cash(600)]}]};
  const first = applyOrderMovement({},null,deposit);
  const sale = {orderId:'a', total:1000, paymentBreakdown:[cash(400),cash(600)]};
  const day1 = getRegisterPreview([],[],null,{orderMethods:first});
  assert.deepEqual([day1.totalSales,day1.salesCount,day1.cashSales],[0,0,400]);
  const day2 = getRegisterPreview([sale],[],null,{orderMethods:applyOrderMovement({},deposit,paid)});
  assert.deepEqual([day2.totalSales,day2.salesCount,day2.cashSales],[1000,1,600]);
  assert.equal(getRegisterPreview([sale],[],null,{orderMethods:applyOrderMovement(first,deposit,paid)}).cashSales,1000);
  assert.deepEqual(applyOrderMovement({},paid,deposit),{Efectivo:-600});
  assert.deepEqual(applyOrderMovement({},deposit,{paid_total:0}),{Efectivo:-400});
  assert.deepEqual(applyOrderMovement(first,deposit,{...deposit,is_active:false}),{});
});

test('corregir o devolver señas distingue efectivo de tarjetas y no agrega un recargo', () => {
  const mixed = {paid_total:400,payment_breakdown:[{lines:[{amount:100,method:'Efectivo'},{amount:300,method:'Credito'}]}]};
  const prior = {paid_total:400,payment_method:'Efectivo'};
  assert.deepEqual(applyOrderMovement({},prior,mixed),{Efectivo:-300,'Crédito':300});
  assert.deepEqual(applyOrderMovement({},mixed,null),{Efectivo:-100,'Crédito':-300});
  assert.deepEqual(applyOrderMovement({},mixed,mixed),{});
});

test('caja cerrada permite editar un pedido sin movimiento, pero no recibir ni devolver una seña', () => {
  const deposit = { paid_total:400, payment_method:'Efectivo', items_snapshot:[{isTest:false,title:'Globos'}] };
  assert.throws(() => applyOrderMovement({},null,deposit,false), /Abrí la caja/);
  assert.throws(() => applyOrderMovement({},deposit,null,false), /Abrí la caja/);
  assert.deepEqual(applyOrderMovement({},deposit,{...deposit,customer_name:'Otro'},false),{});
  const order = {paidTotal:400,depositAmount:400};
  assert.equal(orderActionMovesMoney('handleCancelOrder',[order,{keepDeposit:true}]),false);
  assert.equal(orderActionMovesMoney('handleCancelOrder',[order,{keepDeposit:false}]),true);
  assert.equal(orderActionMovesMoney('handleConvertBudgetToOrder',[{}, {depositPayment:{amount:250}}]),true);
  assert.equal(orderActionMovesMoney('handleConvertBudgetToOrder',[{}, {}]),false);
  assert.equal(orderActionMovesMoney('handleRegisterOrderPayment',[order]),true);
  assert.equal(orderActionMovesMoney('handleDeleteOrder',[order]),true);
  assert.equal(orderActionMovesMoney('handleMarkOrderRetired',[order]),false);
});

test('sin fecha de apertura conserva las operaciones antiguas y excluye pruebas', () => {
  assert.deepEqual(getRegisterPreview([{ total: 20, payment: 'Debito' }, { total: 300, isTest: true }],
    [{ amount: 5 }, { amount: 500, isTest: true }], null), {
    salesCount: 1, totalSales: 20, totalExpenses: 5, cashSales: 0, cashExpenses: 5,
    paymentMethodsSummary: { 'Débito': 20 },
  });
});
