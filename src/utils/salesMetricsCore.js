import { isTestRecord, isVentaLog } from './helpers';
import { applyDateClock, parseDateTimeValue, parseDateValue } from './dateParsing.js';
import { getExpenseHistoryDate } from './expenseDates';
import { normalizePaymentBreakdown } from './paymentBreakdown';
import { getExpensePaymentTotals } from './expensePayments';
import { isPosBagItem } from './posSaleExtras';

export const DAY_MS = 24 * 60 * 60 * 1000;

export const toNumber = (value) => Number(value) || 0;

const parseFiniteNumber = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const pickNumericField = (source = {}, fields = []) => {
  for (const field of fields) {
    const value = parseFiniteNumber(source?.[field]);
    if (value !== null) return { field, value };
  }
  return null;
};

export const startOfDay = (date) => {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
};

export const endOfDay = (date) => {
  const next = new Date(date);
  next.setHours(23, 59, 59, 999);
  return next;
};

export const normalizeText = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

export const parseMetricDate = parseDateValue;

export const formatDateKey = (date) => {
  if (!date) return 'sin-fecha';
  const d = startOfDay(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const formatShortDate = (date) =>
  date ? date.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) : '--/--';

export const getHourKey = (date) => String(date ? date.getHours() : 0).padStart(2, '0');

export const getHourLabel = (dateOrHour) => {
  const hour = typeof dateOrHour === 'number'
    ? dateOrHour
    : dateOrHour
      ? dateOrHour.getHours()
      : 0;
  return `${String(hour).padStart(2, '0')}:00`;
};

export const makeMetricsRange = (filters = {}) => {
  const now = new Date();
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);

  if (filters.preset === 'all') return { start: null, end: null, label: 'Todo el historial' };

  if (filters.preset === 'custom') {
    const startDate = parseMetricDate(filters.startDate);
    const endDate = parseMetricDate(filters.endDate);
    const start = startDate ? startOfDay(startDate) : null;
    const end = endDate ? endOfDay(endDate) : todayEnd;
    return {
      start: start && !Number.isNaN(start.getTime()) ? start : null,
      end: end && !Number.isNaN(end.getTime()) ? end : todayEnd,
      label: 'Rango personalizado',
    };
  }

  if (filters.preset === 'today') return { start: todayStart, end: todayEnd, label: 'Hoy' };
  if (filters.preset === '7d') return { start: startOfDay(new Date(todayStart.getTime() - 6 * DAY_MS)), end: todayEnd, label: 'Ultimos 7 dias' };
  if (filters.preset === '90d') return { start: startOfDay(new Date(todayStart.getTime() - 89 * DAY_MS)), end: todayEnd, label: 'Ultimos 90 dias' };
  if (filters.preset === 'year') return { start: new Date(now.getFullYear(), 0, 1), end: todayEnd, label: 'Anio actual' };

  return { start: startOfDay(new Date(todayStart.getTime() - 29 * DAY_MS)), end: todayEnd, label: 'Ultimos 30 dias' };
};

export const DASHBOARD_RANGE_MODES = Object.freeze({
  ROLLING: 'rolling',
  CALENDAR: 'calendar',
});

export const normalizeDashboardRangeMode = (value) => (
  value === DASHBOARD_RANGE_MODES.CALENDAR
    ? DASHBOARD_RANGE_MODES.CALENDAR
    : DASHBOARD_RANGE_MODES.ROLLING
);

const startOfCalendarWeek = (date) => {
  const start = startOfDay(date);
  const daysSinceMonday = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - daysSinceMonday);
  return start;
};

const formatDashboardRangeDate = (date, options) => (
  new Intl.DateTimeFormat('es-AR', options).format(date).replace(/\./g, '')
);

export const formatDashboardRangeLabel = (range) => {
  const start = range?.start;
  const end = range?.end;
  if (!start || !end) return '';

  const sameDay = start.getFullYear() === end.getFullYear()
    && start.getMonth() === end.getMonth()
    && start.getDate() === end.getDate();
  if (sameDay) {
    return formatDashboardRangeDate(end, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  const sameYear = start.getFullYear() === end.getFullYear();
  const sameMonth = sameYear && start.getMonth() === end.getMonth();
  const startOptions = sameMonth
    ? { day: 'numeric' }
    : sameYear
      ? { day: 'numeric', month: 'short' }
      : { day: 'numeric', month: 'short', year: 'numeric' };

  return `${formatDashboardRangeDate(start, startOptions)} al ${formatDashboardRangeDate(end, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })}`;
};

export const makeDashboardRange = (globalFilter = 'day', now = new Date(), rangeMode = DASHBOARD_RANGE_MODES.ROLLING) => {
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);
  const mode = normalizeDashboardRangeMode(rangeMode);

  let range;

  if (globalFilter === 'day') {
    range = { start: todayStart, end: todayEnd, label: 'Hoy', shortLabel: 'Hoy' };
  } else if (mode === DASHBOARD_RANGE_MODES.CALENDAR) {
    if (globalFilter === 'week') {
      range = { start: startOfCalendarWeek(now), end: todayEnd, label: 'Semana calendario', shortLabel: 'Semana actual' };
    } else if (globalFilter === 'month') {
      range = { start: new Date(now.getFullYear(), now.getMonth(), 1), end: todayEnd, label: 'Mes calendario', shortLabel: 'Mes actual' };
    } else {
      range = { start: new Date(now.getFullYear(), 0, 1), end: todayEnd, label: 'Año calendario', shortLabel: 'Año actual' };
    }
  } else if (globalFilter === 'week') {
    range = { start: startOfDay(new Date(todayStart.getTime() - 6 * DAY_MS)), end: todayEnd, label: 'Últimos 7 días', shortLabel: '7 días' };
  } else if (globalFilter === 'month') {
    range = { start: startOfDay(new Date(todayStart.getTime() - 29 * DAY_MS)), end: todayEnd, label: 'Últimos 30 días', shortLabel: '30 días' };
  } else {
    const annualStart = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    annualStart.setHours(0, 0, 0, 0);
    range = { start: annualStart, end: todayEnd, label: 'Últimos 12 meses', shortLabel: '12 meses' };
  }

  return {
    ...range,
    filter: globalFilter,
    mode,
    rangeLabel: formatDashboardRangeLabel(range),
  };
};

export const makePreviousRange = (range) => {
  if (!range.start || !range.end) return { start: null, end: null, label: 'Sin comparacion', isComparable: false };
  const duration = Math.max(DAY_MS, range.end.getTime() - range.start.getTime() + 1);
  return {
    start: new Date(range.start.getTime() - duration),
    end: new Date(range.start.getTime() - 1),
    label: 'Periodo anterior',
    isComparable: true,
  };
};

export const isDateInRange = (date, range) => {
  if (!date) return false;
  if (range.start && date < range.start) return false;
  if (range.end && date > range.end) return false;
  return true;
};

export const applyMetricClock = applyDateClock;

export const getTransactionDate = (tx) => {
  for (const value of [tx?.createdAt, tx?.created_at, tx?.sortDate, tx?.metricDate, tx?.activityDate, tx?.date]) {
    const date = parseDateTimeValue(value, tx?.time || tx?.timestamp);
    if (date) return date;
  }
  return null;
};

export const getRecordDate = (record) => {
  if (record?.expenseDate || record?.expense_date) return getExpenseHistoryDate(record);
  for (const value of [record?.metricDate, record?.activityDate, record?.createdAt, record?.created_at, record?.date, record?.pickupDate, record?.pickup_date]) {
    const date = parseDateTimeValue(value, record?.time || record?.timestamp);
    if (date) return date;
  }
  return null;
};

export const getClientName = (tx) => {
  if (!tx?.client) return 'Consumidor Final';
  if (typeof tx.client === 'object') return tx.client.name || 'Consumidor Final';
  return tx.client || 'Consumidor Final';
};

export const isFinalConsumerName = (value = '') => {
  const normalized = normalizeText(value);
  return !normalized || ['consumidor final', 'no asociado', 'cliente sin nombre'].includes(normalized);
};

export const getClientKey = (tx) => {
  const name = getClientName(tx);
  const memberNumber = tx?.client?.memberNumber || tx?.memberNumber || '';
  return `${normalizeText(name)}|${memberNumber}`;
};

export const getUserKey = (record = {}) =>
  record.userId || record.user_id || normalizeText(record.user || record.user_name || 'Sistema') || 'sistema';

export const getUserLabel = (record = {}) =>
  record.user || record.user_name || record.userId || record.user_id || 'Sistema';

export const isTemporaryCustomItem = (item = {}) => {
  const rawId = String(item.id ?? item.productId ?? item.product_id ?? '');
  const rawTitle = String(item.title ?? item.product_title ?? item.name ?? '').trim();
  const hasProductIdentity = Boolean(item.id ?? item.productId ?? item.product_id);
  const isKnownNonInventoryItem = Boolean(
    item.isCombo ||
    item.is_combo ||
    item.isDiscount ||
    item.is_discount ||
    item.isReward ||
    item.is_reward
  );

  return Boolean(
    item.isCustom ||
    item.is_custom ||
    item.isTemporary ||
    item.isTemporaryCustom ||
    item.type === 'custom' ||
    item.itemType === 'custom' ||
    rawTitle.startsWith('*') ||
    ['custom_', 'temp-'].some((prefix) => rawId.startsWith(prefix)) ||
    (!hasProductIdentity && !isKnownNonInventoryItem)
  );
};

const SNAPSHOT_UNIT_COST_FIELDS = [
  'purchasePriceAtSale',
  'purchase_price_at_sale',
  'unitCostAtSale',
  'unit_cost_at_sale',
  'costAtSale',
  'cost_at_sale',
  'snapshotUnitCost',
  'snapshot_unit_cost',
  'cost',
  'unitCost',
  'unit_cost',
  'purchasePrice',
  'purchase_price',
  'costPrice',
  'cost_price',
];

const INVENTORY_UNIT_COST_FIELDS = [
  'purchasePrice',
  'purchase_price',
  'cost',
  'unitCost',
  'unit_cost',
  'costPrice',
  'cost_price',
];

const emptyCostBasis = () => ({ snapshot: 0, inventory: 0, missing: 0, excluded: 0 });

const mergeCostBasis = (...basisItems) =>
  basisItems.reduce((merged, basis = {}) => ({
    snapshot: merged.snapshot + toNumber(basis.snapshot),
    inventory: merged.inventory + toNumber(basis.inventory),
    missing: merged.missing + toNumber(basis.missing),
    excluded: merged.excluded + toNumber(basis.excluded),
  }), emptyCostBasis());

export const getCostBasisStatus = (basis = {}, totalCost = 0) => {
  const hasSnapshot = toNumber(basis.snapshot) > 0;
  const hasInventoryFallback = toNumber(basis.inventory) > 0;
  const hasMissing = toNumber(basis.missing) > 0;

  if (!hasSnapshot && !hasInventoryFallback && (!hasMissing || totalCost <= 0)) return 'missing';
  if (hasInventoryFallback || hasMissing) return 'estimated';
  return 'real';
};

export const getExplicitItemUnitCost = (item = {}) =>
  toNumber(pickNumericField(item, SNAPSHOT_UNIT_COST_FIELDS)?.value);

export const isDiscountItem = (item = {}) =>
  Boolean(item.isDiscount || item.is_discount || item.type === 'discount');

export const getItemDiscountAmount = (item = {}) => {
  if (!isDiscountItem(item)) return 0;
  const explicitTotal = toNumber(item.subtotal ?? item.lineSubtotal ?? item.line_total ?? item.lineTotal ?? item.total);
  if (explicitTotal) return Math.abs(explicitTotal);
  return Math.abs(toNumber(item.price ?? item.unit_price ?? item.newPrice) * getItemQty(item));
};

export const shouldSkipCostItem = (item = {}) =>
  item.isReward || item.is_reward || isDiscountItem(item) || isPosBagItem(item);

export const getProductId = (item = {}) => item.productId || item.product_id || item.id || null;

export const getMetricProductKey = (item = {}, product = null) => {
  const itemProductId = getProductId(item);
  if (itemProductId !== null && itemProductId !== undefined) return String(itemProductId);
  if (product?.id !== null && product?.id !== undefined) return String(product.id);
  return normalizeText(item.title || item.product_title || item.name);
};

export const getItemQty = (item = {}) => toNumber(item.qty ?? item.quantity ?? 0);

export const buildInventoryLookups = (inventory = []) => {
  const byId = new Map();
  for (const product of inventory) {
    if (product?.id != null) byId.set(String(product.id), product);
  }

  // Solo las ventas antiguas o sin ID necesitan el índice por nombre.
  let byTitle;
  return {
    byId,
    get byTitle() {
      if (!byTitle) {
        byTitle = new Map();
        for (const product of inventory) {
          const title = normalizeText(product?.title);
          if (title) byTitle.set(title, product);
        }
      }
      return byTitle;
    },
  };
};

export const getLiveProduct = (item, lookups = { byId: new Map(), byTitle: new Map() }) => {
  if (isTemporaryCustomItem(item)) return null;

  const productId = getProductId(item);
  if (productId !== null && productId !== undefined) {
    const byId = lookups.byId.get(String(productId));
    if (byId) return byId;
  }
  return lookups.byTitle.get(normalizeText(item?.title || item?.product_title)) || null;
};

export const getItemRevenue = (item = {}) => {
  const subtotal = toNumber(item.subtotal ?? item.lineSubtotal ?? item.line_total ?? item.lineTotal ?? item.total);
  if (subtotal) return subtotal;
  return toNumber(item.price ?? item.unit_price ?? item.newPrice) * getItemQty(item);
};

export const getItemCostInfo = (item = {}, lookups) => {
  if (shouldSkipCostItem(item)) {
    return {
      unitCost: 0,
      totalCost: 0,
      source: 'excluded',
      status: 'excluded',
      basis: { ...emptyCostBasis(), excluded: 1 },
    };
  }

  if (item?.isCombo && Array.isArray(item.productsIncluded) && item.productsIncluded.length > 0) {
    const comboQty = toNumber(item.qty ?? item.quantity ?? 1) || 1;
    const includedInfo = item.productsIncluded.map((included) => {
      const qty = toNumber(included.quantity ?? included.qty ?? 1) || 1;
      const info = getItemCostInfo(included, lookups);
      return {
        ...info,
        totalCost: toNumber(info.unitCost) * qty * comboQty,
      };
    });
    const totalCost = includedInfo.reduce((sum, info) => sum + toNumber(info.totalCost), 0);
    const basis = mergeCostBasis(...includedInfo.map((info) => info.basis));
    return {
      unitCost: comboQty ? totalCost / comboQty : totalCost,
      totalCost,
      source: basis.inventory || basis.missing ? 'mixed' : 'snapshot',
      status: getCostBasisStatus(basis, totalCost),
      basis,
    };
  }

  const qty = getItemQty(item);
  const snapshotCost = pickNumericField(item, SNAPSHOT_UNIT_COST_FIELDS);
  if (snapshotCost && snapshotCost.value > 0) {
    const totalCost = snapshotCost.value * qty;
    const basis = { ...emptyCostBasis(), snapshot: 1 };
    return {
      unitCost: snapshotCost.value,
      totalCost,
      source: 'snapshot',
      status: getCostBasisStatus(basis, totalCost),
      basis,
    };
  }

  const product = getLiveProduct(item, lookups);
  const inventoryCost = pickNumericField(product, INVENTORY_UNIT_COST_FIELDS);
  if (inventoryCost && inventoryCost.value > 0) {
    const totalCost = inventoryCost.value * qty;
    const basis = { ...emptyCostBasis(), inventory: 1 };
    return {
      unitCost: inventoryCost.value,
      totalCost,
      source: 'inventory',
      status: getCostBasisStatus(basis, totalCost),
      basis,
    };
  }

  const basis = { ...emptyCostBasis(), missing: 1 };
  return {
    unitCost: 0,
    totalCost: 0,
    source: 'missing',
    status: 'missing',
    basis,
  };
};

export const getItemCost = (item = {}, lookups) => {
  return getItemCostInfo(item, lookups).totalCost;
};

export const getTransactionCost = (tx = {}, lookups) => {
  const stockChanges = Array.isArray(tx.stockChanges) ? tx.stockChanges : [];
  const items = Array.isArray(tx.items) ? tx.items : [];
  if (!stockChanges.length) {
    return items.reduce((sum, item) => sum + toNumber(getItemCost(item, lookups)), 0);
  }
  const itemCostInfos = items.map((item) => getItemCostInfo(item, lookups));
  const itemCost = itemCostInfos.reduce((sum, info) => sum + toNumber(info.totalCost), 0);
  const itemBasis = mergeCostBasis(...itemCostInfos.map((info) => info.basis));
  const customItemsCost = items.reduce((sum, item) => {
    if (!isTemporaryCustomItem(item) || shouldSkipCostItem(item)) return sum;
    return sum + getItemCost(item, lookups);
  }, 0);
  const hasCompleteItemCostBasis = itemBasis.missing === 0 && (itemBasis.snapshot > 0 || itemBasis.inventory > 0 || itemCost > 0);

  if (items.length > 0 && (stockChanges.length === 0 || hasCompleteItemCostBasis)) {
    return itemCost;
  }

  if (stockChanges.length > 0) {
    return stockChanges.reduce((sum, change) => {
      const productId = change.productId || change.product_id || change.id;
      const product = productId ? lookups.byId.get(String(productId)) : null;
      const qty = Math.abs(toNumber(change.quantitySold ?? change.quantityReserved ?? change.quantityChanged ?? change.quantity ?? change.qty));
      const changeCost = pickNumericField(change, SNAPSHOT_UNIT_COST_FIELDS)
        || pickNumericField(product, INVENTORY_UNIT_COST_FIELDS);
      return sum + toNumber(changeCost?.value) * qty;
    }, customItemsCost);
  }

  return itemCost;
};

export const getTransactionProfit = (tx = {}, lookups) =>
  toNumber(tx.total) - getTransactionCost(tx, lookups);

export const getSaleStatus = (tx = {}) => String(tx.status || 'completed').toLowerCase();

export const mergeTransactionsWithLogSales = (transactions = [], dailyLogs = []) => {
  const merged = Array.isArray(transactions) ? [...transactions] : [];
  if (!Array.isArray(dailyLogs) || !dailyLogs.length) return merged;
  const knownTransactionIds = new Set(
    merged
      .map((tx) => tx?.id)
      .filter((id) => id !== undefined && id !== null)
      .map((id) => String(id)),
  );

  dailyLogs.forEach((log) => {
    if (!isVentaLog(log) || !log?.details || typeof log.details !== 'object') return;

    const details = log.details;
    const transactionId = details.transactionId ?? details.transaction_id ?? details.id ?? null;
    if (transactionId !== null && transactionId !== undefined && knownTransactionIds.has(String(transactionId))) return;

    const id = transactionId ?? `log_${log.id}`;
    if (id !== undefined && id !== null) knownTransactionIds.add(String(id));

    merged.push({
      id,
      source: 'log',
      date: log.date || log.createdAt || log.created_at,
      time: log.timestamp || log.time || '00:00',
      createdAt: log.createdAt || log.created_at || null,
      total: toNumber(details.total),
      payment: details.payment || details.paymentMethod || 'Efectivo',
      paymentBreakdown: details.paymentBreakdown || null,
      installments: details.installments || 0,
      cashReceived: details.cashReceived || 0,
      cashChange: details.cashChange || 0,
      client: details.client,
      items: Array.isArray(details.items) ? details.items : [],
      stockChanges: Array.isArray(details.stockChanges) ? details.stockChanges : [],
      user: details.user || log.user,
      userId: details.userId || details.user_id || log.userId || log.user_id,
      status: details.status || 'completed',
      isTest: Boolean(log.isTest || details.isTest || isTestRecord(log)),
    });
  });

  return merged;
};

// isTestRecord recorre todo el objeto buscando "test": se recuerda por venta para no
// repetirlo en cada cambio de filtro (las ventas no cambian entre filtros).
const testRecordCache = new WeakMap();
const isTestTransaction = (tx) => {
  if (!tx || typeof tx !== 'object') return false;
  if (tx.isTest) return true;
  if (!testRecordCache.has(tx)) testRecordCache.set(tx, isTestRecord(tx));
  return testRecordCache.get(tx);
};

export const filterTransactionsForSales = ({
  transactions, range, filters = {}, lookups, resolveDate = getTransactionDate,
}) => {
  const result = [];
  for (const tx of transactions) {
    const metricDate = resolveDate(tx);
    if (!isDateInRange(metricDate, range)) continue;
    if (!filters.includeTest && isTestTransaction(tx)) continue;

    const status = getSaleStatus(tx);
    const isVoidedOrDeleted = status === 'voided' || status === 'deleted';
    if (isVoidedOrDeleted && !filters.includeVoided && filters.status !== status) continue;

    if (filters.status && filters.status !== 'all') {
      if (filters.status === 'restored' && !tx.isRestored) continue;
      if (filters.status !== 'restored' && status !== filters.status) continue;
    }

    if (filters.user && getUserKey(tx) !== filters.user) continue;

    if (filters.payment) {
      const hasPayment = normalizePaymentBreakdown(
        tx.paymentBreakdown,
        tx.payment,
        tx.installments,
        tx.cashReceived,
        tx.cashChange,
        tx.total,
      ).some((line) => line.method === filters.payment);
      if (!hasPayment) continue;
    }

    if (filters.client && getClientKey(tx) !== filters.client) continue;

    if (hasScopedItemFilters(filters)) {
      const hasItem = getTransactionMetricItems(tx, filters, lookups).length > 0;
      if (!hasItem) continue;
    }
    result.push({ ...tx, metricDate });
  }
  return result;
};

export const filterExpensesForSales = ({ expenses, range, filters = {} }) =>
  (expenses || [])
    .map((expense) => ({ ...expense, metricDate: getRecordDate(expense) }))
    .filter((expense) => {
      if (!isDateInRange(expense.metricDate, range)) return false;
      if (!filters.includeTest && (expense.isTest || isTestRecord(expense))) return false;
      if (filters.user && getUserKey(expense) !== filters.user) return false;
      if (filters.payment && !(getExpensePaymentTotals(expense)[filters.payment] > 0)) return false;
      return true;
    });

export const filterRecordsByDate = (records, range, filters = {}) =>
  (records || [])
    .map((record) => ({ ...record, metricDate: getRecordDate(record) }))
    .filter((record) => {
      if (!isDateInRange(record.metricDate, range)) return false;
      if (!filters.includeTest && (record.isTest || isTestRecord(record))) return false;
      return true;
    });

// Una sola etiqueta para todo Métricas: el filtro compara contra esta misma cadena.
export const UNCATEGORIZED_LABEL = 'Sin categoría';

export const getItemCategories = (item = {}, product = null) => {
  const raw = Array.isArray(product?.categories) && product.categories.length
    ? product.categories
    : Array.isArray(item.categories) && item.categories.length
      ? item.categories
      : String(product?.category || item.category || UNCATEGORIZED_LABEL).split(',');

  const categories = raw.map((category) => String(category || '').trim()).filter(Boolean);
  return categories.length ? categories : [UNCATEGORIZED_LABEL];
};

export const getItemProductType = (item = {}, product = null) =>
  product?.product_type || item.product_type || (item.isWeight ? 'weight' : 'quantity');

export const hasScopedItemFilters = (filters = {}) =>
  Boolean(filters.product || filters.category || (filters.productType && filters.productType !== 'all'));

export const itemMatchesMetricFilters = (item = {}, filters = {}, lookups = { byId: new Map(), byTitle: new Map() }) => {
  if (isDiscountItem(item)) return false;

  const product = getLiveProduct(item, lookups);
  const productKey = getMetricProductKey(item, product);
  const matchesProduct = !filters.product || productKey === filters.product;
  const matchesCategory = !filters.category || getItemCategories(item, product).includes(filters.category);
  const matchesType = !filters.productType || filters.productType === 'all' || getItemProductType(item, product) === filters.productType;

  return matchesProduct && matchesCategory && matchesType;
};

export const getTransactionMetricItems = (tx = {}, filters = {}, lookups = { byId: new Map(), byTitle: new Map() }) => {
  const items = Array.isArray(tx.items) ? tx.items : [];
  if (!hasScopedItemFilters(filters)) return items;
  return items.filter((item) => itemMatchesMetricFilters(item, filters, lookups));
};

export const addToMap = (map, key, seed, patch) => {
  const current = map.get(key) || { key, ...seed };
  map.set(key, { ...current, ...patch(current) });
};

export const calculateChange = (current, previous) => {
  if (!previous) return current ? null : 0;
  return ((current - previous) / Math.abs(previous)) * 100;
};

export const sortBy = (items, key, limit = 12) =>
  [...items].sort((a, b) => toNumber(b[key]) - toNumber(a[key])).slice(0, limit);

export const buildSalesDataset = ({
  transactions = [],
  dailyLogs = [],
  expenses = [],
  inventory = [],
  range,
  filters = {},
  lookups: providedLookups,
  resolveTransactionDate,
}) => {
  const lookups = providedLookups || buildInventoryLookups(inventory);
  const mergedTransactions = mergeTransactionsWithLogSales(transactions, dailyLogs);
  const filterDefaults = {
    includeTest: false,
    includeVoided: false,
    status: 'all',
    productType: 'all',
    ...filters,
  };

  const scopedItemFilters = hasScopedItemFilters(filterDefaults);
  const filteredTransactions = filterTransactionsForSales({
    transactions: mergedTransactions,
    resolveDate: resolveTransactionDate,
    range,
    filters: filterDefaults,
    lookups,
  }).map((tx) => {
    const items = Array.isArray(tx.items) ? tx.items : [];
    const metricItems = getTransactionMetricItems(tx, filterDefaults, lookups);
    const originalTotal = toNumber(tx.total);
    const grossItemsRevenue = items.reduce((sum, item) => (
      isDiscountItem(item) ? sum : sum + Math.max(0, getItemRevenue(item))
    ), 0);
    const discountEligibleGrossRevenue = items.reduce((sum, item) => (
      isDiscountItem(item) || isPosBagItem(item)
        ? sum
        : sum + Math.max(0, getItemRevenue(item))
    ), 0);
    const totalDiscount = items.reduce((sum, item) => sum + getItemDiscountAmount(item), 0);
    const revenue = scopedItemFilters
      ? metricItems.reduce((sum, item) => sum + getItemRevenue(item), 0)
      : originalTotal;
    const cost = scopedItemFilters
      ? metricItems.reduce((sum, item) => sum + getItemCost(item, lookups), 0)
      : getTransactionCost(tx, lookups);
    const scopedDiscountEligibleRevenue = scopedItemFilters
      ? metricItems.reduce((sum, item) => (
          isDiscountItem(item) || isPosBagItem(item)
            ? sum
            : sum + Math.max(0, getItemRevenue(item))
        ), 0)
      : 0;
    const scopedDiscountImpact = scopedItemFilters && discountEligibleGrossRevenue > 0
      ? totalDiscount * Math.min(1, Math.max(0, scopedDiscountEligibleRevenue / discountEligibleGrossRevenue))
      : 0;
    const itemDiscountImpact = scopedItemFilters
      ? scopedDiscountImpact
      : Math.max(0, grossItemsRevenue - originalTotal, totalDiscount);
    const cashProfit = revenue - scopedDiscountImpact;
    const theoreticalProfit = revenue - cost - scopedDiscountImpact;
    return {
      ...tx,
      date: tx.metricDate,
      total: revenue,
      originalTotal,
      items,
      metricItems,
      metricScopeRatio: scopedItemFilters && grossItemsRevenue > 0 ? Math.min(1, Math.max(0, revenue / grossItemsRevenue)) : 1,
      discountImpact: scopedDiscountImpact,
      itemDiscountImpact,
      stockChanges: Array.isArray(tx.stockChanges) ? tx.stockChanges : [],
      cost,
      theoreticalProfit,
      profit: cashProfit,
      net: cashProfit,
    };
  });

  const filteredExpenses = filterExpensesForSales({ expenses, range, filters: filterDefaults });

  const revenue = filteredTransactions.reduce((sum, tx) => sum + toNumber(tx.total), 0);
  const cost = filteredTransactions.reduce((sum, tx) => sum + toNumber(tx.cost), 0);
  const discountImpact = filteredTransactions.reduce((sum, tx) => sum + toNumber(tx.discountImpact), 0);
  const itemDiscountImpact = filteredTransactions.reduce((sum, tx) => sum + toNumber(tx.itemDiscountImpact ?? tx.discountImpact), 0);
  const totalExpenses = filteredExpenses.reduce((sum, expense) => sum + toNumber(expense.amount), 0);
  const itemsSold = filteredTransactions.reduce((sum, tx) => (
    sum + (tx.metricItems || tx.items || []).reduce((itemSum, item) => (
      item?.isDiscount || item?.is_discount ? itemSum : itemSum + getItemQty(item)
    ), 0)
  ), 0);

  return {
    lookups,
    mergedTransactions,
    filteredTransactions,
    filteredExpenses,
    stats: {
      revenue,
      gross: revenue,
      cost,
      discounts: itemDiscountImpact,
      discountImpact,
      itemDiscountImpact,
      expenses: totalExpenses,
      theoreticalProfit: revenue - cost - discountImpact,
      theoreticalNet: revenue - cost - discountImpact - totalExpenses,
      profit: revenue - discountImpact - totalExpenses,
      net: revenue - discountImpact - totalExpenses,
      salesCount: filteredTransactions.length,
      count: filteredTransactions.length,
      averageTicket: filteredTransactions.length ? revenue / filteredTransactions.length : 0,
      itemsSold,
    },
  };
};
