import { getExpenseCashAmount } from './expensePayments.js';
import { getOrderPaymentHistorySummary, getPaymentMethodTotals } from './paymentBreakdown.js';
import { parseClockValue, parseDateValue } from './dateParsing.js';

const money = value => Math.round(Number(value) * 100) / 100;
const inArgentina = (day, time) => {
  const clock = parseClockValue(time);
  if (!clock) return null;
  const hhmmss = [clock.hour, clock.minute, clock.second].map(n => String(n).padStart(2, '0')).join(':');
  return parseDateValue(day + 'T' + hhmmss + '-03:00');
};

// El horario de cierre se elige en hora argentina, aunque la PC use UTC.
// A las 22 de Argentina el calendario UTC ya está en el día siguiente.
export function getScheduledRegisterCloseAt(closingTime, openedAt = null, now = new Date()) {
  const base = new Date(openedAt || now);
  if (!Number.isFinite(base.getTime())) return null;
  const localDay = new Date(base.getTime() - 3 * 3600000).toISOString().slice(0, 10);
  const scheduled = inArgentina(localDay, closingTime);
  if (!scheduled) return null;
  if (openedAt && scheduled <= base) scheduled.setUTCDate(scheduled.getUTCDate() + 1);
  return scheduled;
}

// Usar el instante original. Las fechas sin zona de registros antiguos están
// expresadas en la hora de Argentina, no en la zona configurada en esta PC.
export const parseRegisterDate = (record) => {
  for (const raw of [record?.createdAt, record?.created_at]) {
    const value = typeof raw === 'string' ? raw.trim() : raw;
    const timestamp = typeof value === 'string' && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(value)
      ? value + '-03:00' : value;
    if (typeof timestamp === 'string' && !/^\d{4}-\d\d-\d\d[T ]/.test(timestamp)) continue;
    const parsed = parseDateValue(timestamp);
    if (parsed) return parsed;
  }
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(String(record?.date || '').trim());
  if (!parts) return null;
  const [, day, month, year] = parts;
  return inArgentina([year.length === 2 ? '20' + year : year, month.padStart(2, '0'), day.padStart(2, '0')].join('-'), record.time);
};
export const getTransactionPaymentTotals = (tx) =>
  getPaymentMethodTotals(
    tx?.paymentBreakdown,
    tx?.primaryPaymentMethod || tx?.payment,
    tx?.installments,
    tx?.cashReceived,
    tx?.cashChange,
    tx?.total,
  );

const add = (totals, methods, sign = 1) => {
  for (const [method, amount] of Object.entries(methods)) {
    const value = money((totals[method] || 0) + sign * Number(amount));
    if (value === 0) delete totals[method];
    else totals[method] = value;
  }
};

// En la demo cada actualización sustituye la distribución anterior. En la
// nube el disparador de orders registra esta diferencia dentro del mismo pago.
function orderBalances(row) {
  if (!row || row.is_active === false || !Number(row.paid_total)
    || /test/i.test(row.customer_name)
    || (Array.isArray(row.items_snapshot) && row.items_snapshot.some(item => /test/i.test(item?.title || item?.product_title)))) return {};
  const { paymentBreakdown } = getOrderPaymentHistorySummary(
    row.payment_breakdown, row.payment_method, row.installments, row.paid_total,
  );
  return getPaymentMethodTotals(paymentBreakdown, row.payment_method, row.installments, 0, 0, row.paid_total);
}

export function applyOrderMovement(methods, before, after, isOpen = true) {
  if (!isOpen) {
    const delta = applyOrderMovement({}, before, after);
    if (Object.keys(delta).length) throw new Error('Abrí la caja antes de cobrar o devolver un pago de pedido.');
    return methods;
  }
  const totals = { ...methods };
  add(totals, orderBalances(before), -1);
  add(totals, orderBalances(after));
  return totals;
}

// PostgreSQL distingue cobros separados por microsegundos. Date trunca la
// fracción después del tercer decimal, incluso al comparar con la apertura.
function microsecondRemainder(value) {
  const fraction = typeof value === 'string' && /[T ]\d\d:\d\d:\d\d\.\d{3}(\d{1,3})/.exec(value);
  return fraction ? Number(fraction[1].padEnd(3, '0')) : 0;
}

export function getRegisterCycle(transactions, expenses, registerOpenedAt, { orderMethods, closedAt } = {}) {
  const start = registerOpenedAt && new Date(registerOpenedAt);
  const end = closedAt && new Date(closedAt);
  const belongs = row => {
    if (!row || row.isTest) return false;
    if (!start && !end) return true;
    const date = parseRegisterDate(row);
    if (!date || (start && !(date >= start)) || (end && !(date <= end))) return false;
    if (start && date.getTime() === start.getTime() &&
        microsecondRemainder(row.createdAt || row.created_at) < microsecondRemainder(registerOpenedAt)) return false;
    return true;
  };
  const cycleTransactions = (transactions || []).filter(tx =>
    belongs(tx) && tx.status !== 'voided' && tx.status !== 'deleted');
  const cycleExpenses = (expenses || []).filter(belongs);
  const paymentMethodsSummary = { ...orderMethods };
  let totalSales = 0;
  for (const tx of cycleTransactions) {
    totalSales = money(totalSales + Number(tx.total || 0));
    // La venta de un pedido figura completa una sola vez en facturación.
    // Su efectivo ya entró por los movimientos de la seña y de cada abono.
    if (orderMethods != null && (tx.orderId || tx.order_id || tx.hasOrderPaymentEntry)) continue;
    add(paymentMethodsSummary, getTransactionPaymentTotals(tx));
  }
  const summary = {
    salesCount: cycleTransactions.length, totalSales,
    totalExpenses: money(cycleExpenses.reduce((sum, item) => sum + Number(item.amount || 0), 0)),
    cashExpenses: money(cycleExpenses.reduce((sum, item) => sum + getExpenseCashAmount(item), 0)),
    paymentMethodsSummary, cashSales: Number(paymentMethodsSummary.Efectivo || 0),
  };
  return { cycleTransactions, cycleExpenses, summary };
}

export function getRegisterPreview(...args) {
  return getRegisterCycle(...args).summary;
}

export async function fetchRegisterPayments(supabase, registerOpenedAt) {
  if (!registerOpenedAt) throw new Error('Falta identificar la apertura de esta caja.');
  const { data, error } = await supabase.rpc('register_order_payments', { p_expected_opened_at: registerOpenedAt });
  if (error) throw error;
  if (!data || typeof data !== 'object' || Array.isArray(data)
    || Object.values(data).some(amount => !Number.isFinite(amount))) {
    throw new Error('No se pudieron verificar los abonos del turno.');
  }
  return data;
}
