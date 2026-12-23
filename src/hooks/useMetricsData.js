import { useMemo } from 'react';
import useCalendarDay from './useCalendarDay';
import { formatCurrency, formatNumber, isTestRecord } from '../utils/helpers';
import { getPaymentMethodLabel, normalizePaymentBreakdown } from '../utils/paymentBreakdown';
import { getExpensePaymentTotals } from '../utils/expensePayments';
import { getCashClosureDate } from '../utils/cashClosureDates';
import { getOrderCreatedDate } from '../utils/orderDates';
import { formatMemberCreatedDate, getMemberCreatedDate } from '../utils/memberDates';
import { getProductExpirationInfo } from '../utils/productExpirationDates';
import {
  buildInventoryLookups,
  buildSalesDataset,
  getCostBasisStatus,
  getItemCategories,
  getItemCostInfo,
  getItemProductType,
  getMetricProductKey,
  getRecordDate,
  getTransactionDate,
  mergeTransactionsWithLogSales,
  parseMetricDate,
} from '../utils/salesMetricsCore';
import {
  getPosBagItemsSummary,
  isPosBagItem,
} from '../utils/posSaleExtras';
import {
  addQuantity,
  emptyQuantity,
  isLowStockProduct,
  LOW_STOCK_GRAMS,
  LOW_STOCK_UNITS,
} from '../utils/metricQuantities';
import { buildBusinessResult } from '../utils/expenseTypes';
import { buildStockInsights, getActiveStockProducts, getRangeDays } from '../utils/stockInsights';

const DAY_MS = 24 * 60 * 60 * 1000;
const LOW_MARGIN_RATE = 20;
const EMPTY_ROWS = [];
const EMPTY_FILTERS = {};

const toNumber = (value) => Number(value) || 0;

const startOfDay = (date) => {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
};

const endOfDay = (date) => {
  const next = new Date(date);
  next.setHours(23, 59, 59, 999);
  return next;
};

const parseAnyDate = parseMetricDate;

const formatDateKey = (date) => {
  if (!date) return 'sin-fecha';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

// Reutilizar los formatos locales al agrupar todo el historial por día.
const shortDateFormat = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit' });
const weekdayFormat = new Intl.DateTimeFormat('es-AR', { weekday: 'short' });
const clientDateFormat = new Intl.DateTimeFormat('es-AR');
const formatShortDate = (date) => date ? shortDateFormat.format(date) : '--/--';

const getHourKey = (date) => String(date ? date.getHours() : 0).padStart(2, '0');

const getHourLabel = (dateOrHour) => {
  const hour = typeof dateOrHour === 'number'
    ? dateOrHour
    : dateOrHour
      ? dateOrHour.getHours()
      : 0;
  return `${String(hour).padStart(2, '0')}:00`;
};

const normalizeText = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

const makeRange = (filters, now) => {
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);

  if (filters.preset === 'all') return { start: null, end: null, label: 'Todo el historial' };

  if (filters.preset === 'custom') {
    const startDate = parseAnyDate(filters.startDate);
    const endDate = parseAnyDate(filters.endDate);
    const start = startDate ? startOfDay(startDate) : null;
    const end = endDate ? endOfDay(endDate) : todayEnd;
    return {
      start: start && !Number.isNaN(start.getTime()) ? start : null,
      end: end && !Number.isNaN(end.getTime()) ? end : todayEnd,
      label: 'Rango personalizado',
    };
  }

  if (filters.preset === 'today') return { start: todayStart, end: todayEnd, label: 'Hoy' };
  if (filters.preset === 'yesterday') {
    const yesterday = new Date(todayStart.getTime() - DAY_MS);
    return { start: startOfDay(yesterday), end: endOfDay(yesterday), label: 'Ayer' };
  }
  if (filters.preset === '3d') return { start: startOfDay(new Date(todayStart.getTime() - 2 * DAY_MS)), end: todayEnd, label: 'Últimos 3 días' };
  if (filters.preset === '7d') return { start: startOfDay(new Date(todayStart.getTime() - 6 * DAY_MS)), end: todayEnd, label: 'Últimos 7 días' };
  if (filters.preset === '14d') return { start: startOfDay(new Date(todayStart.getTime() - 13 * DAY_MS)), end: todayEnd, label: 'Últimas 2 semanas' };
  if (filters.preset === '90d') return { start: startOfDay(new Date(todayStart.getTime() - 89 * DAY_MS)), end: todayEnd, label: 'Últimos 90 días' };
  if (filters.preset === 'year') return { start: new Date(now.getFullYear(), 0, 1), end: todayEnd, label: 'Año actual' };

  return { start: startOfDay(new Date(todayStart.getTime() - 29 * DAY_MS)), end: todayEnd, label: 'Últimos 30 días' };
};

const makePreviousRange = (range) => {
  if (!range.start || !range.end) return { start: null, end: null, label: 'Sin comparación', isComparable: false };
  const duration = Math.max(DAY_MS, range.end.getTime() - range.start.getTime() + 1);
  return {
    start: new Date(range.start.getTime() - duration),
    end: new Date(range.start.getTime() - 1),
    label: 'Período anterior',
    isComparable: true,
  };
};

const isInRange = (date, range) => {
  if (!date) return false;
  if (range.start && date < range.start) return false;
  if (range.end && date > range.end) return false;
  return true;
};

const getClientName = (tx) => {
  if (!tx?.client) return 'Consumidor Final';
  if (typeof tx.client === 'object') return tx.client.name || 'Consumidor Final';
  return tx.client || 'Consumidor Final';
};

const isFinalConsumerName = (value = '') => {
  const normalized = normalizeText(value);
  return !normalized || ['consumidor final', 'no asociado', 'cliente sin nombre'].includes(normalized);
};

const getClientKey = (tx) => {
  const name = getClientName(tx);
  const memberNumber = tx?.client?.memberNumber || tx?.memberNumber || '';
  return `${normalizeText(name)}|${memberNumber}`;
};

const getUserKey = (record = {}) => record.userId || record.user_id || normalizeText(record.user || record.user_name || 'Sistema') || 'sistema';

const getUserLabel = (record = {}) => record.user || record.user_name || record.userId || record.user_id || 'Sistema';

const isTemporaryCustomItem = (item = {}) => {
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

const shouldSkipCostItem = (item = {}) =>
  item.isReward || item.is_reward || item.isDiscount || item.is_discount || item.type === 'discount';

const getProductId = (item = {}) => item.productId || item.product_id || item.id || null;

const getItemQty = (item = {}) => toNumber(item.qty ?? item.quantity ?? 0);

const getLiveProduct = (item, lookups) => {
  if (isTemporaryCustomItem(item)) return null;

  const productId = getProductId(item);
  if (productId !== null && productId !== undefined) {
    const byId = lookups.byId.get(String(productId));
    if (byId) return byId;
  }
  return lookups.byTitle.get(normalizeText(item?.title || item?.product_title)) || null;
};

const getItemRevenue = (item = {}) => {
  const subtotal = toNumber(item.subtotal ?? item.lineSubtotal ?? item.line_total ?? item.lineTotal ?? item.total);
  if (subtotal) return subtotal;
  return toNumber(item.price ?? item.unit_price ?? item.newPrice) * getItemQty(item);
};

const getItemCost = (item = {}, lookups) => {
  return getItemCostInfo(item, lookups).totalCost;
};

const _getTransactionCost = (tx = {}, lookups) => {
  const stockChanges = Array.isArray(tx.stockChanges) ? tx.stockChanges : [];
  const customItemsCost = (tx.items || []).reduce((sum, item) => {
    if (!isTemporaryCustomItem(item) || shouldSkipCostItem(item)) return sum;
    return sum + getItemCost(item, lookups);
  }, 0);

  if (stockChanges.length > 0) {
    return stockChanges.reduce((sum, change) => {
      const productId = change.productId || change.product_id || change.id;
      const product = productId ? lookups.byId.get(String(productId)) : null;
      const qty = Math.abs(toNumber(change.quantitySold ?? change.quantityReserved ?? change.quantityChanged ?? change.quantity ?? change.qty));
      return sum + toNumber(product?.purchasePrice ?? change.purchasePrice ?? change.cost) * qty;
    }, customItemsCost);
  }
  return (tx.items || []).reduce((sum, item) => sum + getItemCost(item, lookups), 0);
};

const addToMap = (map, key, seed, patch) => {
  const current = map.get(key) || { key, ...seed };
  map.set(key, { ...current, ...patch(current) });
};

// Para los recorridos por venta e item: muta en el lugar en vez de copiar el objeto cada vez.
const getOrCreate = (map, key, createSeed) => {
  let current = map.get(key);
  if (!current) {
    current = { key, ...createSeed() };
    map.set(key, current);
  }
  return current;
};

const addCostBasisInPlace = (target, basis = {}) => {
  target.snapshot += toNumber(basis.snapshot);
  target.inventory += toNumber(basis.inventory);
  target.missing += toNumber(basis.missing);
  target.excluded += toNumber(basis.excluded);
};

const emptyCostBasis = () => ({ snapshot: 0, inventory: 0, missing: 0, excluded: 0 });

const mergeCostBasis = (current = emptyCostBasis(), next = emptyCostBasis()) => ({
  snapshot: toNumber(current.snapshot) + toNumber(next.snapshot),
  inventory: toNumber(current.inventory) + toNumber(next.inventory),
  missing: toNumber(current.missing) + toNumber(next.missing),
  excluded: toNumber(current.excluded) + toNumber(next.excluded),
});

const withCostStatus = (item = {}) => {
  const costBasis = item.costBasis || emptyCostBasis();
  return {
    ...item,
    costBasis,
    costStatus: getCostBasisStatus(costBasis, item.cost),
  };
};

const calculateChange = (current, previous) => {
  if (!previous) return current ? null : 0;
  return ((current - previous) / Math.abs(previous)) * 100;
};

const sortBy = (items, key, limit = 12) =>
  [...items].sort((a, b) => toNumber(b[key]) - toNumber(a[key])).slice(0, limit);

const byLabel = (a, b) => a.label.localeCompare(b.label);
const sortedOptions = map => Array.from(map, ([value, label]) => ({ value, label })).sort(byLabel);

// Ventas e inventario establecen el catálogo. Un nuevo socio o pedido solo
// modifica los nombres disponibles en los selectores de personas.
function* makeCatalogOptions({ transactions, inventory, lookups }) {
  let count = 0;
  const users = new Map();
  const payments = new Map();
  const clients = new Map();
  const products = new Map();
  const categories = new Map();
  const upsertProductOption = (key, label, product = null, item = null) => {
    const itemCategories = getItemCategories(item || {}, product);
    itemCategories.forEach(category => categories.set(category, category));
    if (!key) return;
    const current = products.get(key) || { label: label || 'Producto', categories: new Set(), types: new Set() };
    itemCategories.forEach(category => current.categories.add(category));
    current.types.add(getItemProductType(item || {}, product));
    products.set(key, current);
  };

  for (const tx of transactions) {
    users.set(getUserKey(tx), getUserLabel(tx));
    normalizePaymentBreakdown(tx.paymentBreakdown, tx.payment, tx.installments, tx.cashReceived, tx.cashChange, tx.total)
      .forEach((line) => payments.set(line.method, getPaymentMethodLabel(line.method)));
    clients.set(getClientKey(tx), getClientName(tx));
    (tx.items || []).forEach((item) => {
      if (item?.isDiscount || item?.is_discount) return;
      const product = getLiveProduct(item, lookups);
      const productKey = getMetricProductKey(item, product);
      upsertProductOption(productKey, item.title || item.product_title || product?.title || 'Producto', product, item);
    });
    if (++count % 64 === 0) yield;
  }

  for (const product of inventory) {
    const productKey = product.id !== undefined && product.id !== null ? String(product.id) : normalizeText(product.title);
    upsertProductOption(productKey, product.title || 'Producto', product, {});
    if (++count % 64 === 0) yield;
  }

  const productOptions = [];
  for (const [value, option] of products) {
    productOptions.push({
      value, label: option.label, categories: [...option.categories], types: [...option.types],
    });
    if (++count % 64 === 0) yield;
  }
  return {
    users, clients, payments: sortedOptions(payments),
    products: productOptions.sort(byLabel), categories: sortedOptions(categories),
  };
}

function* makeFilterOptions({ catalog, members, orders, budgets }) {
  while (catalog.prepareBatch()) yield;
  const base = catalog.value;
  // Cada versión conserva sus mapas originales, incluso al quitar un registro.
  const users = new Map(base.users);
  const clients = new Map(base.clients);
  let count = 0;
  for (const record of [...orders, ...budgets]) {
    if (record.user || record.userId) users.set(getUserKey(record), getUserLabel(record));
    if (++count % 64 === 0) yield;
  }
  for (const member of members) {
    const key = `${normalizeText(member.name)}|${member.memberNumber || ''}`;
    clients.set(key, member.name || 'Socio');
    if (++count % 64 === 0) yield;
  }
  const clientOptions = sortedOptions(clients);
  yield;
  return {
    users: sortedOptions(users), payments: base.payments,
    clients: clientOptions, products: base.products, categories: base.categories,
  };
}

// Abrir los filtros de inmediato completa el trabajo iniciado en tiempo libre.
const prepareOptions = (batches) => {
  let options;
  const prepareBatch = () => {
    if (options) return false;
    const step = batches.next();
    if (step.done) options = step.value;
    return !step.done;
  };
  return {
    prepareBatch,
    get value() {
      while (!options) prepareBatch();
      return options;
    },
  };
};

const _filterExpenses = ({ expenses, range, filters }) =>
  expenses
    .map((expense) => ({ ...expense, metricDate: getRecordDate(expense) }))
    .filter((expense) => {
      if (!isInRange(expense.metricDate, range)) return false;
      if (!filters.includeTest && (expense.isTest || isTestRecord(expense))) return false;
      if (filters.user && getUserKey(expense) !== filters.user) return false;
      if (filters.payment && !(getExpensePaymentTotals(expense)[filters.payment] > 0)) return false;
      return true;
    });

const getRecordItems = (record = {}) => {
  if (Array.isArray(record.itemsSnapshot)) return record.itemsSnapshot;
  if (Array.isArray(record.items)) return record.items;
  if (Array.isArray(record.itemsSold)) return record.itemsSold;
  if (Array.isArray(record.items_sold_list)) return record.items_sold_list;
  return [];
};

const getRecordPaymentMap = (record = {}) => {
  if (record.paymentMethods && typeof record.paymentMethods === 'object') return record.paymentMethods;
  if (record.payment_methods_summary && typeof record.payment_methods_summary === 'object') return record.payment_methods_summary;
  return null;
};

const recordMatchesPaymentFilter = (record = {}, filters = {}) => {
  if (!filters.payment) return true;

  const paymentMap = getRecordPaymentMap(record);
  if (paymentMap) {
    const selectedLabel = getPaymentMethodLabel(filters.payment);
    return Object.keys(paymentMap).some((method) => method === filters.payment || method === selectedLabel);
  }

  const total = record.totalAmount ?? record.paidTotal ?? record.totalSales ?? record.total ?? 0;
  const lines = normalizePaymentBreakdown(
    record.paymentBreakdown,
    record.paymentMethod,
    record.installments,
    record.cashReceived,
    record.cashChange,
    total,
  );
  return lines.some((line) => line.method === filters.payment);
};

const recordMatchesClientFilter = (record = {}, filters = {}) => {
  if (!filters.client) return true;

  const [filterName = '', filterMemberNumber = ''] = String(filters.client).split('|');
  const recordName = normalizeText(record.customerName || record.clientName || record.client?.name || record.name || '');
  const recordMemberNumber = String(record.memberNumber || record.client?.memberNumber || record.member_id || record.memberId || '');

  if (filterMemberNumber && recordMemberNumber && filterMemberNumber === recordMemberNumber) return true;
  return Boolean(filterName && recordName && filterName === recordName);
};

const recordMatchesItemFilters = (record = {}, filters = {}, lookups) => {
  if (!filters.product && !filters.category && filters.productType === 'all') return true;
  return getRecordItems(record).some((item) => {
    const product = getLiveProduct(item, lookups);
    const productKey = getMetricProductKey(item, product);
    const matchesProduct = !filters.product || productKey === filters.product;
    const matchesCategory = !filters.category || getItemCategories(item, product).includes(filters.category);
    const matchesType = filters.productType === 'all' || getItemProductType(item, product) === filters.productType;
    return matchesProduct && matchesCategory && matchesType;
  });
};

const filterRecordsByDate = (records, range, filters, resolveDate = getRecordDate) =>
  (records || [])
    .map((record) => ({ ...record, metricDate: resolveDate(record) }))
    .filter((record) => {
      if (!isInRange(record.metricDate, range)) return false;
      if (!filters.includeTest && (record.isTest || isTestRecord(record))) return false;
      return true;
    });

const filterBusinessRecords = (records, range, filters, lookups) =>
  filterRecordsByDate(records, range, filters, getOrderCreatedDate).filter((record) => {
    if (filters.user && getUserKey(record) !== filters.user) return false;
    if (!recordMatchesPaymentFilter(record, filters)) return false;
    if (!recordMatchesClientFilter(record, filters)) return false;
    if (!recordMatchesItemFilters(record, filters, lookups)) return false;
    return true;
  });

const filterClosureRecords = (records, range, filters) =>
  filterRecordsByDate(records, range, filters, getCashClosureDate).filter((record) => {
    if (filters.user && getUserKey(record) !== filters.user) return false;
    return true;
  });

const getMemberKey = (member = {}) =>
  `${normalizeText(member.name)}|${member.memberNumber || member.member_number || ''}`;

const buildMemberCreationStats = (members, range, filters) => {
  const createdMembers = [];
  for (const member of members || []) {
    const metricDate = getMemberCreatedDate(member);
    if (!isInRange(metricDate, range)) continue;
    if (!filters.includeTest && (member.isTest || isTestRecord(member))) continue;
    if (filters.client && getMemberKey(member) !== filters.client) continue;
    createdMembers.push({ ...member, metricDate });
  }
  let rows;
  return {
    newCount: createdMembers.length,
    get newMembers() {
      return rows ??= createdMembers
        .map(member => ({ ...member, createdAtLabel: formatMemberCreatedDate(member) }))
        .sort((a, b) => b.metricDate.getTime() - a.metricDate.getTime());
    },
  };
};

const buildPeriodClients = (transactions) => {
  const clientMap = new Map();
  const finalConsumerStats = { name: 'CONSUMIDOR FINAL', revenue: 0, salesCount: 0, averageTicket: 0 };
  for (const tx of transactions) {
    const txRevenue = toNumber(tx.total);
    const clientName = getClientName(tx);
    if (isFinalConsumerName(clientName)) {
      finalConsumerStats.revenue += txRevenue;
      finalConsumerStats.salesCount += 1;
    } else {
      addToMap(clientMap, getClientKey(tx), { name: clientName, revenue: 0, salesCount: 0, lastDate: tx.metricDate }, (current) => ({
        revenue: current.revenue + txRevenue,
        salesCount: current.salesCount + 1,
        lastDate: !current.lastDate || tx.metricDate > current.lastDate ? tx.metricDate : current.lastDate,
      }));
    }
  }
  return {
    clientStats: [...clientMap.values()].map((item) => ({
      ...item,
      averageTicket: item.salesCount ? item.revenue / item.salesCount : 0,
      lastDateLabel: item.lastDate ? clientDateFormat.format(item.lastDate) : '-',
    })).sort((a, b) => toNumber(b.revenue) - toNumber(a.revenue)),
    finalConsumerStats: {
      ...finalConsumerStats,
      averageTicket: finalConsumerStats.salesCount ? finalConsumerStats.revenue / finalConsumerStats.salesCount : 0,
    },
  };
};

const buildPeriodDetails = (filteredTransactions, filteredExpenses, lookups, isHourlyRange) => {
  const periodMap = new Map();
  const periodFor = (date) => getOrCreate(periodMap, isHourlyRange ? getHourKey(date) : formatDateKey(date), () => ({
    label: isHourlyRange ? getHourLabel(date) : formatShortDate(date),
    revenue: 0, cost: 0, profit: 0, expenses: 0, expenseCount: 0, salesCount: 0,
  }));
  const productMap = new Map();
  const categoryMap = new Map();
  const paymentMap = new Map();
  const userMap = new Map();
  const hourMap = new Map();
  const weekdayMap = new Map();
  const typeMap = new Map();

  let quantitySold = emptyQuantity();
  let posBagCount = 0;
  let posBagRevenue = 0;
  let posBagSalesCount = 0;

  filteredTransactions.forEach((tx) => {
    const txRevenue = toNumber(tx.total);
    const txCost = toNumber(tx.cost);
    const txProfit = toNumber(tx.profit);
    const txItemsForStats = (tx.metricItems || tx.items || []).filter((item) => !(item?.isDiscount || item?.is_discount));
    const txDiscountEligibleGrossRevenue = txItemsForStats.reduce((sum, item) => (
      isPosBagItem(item) ? sum : sum + Math.max(0, getItemRevenue(item))
    ), 0);
    const txPosBagSummary = getPosBagItemsSummary(txItemsForStats);
    const txItemDiscountImpact = toNumber(tx.itemDiscountImpact ?? tx.discountImpact);
    const txItemDetails = txItemsForStats.map((item) => {
      const product = getLiveProduct(item, lookups);
      return { item, product, qty: getItemQty(item), productType: getItemProductType(item, product) };
    });
    const txItemQuantity = txItemDetails.reduce(
      (total, detail) => addQuantity(total, detail.qty, detail.productType),
      emptyQuantity(),
    );
    posBagCount += txPosBagSummary.count;
    posBagRevenue += txPosBagSummary.revenue;
    if (txPosBagSummary.count > 0) posBagSalesCount += 1;

    const period = periodFor(tx.metricDate);
    period.revenue += txRevenue;
    period.cost += txCost;
    period.profit += txProfit;
    period.salesCount++;

    const hour = getOrCreate(hourMap, getHourKey(tx.metricDate), () => ({
      label: getHourLabel(tx.metricDate), revenue: 0, salesCount: 0,
    }));
    hour.revenue += txRevenue;
    hour.salesCount++;

    const weekday = getOrCreate(weekdayMap, tx.metricDate?.getDay(), () => {
      const label = tx.metricDate ? weekdayFormat.format(tx.metricDate) : 's/d';
      return { key: label, label, revenue: 0, salesCount: 0 };
    });
    weekday.revenue += txRevenue;
    weekday.salesCount++;

    const hasPaymentBreakdown = Array.isArray(tx.paymentBreakdown) && tx.paymentBreakdown.length > 0;
    const paymentScopeRatio = hasPaymentBreakdown && Number.isFinite(tx.metricScopeRatio) ? tx.metricScopeRatio : 1;
    const paymentTotal = hasPaymentBreakdown
      ? toNumber(tx.originalTotal ?? tx.total)
      : Math.max(0, toNumber(tx.total) - toNumber(tx.discountImpact));
    const paymentLines = normalizePaymentBreakdown(
      tx.paymentBreakdown,
      tx.payment,
      tx.installments,
      tx.cashReceived,
      tx.cashChange,
      paymentTotal,
    );
    paymentLines.forEach((line, lineIndex) => {
      const method = getPaymentMethodLabel(line.method);
      const amount = toNumber(line.chargedAmount) * paymentScopeRatio;
      const paymentEntry = getOrCreate(paymentMap, method, () => ({ name: method, value: 0, salesCount: 0, history: [] }));
      paymentEntry.history.push({
        key: `${tx.id || period.key}-${line.id || lineIndex}-${paymentEntry.salesCount}`,
        transactionId: tx.id,
        method,
        rawMethod: line.method,
        amount,
        saleTotal: txRevenue,
        itemQuantity: txItemQuantity,
        clientName: getClientName(tx),
        user: getUserLabel(tx),
        date: tx.metricDate,
        time: tx.time || tx.timestamp || '',
        sortTime: tx.metricDate?.getTime?.() || 0,
      });
      paymentEntry.value += amount;
      paymentEntry.salesCount += 1;
    });

    // "Margen" = ingreso - costo de lo vendido. El viejo "profit" de la venta es ingreso
    // menos descuentos (no resta costo), por eso la columna repetía el ingreso.
    const userEntry = getOrCreate(userMap, getUserKey(tx), () => ({ name: getUserLabel(tx), revenue: 0, cost: 0, salesCount: 0 }));
    userEntry.revenue += txRevenue;
    userEntry.cost += txCost;
    userEntry.salesCount += 1;

    txItemDetails.forEach(({ item, product, qty, productType }) => {
      const title = item.title || item.product_title || product?.title || 'Producto';
      const itemGrossRevenue = getItemRevenue(item);
      const itemDiscountImpact = !isPosBagItem(item) && txDiscountEligibleGrossRevenue > 0
        ? txItemDiscountImpact * Math.min(1, Math.max(0, itemGrossRevenue / txDiscountEligibleGrossRevenue))
        : 0;
      const itemRevenue = Math.max(0, itemGrossRevenue - itemDiscountImpact);
      const itemCostInfo = getItemCostInfo(item, lookups);
      const itemCost = itemCostInfo.totalCost;
      const productKey = getMetricProductKey(item, product);
      const categories = getItemCategories(item, product);
      const itemProfit = itemRevenue - itemCost;
      quantitySold = addQuantity(quantitySold, qty, productType);

      // Cada producto tiene un solo tipo, así que su qty está en una sola unidad (u. o g).
      const productEntry = getOrCreate(productMap, productKey, () => ({ name: title, qty: 0, revenue: 0, cost: 0, profit: 0, type: productType, costBasis: emptyCostBasis() }));
      productEntry.qty += qty;
      productEntry.revenue += itemRevenue;
      productEntry.cost += itemCost;
      productEntry.profit += itemProfit;
      addCostBasisInPlace(productEntry.costBasis, itemCostInfo.basis);

      const typeEntry = getOrCreate(typeMap, productType, () => ({ name: productType === 'weight' ? 'Por peso' : 'Por unidad', type: productType, qty: 0, revenue: 0 }));
      typeEntry.qty += qty;
      typeEntry.revenue += itemRevenue;

      categories.forEach((category) => {
        const categoryEntry = getOrCreate(categoryMap, category, () => ({ name: category, quantity: emptyQuantity(), revenue: 0, cost: 0, profit: 0, costBasis: emptyCostBasis(), products: new Map() }));
        categoryEntry.quantity = addQuantity(categoryEntry.quantity, qty, productType);
        categoryEntry.revenue += itemRevenue;
        categoryEntry.cost += itemCost;
        categoryEntry.profit += itemProfit;
        addCostBasisInPlace(categoryEntry.costBasis, itemCostInfo.basis);

        const categoryProduct = getOrCreate(categoryEntry.products, productKey, () => ({ name: title, qty: 0, revenue: 0, cost: 0, profit: 0, type: productType, costBasis: emptyCostBasis() }));
        categoryProduct.qty += qty;
        categoryProduct.revenue += itemRevenue;
        categoryProduct.cost += itemCost;
        categoryProduct.profit += itemProfit;
        addCostBasisInPlace(categoryProduct.costBasis, itemCostInfo.basis);
      });
    });
  });

  filteredExpenses.forEach((expense) => {
    const period = periodFor(expense.metricDate);
    period.expenses += toNumber(expense.amount);
    period.expenseCount++;
    period.profit -= toNumber(expense.amount);
  });

  const periodCostBasis = [...productMap.values()].reduce(
    (basis, item) => mergeCostBasis(basis, item.costBasis),
    emptyCostBasis(),
  );

  const periodSeries = [...periodMap.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((day) => ({ ...day }));

  const allProductStats = sortBy([...productMap.values()].map((item) => withCostStatus({
    ...item,
    total: item.revenue + item.profit,
    marginRate: item.revenue ? (item.profit / item.revenue) * 100 : 0,
  })), 'revenue', Number.MAX_SAFE_INTEGER);

  return {
    periodCostBasis,
    quantitySold,
    posBagStats: { count: posBagCount, revenue: posBagRevenue, salesCount: posBagSalesCount },
    periodSeries,
    allProductStats,
    productStats: allProductStats.slice(0, 20),
    categoryStats: sortBy([...categoryMap.values()].map((item) => {
      const products = [...(item.products || new Map()).values()]
        .sort((a, b) => toNumber(b.revenue) - toNumber(a.revenue))
        .slice(0, 12)
        .map((product) => withCostStatus({
          ...product,
          total: product.revenue + product.profit,
          marginRate: product.revenue ? (product.profit / product.revenue) * 100 : 0,
        }));

      return withCostStatus({
        ...item,
        products: undefined,
        productBreakdown: products,
        total: item.revenue + item.profit,
        marginRate: item.revenue ? (item.profit / item.revenue) * 100 : 0,
      });
    }), 'revenue', Number.MAX_SAFE_INTEGER),
    paymentStats: sortBy([...paymentMap.values()].map((item) => ({
      ...item,
      history: [...(item.history || [])]
        .sort((a, b) => toNumber(b.sortTime) - toNumber(a.sortTime))
        .slice(0, 40),
    })), 'value', 10),
    userStats: sortBy([...userMap.values()].map((item) => ({
      ...item,
      margin: item.revenue - item.cost,
      averageTicket: item.salesCount ? item.revenue / item.salesCount : 0,
    })), 'revenue', 12),
    hourStats: [...hourMap.values()].sort((a, b) => a.key.localeCompare(b.key)),
    weekdayStats: [...weekdayMap.values()],
    typeStats: sortBy([...typeMap.values()], 'revenue', 4),
  };
};

// Cada período conserva las mismas ventas filtradas. La comparación solo necesita
// los totales del anterior. Abrir Socios tampoco requiere rehacer sus rankings.
const analyzeSalesPeriod = ({ transactions, expenses, range, filters, lookups, resolveTransactionDate }) => {
  const isHourlyRange = ['today', 'yesterday', '3d'].includes(filters.preset);
  const { filteredTransactions, filteredExpenses, stats } = buildSalesDataset({
    transactions, expenses, range, filters, lookups, resolveTransactionDate,
  });
  let detail, clients;
  const getDetail = () => detail ??= buildPeriodDetails(filteredTransactions, filteredExpenses, lookups, isHourlyRange);
  const getClients = () => clients ??= buildPeriodClients(filteredTransactions);
  const { revenue, cost, discountImpact, expenses: totalExpenses, salesCount, averageTicket } = stats;
  // Sumar lo cobrado por venta conserva el redondeo de los descuentos proporcionales.
  const theoreticalProfit = filteredTransactions.reduce((sum, tx) => sum + toNumber(tx.theoreticalProfit), 0);
  const profit = filteredTransactions.reduce((sum, tx) => sum + toNumber(tx.profit), 0) - totalExpenses;
  return {
    stats: {
      revenue,
      cost,
      business: buildBusinessResult({ revenue, cost, discountImpact, expenses: filteredExpenses }),
      get costBasis() { return getDetail().periodCostBasis; },
      get costStatus() { return getCostBasisStatus(getDetail().periodCostBasis, cost); },
      discounts: stats.itemDiscountImpact,
      discountImpact,
      theoreticalProfit,
      theoreticalNet: theoreticalProfit - totalExpenses,
      expenses: totalExpenses,
      profit,
      salesCount,
      averageTicket,
      get quantitySold() { return getDetail().quantitySold; },
      get posBagCount() { return getDetail().posBagStats.count; },
      get posBagRevenue() { return getDetail().posBagStats.revenue; },
      get posBagSalesCount() { return getDetail().posBagStats.salesCount; },
    },
    getDetail,
    getClients,
    isHourlyRange,
    filteredTransactions,
    filteredExpenses,
  };
};

// Adjuntar las demás fuentes sin evaluar los getters del período anterior.
const composePeriod = (sales, range, { budgets, orders, closures, members, filters, lookups }) => {
  const { stats, getDetail, getClients, isHourlyRange, filteredTransactions, filteredExpenses } = sales;
  let memberStats, filteredBudgets, filteredOrders, filteredClosures;
  return {
    stats,
    get posBagStats() { return getDetail().posBagStats; },
    filteredTransactions,
    filteredExpenses,
    get filteredBudgets() { return filteredBudgets ??= filterBusinessRecords(budgets, range, filters, lookups); },
    get filteredOrders() { return filteredOrders ??= filterBusinessRecords(orders, range, filters, lookups); },
    get filteredClosures() { return filteredClosures ??= filterClosureRecords(closures, range, filters); },
    get dailySeries() { return getDetail().periodSeries; },
    get periodSeries() { return getDetail().periodSeries; },
    periodMode: isHourlyRange ? 'hour' : 'day',
    periodLabel: isHourlyRange ? 'horario' : 'día',
    periodLabelPlural: isHourlyRange ? 'horarios' : 'días',
    get allProductStats() { return getDetail().allProductStats; },
    get productStats() { return getDetail().productStats; },
    get categoryStats() { return getDetail().categoryStats; },
    get paymentStats() { return getDetail().paymentStats; },
    get userStats() { return getDetail().userStats; },
    get clientStats() { return getClients().clientStats; },
    get finalConsumerStats() { return getClients().finalConsumerStats; },
    get memberStats() { return memberStats ??= buildMemberCreationStats(members, range, filters); },
    get hourStats() { return getDetail().hourStats; },
    get weekdayStats() { return getDetail().weekdayStats; },
    get typeStats() { return getDetail().typeStats; },
  };
};

const buildStockStats = (activeProducts, now = new Date()) => {
  const totalCost = activeProducts.reduce((sum, product) => sum + toNumber(product.purchasePrice) * toNumber(product.stock), 0);
  const totalRetail = activeProducts.reduce((sum, product) => sum + toNumber(product.price) * toNumber(product.stock), 0);
  const lowStock = activeProducts.filter(isLowStockProduct).sort((a, b) => toNumber(a.stock) - toNumber(b.stock));
  const outOfStock = activeProducts.filter((product) => toNumber(product.stock) <= 0);
  const today = startOfDay(now);
  const expiring = activeProducts
    .filter((product) => product.expiration_date)
    .map((product) => {
      const expirationInfo = getProductExpirationInfo(product.expiration_date, today);
      return {
        ...product,
        daysUntil: expirationInfo?.daysUntil ?? null,
      };
    })
    .filter((product) => product.daysUntil !== null && product.daysUntil <= 14)
    .sort((a, b) => a.daysUntil - b.daysUntil);

  return {
    activeProducts: activeProducts.length,
    totalCost,
    totalRetail,
    projectedMargin: totalRetail - totalCost,
    lowStock,
    outOfStock,
    expiring,
  };
};

const buildOrderStats = ({ filteredOrders, filteredBudgets }) => {
  const byStatus = new Map();

  filteredOrders.forEach((order) => {
    const status = order.status || 'Pendiente';
    addToMap(byStatus, status, { name: status, count: 0, total: 0, pending: 0 }, (current) => ({
      count: current.count + 1,
      total: current.total + toNumber(order.totalAmount),
      pending: current.pending + toNumber(order.remainingAmount),
    }));
  });

  const totalOrders = filteredOrders.reduce((sum, order) => sum + toNumber(order.totalAmount), 0);
  const totalBudgets = filteredBudgets.reduce((sum, budget) => sum + toNumber(budget.totalAmount), 0);
  const pendingAmount = filteredOrders.reduce((sum, order) => sum + toNumber(order.remainingAmount), 0);

  return {
    ordersCount: filteredOrders.length,
    budgetsCount: filteredBudgets.length,
    totalOrders,
    totalBudgets,
    pendingAmount,
    conversionRate: filteredBudgets.length ? (filteredOrders.filter((order) => order.budgetId).length / filteredBudgets.length) * 100 : 0,
    byStatus: sortBy([...byStatus.values()], 'total', 10),
  };
};

const buildClosureStats = ({ filteredClosures }) => {
  const manual = filteredClosures.filter((closure) => !String(closure.type || '').toLowerCase().includes('autom')).length;
  const automatic = filteredClosures.length - manual;
  return {
    count: filteredClosures.length,
    manual,
    automatic,
    totalSales: filteredClosures.reduce((sum, closure) => sum + toNumber(closure.totalSales), 0),
    netProfit: filteredClosures.reduce((sum, closure) => sum + toNumber(closure.netProfit), 0),
    averageTicket: filteredClosures.length
      ? filteredClosures.reduce((sum, closure) => sum + toNumber(closure.averageTicket), 0) / filteredClosures.length
      : 0,
  };
};

const buildRecommendations = ({ current, previous, stockStats, stockInsights, rangeDays, orderStats, members }) => {
  const recommendations = [];
  const revenueChange = calculateChange(current.stats.revenue, previous.stats.revenue);
  const profitChange = calculateChange(current.stats.business.businessProfit, previous.stats.business.businessProfit);
  const peakHour = sortBy(current.hourStats, 'salesCount', 1)[0];
  // Todos los productos vendidos, no solo el top 20. Sin costo cargado no se puede saber el margen.
  const lowMarginProducts = (current.allProductStats || [])
    .filter((product) => product.revenue > 0 && product.costStatus !== 'missing' && product.marginRate < LOW_MARGIN_RATE)
    .sort((a, b) => a.marginRate - b.marginRate);

  // Solo lo que se vende: "939 sin stock" incluía productos que nadie compra.
  if (stockInsights.restock.length) {
    const alreadyOut = stockInsights.restock.filter((row) => row.stock <= 0).length;
    recommendations.push({
      tone: 'danger',
      title: 'Reponer lo que se vende',
      detail: `${stockInsights.restock.length} productos con ventas se agotan en menos de ${stockInsights.restockDays} días${alreadyOut ? ` (${alreadyOut} ya sin stock)` : ''}.`,
      section: 'stock',
    });
  } else if (stockStats.lowStock.length) {
    recommendations.push({
      tone: 'warning',
      title: 'Stock bajo',
      detail: `${stockStats.lowStock.length} productos bajo el mínimo (${LOW_STOCK_UNITS} u. o ${LOW_STOCK_GRAMS} g).`,
      section: 'stock',
    });
  }

  // En rangos cortos casi todo figura "sin ventas": recién desde una semana dice algo.
  if (rangeDays >= 7 && stockInsights.unsoldCapital > 0) {
    recommendations.push({
      tone: 'info',
      title: 'Plata parada en stock',
      detail: `${formatCurrency(stockInsights.unsoldCapital)} a costo en ${stockInsights.unsold.length} productos que no se vendieron en el período.`,
      section: 'stock',
    });
  }

  if (stockStats.expiring.length) {
    recommendations.push({
      tone: 'warning',
      title: 'Productos por vencer',
      detail: `${stockStats.expiring.length} productos vencen o vencieron dentro de la ventana de 14 días.`,
      section: 'stock',
    });
  }

  if (revenueChange < -15) {
    recommendations.push({
      tone: 'warning',
      title: 'Caída de ventas',
      detail: `El ingreso bajó ${formatNumber(Math.abs(revenueChange), 1)}% contra el período anterior.`,
      section: 'sales',
    });
  } else if (revenueChange > 15) {
    recommendations.push({
      tone: 'success',
      title: 'Ventas en crecimiento',
      detail: `El ingreso subió ${formatNumber(revenueChange, 1)}% contra el período anterior.`,
      section: 'sales',
    });
  }

  if (profitChange < -15) {
    recommendations.push({
      tone: 'danger',
      title: 'Bajó la ganancia del negocio',
      detail: `La ganancia del negocio bajó ${formatNumber(Math.abs(profitChange), 1)}%. Mirá sueldos, gastos fijos y descuentos.`,
      section: 'profit',
    });
  }

  if (lowMarginProducts.length) {
    const worst = lowMarginProducts[0];
    recommendations.push({
      tone: 'warning',
      title: 'Margen bajo',
      detail: lowMarginProducts.length === 1
        ? `${worst.name} deja ${formatNumber(worst.marginRate, 1)}% de margen.`
        : `${lowMarginProducts.length} productos dejan menos de ${LOW_MARGIN_RATE}% de margen. El peor: ${worst.name} (${formatNumber(worst.marginRate, 1)}%).`,
      section: 'products',
    });
  }

  if (peakHour) {
    recommendations.push({
      tone: 'info',
      title: 'Horario fuerte',
      detail: `${peakHour.label} concentra ${peakHour.salesCount} ventas por ${formatCurrency(peakHour.revenue)}.`,
      section: 'sales',
    });
  }

  const otherExpenses = current.stats.business.byType.other;
  if (otherExpenses > 0 && current.stats.expenses > 0 && otherExpenses / current.stats.expenses > 0.2) {
    recommendations.push({
      tone: 'warning',
      title: 'Gastos sin tipo',
      detail: `${formatCurrency(otherExpenses)} están cargados como "Otros". Pasalos a Sueldos, Proveedores, Fijos o Retiros para que la ganancia sea exacta.`,
      section: 'profit',
    });
  }

  if (orderStats.pendingAmount > 0) {
    recommendations.push({
      tone: 'info',
      title: 'Pedidos con saldo',
      detail: `Hay ${formatCurrency(orderStats.pendingAmount)} pendientes de cobrar en pedidos filtrados.`,
      section: 'orders',
    });
  }

  if ((members || []).length > 0 && current.clientStats.length === 0) {
    recommendations.push({
      tone: 'info',
      title: 'Activar socios',
      detail: 'No hay ventas asociadas a socios en este rango. Puede servir una acción de fidelización.',
      section: 'clients',
    });
  }

  return recommendations.slice(0, 8);
};

export default function useMetricsData({
  transactions = EMPTY_ROWS,
  dailyLogs = EMPTY_ROWS,
  expenses = EMPTY_ROWS,
  pastClosures = EMPTY_ROWS,
  inventory = EMPTY_ROWS,
  members = EMPTY_ROWS,
  budgets = EMPTY_ROWS,
  orders = EMPTY_ROWS,
  filters = EMPTY_FILTERS,
}) {
  const calendarDay = useCalendarDay();
  // Lo que no depende de los filtros se arma una sola vez por cambio de datos.
  const { metricTransactions, resolveTransactionDate } = useMemo(() => {
    // Las ventas de ambos períodos y las consultas posteriores comparten fechas.
    const dates = new Map();
    return {
      metricTransactions: mergeTransactionsWithLogSales(transactions, dailyLogs),
      resolveTransactionDate(tx) {
        if (!dates.has(tx)) dates.set(tx, getTransactionDate(tx));
        return dates.get(tx);
      },
    };
  }, [transactions, dailyLogs]);
  const lookups = useMemo(() => buildInventoryLookups(inventory), [inventory]);
  // El resumen no usa los selectores. Ordenarlos una sola vez por cambio de
  // datos, cuando haya tiempo libre o cuando el usuario los necesite.
  const catalog = useMemo(
    () => prepareOptions(makeCatalogOptions({ transactions: metricTransactions, inventory, lookups })),
    [metricTransactions, inventory, lookups],
  );
  const filterOptions = useMemo(
    () => prepareOptions(makeFilterOptions({ catalog, members, orders, budgets })),
    [catalog, members, orders, budgets],
  );
  const activeProducts = useMemo(() => getActiveStockProducts(inventory), [inventory]);
  const stockStats = useMemo(() => buildStockStats(activeProducts, parseAnyDate(calendarDay)), [activeProducts, calendarDay]);

  const sales = useMemo(() => {
    const range = makeRange(filters, parseAnyDate(calendarDay));
    const previousRange = makePreviousRange(range);
    const data = { transactions: metricTransactions, expenses, filters, lookups, resolveTransactionDate };
    const current = analyzeSalesPeriod({ ...data, range });
    const previous = analyzeSalesPeriod(previousRange.isComparable
      ? { ...data, range: previousRange }
      : { transactions: EMPTY_ROWS, expenses: EMPTY_ROWS, range: previousRange, filters, lookups });
    const firstSaleDate = current.filteredTransactions.reduce(
      (first, tx) => (tx.metricDate && (!first || tx.metricDate < first) ? tx.metricDate : first),
      null,
    );
    const canComparePreviousRange = Boolean(previousRange.isComparable);
    const getComparableChange = (currentValue, previousValue) =>
      canComparePreviousRange ? calculateChange(currentValue, previousValue) : null;

    return {
      range,
      previousRange,
      canComparePreviousRange,
      firstSaleDate,
      current,
      previous,
      changes: {
        revenue: getComparableChange(current.stats.revenue, previous.stats.revenue),
        grossProfit: getComparableChange(
          current.stats.revenue - current.stats.cost,
          previous.stats.revenue - previous.stats.cost,
        ),
        profit: getComparableChange(current.stats.profit, previous.stats.profit),
        businessProfit: getComparableChange(current.stats.business.businessProfit, previous.stats.business.businessProfit),
        salesCount: getComparableChange(current.stats.salesCount, previous.stats.salesCount),
        averageTicket: getComparableChange(current.stats.averageTicket, previous.stats.averageTicket),
        expenses: getComparableChange(current.stats.expenses, previous.stats.expenses),
      },
    };
  }, [metricTransactions, resolveTransactionDate, lookups, expenses, filters, calendarDay]);

  const rangeDays = getRangeDays(sales.range, sales.firstSaleDate);
  const stockInsights = useMemo(() => buildStockInsights({
    activeProducts, productStats: sales.current.getDetail().allProductStats, rangeDays,
  }), [activeProducts, sales, rangeDays]);

  return useMemo(() => {
    const { range, previousRange, canComparePreviousRange, changes } = sales;
    const records = { budgets, orders, closures: pastClosures, members, filters, lookups };
    const current = composePeriod(sales.current, range, records);
    const previous = composePeriod(sales.previous, previousRange, canComparePreviousRange
      ? records
      : { budgets: EMPTY_ROWS, orders: EMPTY_ROWS, closures: EMPTY_ROWS, members: EMPTY_ROWS, filters, lookups });
    let orderStats, closureStats, recommendations;
    const getOrderStats = () => orderStats ??= buildOrderStats(current);
    return {
      range,
      previousRange,
      canComparePreviousRange,
      inventoryLookups: lookups,
      get filterOptions() { return filterOptions.value; },
      prepareFilterBatch: filterOptions.prepareBatch,
      current,
      previous,
      stockStats,
      stockInsights,
      rangeDays,
      get orderStats() { return getOrderStats(); },
      get closureStats() { return closureStats ??= buildClosureStats(current); },
      get recommendations() {
        return recommendations ??= buildRecommendations({
          current, previous, stockStats, stockInsights, rangeDays, orderStats: getOrderStats(), members,
        });
      },
      changes,
    };
  }, [sales, lookups, filterOptions, stockStats, stockInsights, rangeDays, pastClosures, members, budgets, orders, filters]);
}
