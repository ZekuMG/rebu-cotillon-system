// src/views/HistoryView.jsx
// REFACTOR: Interfaz de Historial consolidada y optimizada (filtros, celdas inline, UI premium)

import React, { useEffect, useMemo, useState } from 'react';
import {
  History,
  Trash2,
  Edit2,
  XCircle,
  Eye,
  X,
  Search,
  ArrowUpDown,
  FileText,
  UserX,
  Calendar,
  Filter,
  RotateCcw,
  RefreshCw,
  Gift,
  Plus,
  Download,
  TrendingDown,
  DollarSign,
  Tag,
} from 'lucide-react';
import { PAYMENT_METHODS } from '../data';
import { hasPermission } from '../utils/userPermissions';
import { formatDateAR, formatNumber, formatTimeFullAR, isVentaLog, getVentaTotal, isTestRecord } from '../utils/helpers';
import { parseDateTimeValue as parseHistoryDateTime } from '../utils/dateParsing.js';
import { getTransactionDate } from '../utils/salesMetricsCore';
import { FancyPrice } from '../components/FancyPrice';
import AsyncActionButton from '../components/AsyncActionButton';
import { TransactionDetailModal } from '../components/modals/HistoryModals';
import { resolveUserPresentation } from '../utils/userPresentation';
import {
  getPaymentBreakdownDisplayItems,
  getPaymentSummary,
  matchesPaymentFilter,
  normalizePaymentBreakdown,
} from '../utils/paymentBreakdown';
import {
  buildFallbackFilterOptionFromKey,
  buildUnifiedUserFilterOptions,
  matchesUnifiedUserFilter,
} from '../utils/userFilters';
import {
  getTodayInBuenosAires, matchesHistoryDateRange, resolveHistoryDateRange, selectPageWindowExtras,
} from '../utils/historyServerQuery';
import { EXPENSE_CATEGORY_OPTIONS } from '../utils/expenseTypes';
import { getExpensePaymentBreakdown } from '../utils/expensePayments';
import { formatLocalDateInputValue, getExpenseHistoryDate } from '../utils/expenseDates';
import useHistoryTransactionsFeed from '../hooks/useHistoryTransactionsFeed';
import useCalendarDay from '../hooks/useCalendarDay';
import useIncrementalFeed from '../hooks/useIncrementalFeed';
import HistoryUserFilter from '../components/history/HistoryUserFilter';
import SaleDocumentationButton from '../components/history/SaleDocumentationButton';
import { canDocumentSale } from '../utils/saleDocumentation';
import { supabase } from '../supabase/client';

const getTransactionSortDate = getTransactionDate;
const getLogSortDate = getTransactionDate;

const getDateRangeWarning = (from, to, range) => {
  if (from && to && from > to) return 'La fecha «Desde» no puede ser posterior a «Hasta».';
  if (range.start && range.end && range.start > range.end) {
    return 'Las fechas no coinciden con el período elegido. Cambiá el período o las fechas.';
  }
  return '';
};

const normalizeHistoryAction = (value = '') =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

const isSaleModificationLog = (log = {}) => {
  const action = normalizeHistoryAction(log.action);
  return action === 'venta modificada' || (action.includes('modificaci') && action.includes('pedido'));
};

const getSaleLogTransactionId = (log = {}) =>
  log.details?.transactionId || log.details?.id || log.details?.oldTransactionId || null;

const getFirstFiniteNumber = (...values) => {
  for (const value of values) {
    if (value === undefined || value === null || value === '') continue;
    const numericValue = Number(value);
    if (Number.isFinite(numericValue)) return numericValue;
  }
  return 0;
};

const getVoidedSaleOriginalSortDate = (voidLog, creationLog) => {
  const originalCreatedAt = voidLog?.details?.originalCreatedAt || voidLog?.details?.createdAt || null;
  if (originalCreatedAt) {
    const originalCreatedAtDate = parseHistoryDateTime(originalCreatedAt, voidLog?.details?.originalTimestamp);
    if (originalCreatedAtDate) return originalCreatedAtDate;
  }

  return (
    parseHistoryDateTime(voidLog?.details?.originalDate, voidLog?.details?.originalTimestamp) ||
    parseHistoryDateTime(creationLog?.date, creationLog?.timestamp) ||
    parseHistoryDateTime(voidLog?.details?.date, voidLog?.details?.timestamp) ||
    parseHistoryDateTime(voidLog?.date, voidLog?.timestamp)
  );
};

const HISTORY_PAGE_SIZE = 50;
const EMPTY_EXPENSES = [];
// 3890 -> "3.890". El encabezado ahora muestra el total de TODA la base, asi
// que los numeros dejaron de ser de dos cifras.
const historyCountFormat = new Intl.NumberFormat('es-AR');
const expenseDateFormat = new Intl.DateTimeFormat('es-AR');
const expenseTimeFormat = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit' });
const formatHistoryCount = (value) => historyCountFormat.format(Number(value) || 0);
const HEADER_CONTROL_CLASS = 'history-control';
const HEADER_ICON_CONTROL_CLASS = `${HEADER_CONTROL_CLASS} history-control--icon`;
const HEADER_BUTTON_CLASS = `${HEADER_CONTROL_CLASS} history-button`;
const normalizeSearchText = (value = '') =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
const getSearchTokens = (query = '') => normalizeSearchText(query).split(/\s+/).filter(Boolean);
const getClientSearchText = (client) =>
  typeof client === 'string' ? client : [client?.name, client?.memberNumber].filter(Boolean).join(' ');
const getHistorySearchHaystack = (tx) =>
  normalizeSearchText([
    tx.id,
    tx.user,
    tx.payment,
    tx.date,
    tx.total,
    getClientSearchText(tx.client),
    tx.memberName,
    tx.memberNumber,
    ...(tx.items || []).flatMap((item) => [
      item.title,
      item.product_title,
      item.name,
      item.category,
    ]),
  ].filter(Boolean).join(' '));
const historySearchTexts = new WeakMap();
const matchesHistorySearchQuery = (tx, tokens) => {
  if (tokens.length === 0) return true;
  if (!historySearchTexts.has(tx)) historySearchTexts.set(tx, getHistorySearchHaystack(tx));
  const haystack = historySearchTexts.get(tx);
  return tokens.every((token) => haystack.includes(token));
};
const UNCATEGORIZED_LABEL = 'Sin categoria';
const normalizeCategoryFilterText = (value = '') => normalizeSearchText(value);
const splitCategoryText = (value = '') =>
  String(value || '')
    .split(',')
    .map((category) => category.trim())
    .filter(Boolean);
const getHistoryItemCategoryLabels = (item = {}, product = null) => {
  const fromItemCategories = Array.isArray(item.categories)
    ? item.categories.map((category) => String(category || '').trim()).filter(Boolean)
    : [];
  if (fromItemCategories.length > 0) return fromItemCategories;

  const fromProductCategories = Array.isArray(product?.categories)
    ? product.categories.map((category) => String(category || '').trim()).filter(Boolean)
    : [];
  if (fromProductCategories.length > 0) return fromProductCategories;

  const fromText = splitCategoryText(item.category || product?.category || '');
  return fromText.length > 0 ? fromText : [UNCATEGORIZED_LABEL];
};
const getHistoryInventoryProduct = (item = {}, inventory = []) => {
  const itemProductId = item.productId || item.product_id || item.id;
  const itemTitle = String(item.title || item.product_title || item.name || '').trim();
  return (inventory || []).find(
    (product) =>
      (itemProductId !== undefined && itemProductId !== null && String(product.id) === String(itemProductId)) ||
      (itemTitle && product.title === itemTitle),
  );
};
const matchesHistoryCategoryFilter = (item = {}, inventory = [], filterCategory = '') => {
  const normalizedFilter = normalizeCategoryFilterText(filterCategory);
  if (!normalizedFilter) return true;

  const invProduct = getHistoryInventoryProduct(item, inventory);
  return getHistoryItemCategoryLabels(item, invProduct).some(
    (category) => normalizeCategoryFilterText(category) === normalizedFilter,
  );
};
const isRedemptionItem = (item = {}) =>
  Boolean(item.isReward || item.is_reward || /^canje\s*:/i.test(String(item.title || item.product_title || item.name || '')));
const getHistoryItemTitle = (item = {}) =>
  String(item.title || item.product_title || item.name || 'Producto')
    .replace(/^canje\s*:\s*/i, '')
    .trim() || 'Canje';
const formatHistoryQuantity = (item, quantity = item.qty ?? item.quantity) =>
  item.product_type === 'weight' || item.isWeight === true
    ? `${formatNumber(quantity)} g`
    : `${quantity ?? 1}x`;

const HistoryUserName = ({ user, userCatalog }) => {
  const { displayName, nameColor } = resolveUserPresentation(user, userCatalog);
  return (
    <span className="inline-flex max-w-[clamp(130px,13vw,240px)] items-center gap-1.5 text-[11px] font-semibold text-slate-700" title={displayName}>
      <span aria-hidden="true" className="history-user-dot" style={{ backgroundColor: nameColor }} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{displayName}</span>
    </span>
  );
};

const getHistoryBadgeUser = (tx) => {
  const normalizedRole = String(tx?.userRole || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  const normalizedName = String(tx?.user || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

  const isLegacyCajaLike =
    !tx?.userId &&
    (
      ['owner', 'seller'].includes(normalizedRole) ||
      ['dueno', 'duenio', 'dueño', 'vendedor', 'caja', 'seller'].includes(normalizedName)
    );

  if (isLegacyCajaLike) {
    return { role: 'seller', name: 'Caja' };
  }

  return { id: tx?.userId, role: tx?.userRole, name: tx?.user };
};

const filterHistoryTransactions = ({
  transactions,
  dateRange,
  filterPayment,
  filterCategory,
  searchQuery,
  sortOrder,
  inventory,
  selectedUserFilter,
  userCatalog,
}) => {
  let txList = [...transactions];
  const isSearchingTest = searchQuery.toLowerCase().trim() === 'test';

  txList = txList.filter((tx) => {
    if (tx.isTest) return isSearchingTest;
    return !isSearchingTest;
  });

  if (dateRange.start || dateRange.end) {
    txList = txList.filter((tx) => matchesHistoryDateRange(tx.sortDate, dateRange));
  }

  if (filterPayment) {
    txList = txList.filter((tx) =>
      matchesPaymentFilter(
        tx.paymentBreakdown,
        filterPayment,
        tx.payment,
        tx.installments,
        tx.cashReceived,
        tx.cashChange,
        tx.total,
      ),
    );
  }

  if (selectedUserFilter) {
    txList = txList.filter((tx) => matchesUnifiedUserFilter(tx, selectedUserFilter, userCatalog));
  }

  if (filterCategory) {
    txList = txList.filter((tx) =>
      (tx.items || []).some((item) => matchesHistoryCategoryFilter(item, inventory, filterCategory)),
    );
  }

  if (searchQuery.trim() && !isSearchingTest) {
    const tokens = getSearchTokens(searchQuery);
    txList = txList.filter((tx) => matchesHistorySearchQuery(tx, tokens));
  }

  txList.sort((a, b) => {
    const dateA = a.sortDate?.getTime() || 0;
    const dateB = b.sortDate?.getTime() || 0;
    if (dateA !== dateB) return sortOrder === 'desc' ? dateB - dateA : dateA - dateB;
    return sortOrder === 'desc' ? b.id - a.id : a.id - b.id;
  });

  return txList;
};export default function HistoryView({
  transactions,
  expenses = EMPTY_EXPENSES,
  dailyLogs,
  inventory,
  currentUser,
  userCatalog,
  members,
  isLoading = false,
  emptyStateMessage = '',
  onDeleteTransaction,
  onEditTransaction,
  onOpenSaleDocumentation,
  documentationRevision = 0,
  onRestoreTransaction,
  onOpenExpenseModal,
  onViewExpense,
  setTransactions: _setTransactions,
  setDailyLogs: _setDailyLogs,
  showNotification: _showNotification,
  onViewTicket,
  navigationRequest,
  onSoftReload,
  isActive = false,
  enableCloudFeed = isActive,
}) {
  const getComboIncludedItems = (item) => {
    if (!item?.isCombo || !Array.isArray(item.productsIncluded) || item.productsIncluded.length === 0) return [];
    const comboQty = Number(item.quantity || item.qty || 1);
    return item.productsIncluded.map((includedItem) => ({
      ...includedItem,
      appliedQuantity: Number(includedItem.quantity || includedItem.qty || 1) * comboQty,
    }));
  };

  // Sección activa: Ventas vs Gastos
  const [historySection, setHistorySection] = useState('sales'); // 'sales' | 'expenses'
  const [hasOpenedExpenses, setHasOpenedExpenses] = useState(false);
  const canManageExpenses = hasPermission(currentUser, 'extras.expenses.manage');

  // Estados de filtros para Ventas
  const [viewMode, setViewMode] = useState('all');
  const [filterDateStart, setFilterDateStart] = useState('');
  const [filterDateEnd, setFilterDateEnd] = useState('');
  const [filterPayment, setFilterPayment] = useState('');
  const [filterUser, setFilterUser] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState('desc');
  const calendarDay = useCalendarDay();
  const salesDay = viewMode === 'all' ? null : getTodayInBuenosAires();
  const salesRange = useMemo(() => resolveHistoryDateRange({
    viewMode, dateStart: filterDateStart, dateEnd: filterDateEnd, today: salesDay,
  }), [viewMode, filterDateStart, filterDateEnd, salesDay]);
  // Una página pertenece a un filtro. Descartarla antes del efecto que consulta
  // evita pedir primero la página anterior con el orden o la búsqueda nuevos.
  const salesFilterKey = JSON.stringify([
    viewMode, salesDay, filterDateStart, filterDateEnd, filterPayment, filterUser, filterCategory, searchQuery, sortOrder,
  ]);
  const [salesPage, setSalesPage] = useState(null);
  const currentPage = salesPage?.key === salesFilterKey ? salesPage.number : 1;
  if (salesPage && salesPage.key !== salesFilterKey) setSalesPage(null);
  const goToSalesPage = (number) => setSalesPage(number === 1 ? null : { key: salesFilterKey, number });
  const canEditSale = hasPermission(currentUser, 'history.editSale');
  const canVoidSale = hasPermission(currentUser, 'history.voidSale');
  const canRestoreSale = hasPermission(currentUser, 'history.restoreSale');
  const canDeleteSale = hasPermission(currentUser, 'history.deleteSale');
  const hasHistoryActions = true;

  // Estados de filtros para Gastos
  const [expenseSearchQuery, setExpenseSearchQuery] = useState('');
  const [expenseViewMode, setExpenseViewMode] = useState('all');
  const [expenseDateStart, setExpenseDateStart] = useState('');
  const [expenseDateEnd, setExpenseDateEnd] = useState('');
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState('');
  const [expensePaymentFilter, setExpensePaymentFilter] = useState('');
  const [expenseUserFilter, setExpenseUserFilter] = useState('');
  const [expenseSortOrder, setExpenseSortOrder] = useState('date_desc');
  const [expenseCurrentPage, setExpenseCurrentPage] = useState(1);

  // Modal de detalle
  const [selectedTx, setSelectedTx] = useState(null);
  const [isSoftReloading, setIsSoftReloading] = useState(false);
  const [historyReloadKey, setHistoryReloadKey] = useState(0);

  // El filtro de vendedor que viaja a la base se arma SOLO con el catalogo de
  // usuarios y la clave elegida, nunca con las ventas ya cargadas. Si dependiera
  // de las filas visibles, el filtro necesitaria la lista y la lista necesitaria
  // el filtro, y no habria forma de pedir la primera pagina.
  const userFilterQueryOption = useMemo(() => {
    if (!filterUser) return null;

    const options = buildUnifiedUserFilterOptions({
      catalogUsers: userCatalog?.all,
      userCatalog,
      includeBaseBuckets: true,
    });

    return (
      options.find((option) => option.key === filterUser)
      || buildFallbackFilterOptionFromKey(filterUser)
      || null
    );
  }, [filterUser, userCatalog]);

  // Con la nube prendida manda el servidor: filtra, ordena, cuenta y pagina el.
  // Sin nube (modo local o solo lectura) sigue vivo el camino viejo, que filtra
  // en el navegador sobre lo que haya en memoria.
  // Ocultar la pestaña pausa las consultas, sin cambiar de fuente ni
  // reconstruir el historial local mientras se usa otra sección.
  const isServerBackedHistory = Boolean(enableCloudFeed);

  const {
    transactions: remoteTransactions,
    logs: remoteHistoryLogs,
    orphanLogIds,
    totals: remoteTotals,
    isLoading: isRemoteTransactionsLoading,
  } = useHistoryTransactionsFeed({
    enabled: isServerBackedHistory,
    isActive,
    page: currentPage,
    pageSize: HISTORY_PAGE_SIZE,
    sortOrder,
    // Usar exactamente los mismos límites que las ventas locales y reconstruidas.
    filterDateStart: salesRange.start,
    filterDateEnd: salesRange.end,
    filterPayment,
    filterCategory,
    searchQuery,
    selectedUserFilter: userFilterQueryOption,
    inventory,
    reloadKey: historyReloadKey,
    pageReloadKey: transactions?.length || 0,
  });

  const combinedHistoryLogs = useMemo(() => {
    const byId = new Map();
    [...(dailyLogs || []), ...(remoteHistoryLogs || [])].forEach((log) => {
      const key = String(log?.id ?? `${log?.action || 'log'}:${log?.created_at || log?.date || ''}:${log?.timestamp || ''}`);
      if (!byId.has(key)) byId.set(key, log);
    });
    return Array.from(byId.values());
  }, [dailyLogs, remoteHistoryLogs]);

  const latestSaleModificationLogsById = useMemo(() => {
    const byId = new Map();
    (combinedHistoryLogs || []).forEach((log) => {
      if (!isSaleModificationLog(log) || !log.details) return;
      const txId = getSaleLogTransactionId(log);
      if (!txId) return;

      const sortDate = getLogSortDate(log);
      const currentEntry = byId.get(String(txId));
      if (!currentEntry || (sortDate?.getTime() ?? 0) >= (currentEntry.sortDate?.getTime() ?? 0)) {
        byId.set(String(txId), { log, sortDate });
      }
    });
    return byId;
  }, [combinedHistoryLogs]);

  const logVoidedTransactionIds = useMemo(() => {
    const ids = new Set();
    (combinedHistoryLogs || []).forEach((log) => {
      if (log.action !== 'Venta Anulada') return;
      const txId = log.details?.id || log.details?.transactionId;
      if (txId) ids.add(String(txId));
    });
    return ids;
  }, [combinedHistoryLogs]);

  const logDeletedTransactionIds = useMemo(() => {
    const ids = new Set();
    (combinedHistoryLogs || []).forEach((log) => {
      if (!['Borrado Permanente', 'Venta Eliminada'].includes(log.action)) return;
      const txId = log.details?.transactionId || log.details?.id;
      if (txId) ids.add(String(txId));
    });
    return ids;
  }, [combinedHistoryLogs]);

  // =====================================================
  // TRANSACCIONES HIST?RICAS (desde logs)
  // =====================================================
  const historicTransactions = useMemo(() => {
    const txList = [];
    const activeIds = new Set([
      ...(transactions || []).map(t => String(t.id)),
      ...(remoteTransactions || []).map(t => String(t.id)),
    ]);
    const voidedIds = new Set();
    const restoredSourceIds = new Set();
    const permanentlyDeletedIds = new Set();
    const permanentlyDeletedLogs = new Map();
    const saleCreationLogsById = new Map();

    (combinedHistoryLogs || []).forEach(log => {
      if (isVentaLog(log) && log.details) {
        const creationTxId = String(log.details.transactionId || log.details.id || log.id);
        if (creationTxId && !saleCreationLogsById.has(creationTxId)) {
          saleCreationLogsById.set(creationTxId, log);
        }
      }
      if (log.action === 'Venta Anulada' && log.details?.id) {
        voidedIds.add(String(log.details.id));
      }
      if (log.action === 'Venta Restaurada' && log.details?.oldTransactionId) {
        restoredSourceIds.add(String(log.details.oldTransactionId));
      }
      //  FIX: Actualizamos el nombre a "Venta Eliminada"
      const deletedTxId = log.details?.transactionId || log.details?.id;
      if ((log.action === 'Borrado Permanente' || log.action === 'Venta Eliminada') && deletedTxId) {
        const normalizedDeletedTxId = String(deletedTxId);
        permanentlyDeletedIds.add(normalizedDeletedTxId);
        permanentlyDeletedLogs.set(normalizedDeletedTxId, log);
      }
    });

    permanentlyDeletedLogs.forEach((log, txId) => {
      const logDate = getLogSortDate(log);
      if (!logDate) return;

      const safeTotal = Number(log.details?.total) || getVentaTotal(log.details) || 0;

      txList.push({
        id: txId,
        date: log.date,
        timestamp: log.timestamp,
        fullDate: `${log.date}, ${log.timestamp || '00:00'}:00`,
        user: log.user,
        userId: log.userId || null,
        userRole: log.userRole || null,
        items: log.details?.items || [],
        payment: log.details?.payment || 'N/A',
        paymentBreakdown: normalizePaymentBreakdown(
          log.details?.paymentBreakdown,
          log.details?.payment,
          log.details?.installments,
          log.details?.cashReceived,
          log.details?.cashChange,
          safeTotal,
        ),
        cashReceived: Number(log.details?.cashReceived || 0),
        cashChange: Number(log.details?.cashChange || 0),
        installments: log.details?.installments || 0,
        total: safeTotal,
        client: log.details?.client || log.details?.memberName || null,
        memberNumber: log.details?.memberNumber || log.details?.client?.memberNumber || null,
        pointsEarned: log.details?.pointsEarned || 0,
        pointsSpent: log.details?.pointsSpent || 0,
        status: 'deleted',
        isHistoric: true,
        sortDate: logDate,
        isTest: log.isTest,
        isRestored: false,
      });
    });

    (combinedHistoryLogs || []).forEach((log) => {
      if (isVentaLog(log) && log.details) {
        // Con el historial paginado por el servidor, un log de creacion ya NO
        // alcanza para dibujar una venta: la fila puede existir en `sales` y
        // estar simplemente en otra pagina, y se veria DUPLICADA. Solo se
        // reconstruyen las ventas que de verdad no tienen fila (15 en toda la
        // base, todas de marzo y abril de 2026).
        if (isServerBackedHistory && !orphanLogIds.has(String(log.id))) return;

        const txId = String(log.details.transactionId || log.id);

        //  FIX: Si est? en la lista de borrados permanentes, NO la dibujamos en el historial
        if (activeIds.has(txId) || permanentlyDeletedIds.has(txId) || restoredSourceIds.has(txId)) return;

        const logDate = getLogSortDate(log);
        if (logDate) {
            const modificationEntry = latestSaleModificationLogsById.get(txId);
            const modificationDetails = modificationEntry?.log?.details || null;
            const resolvedDetails = modificationDetails || log.details;
            const safeTotal = getFirstFiniteNumber(
              resolvedDetails?.newTotal,
              resolvedDetails?.total,
              resolvedDetails?.changes?.total?.new,
              getVentaTotal(resolvedDetails),
              log.details.total,
              getVentaTotal(log.details),
            );
            const resolvedItems =
              resolvedDetails?.itemsSnapshot ||
              resolvedDetails?.items ||
              log.details.items ||
              [];
            const resolvedCashReceived = getFirstFiniteNumber(
              resolvedDetails?.cashReceived,
              log.details?.cashReceived,
            );
            const resolvedCashChange = getFirstFiniteNumber(
              resolvedDetails?.cashChange,
              log.details?.cashChange,
            );

            txList.push({
                id: txId,
                date: log.date,
                timestamp: log.timestamp,
                fullDate: `${log.date}, ${log.timestamp || '00:00'}:00`,
                user: log.user,
                userId: log.userId || null,
                userRole: log.userRole || null,
                items: resolvedItems,
                payment: resolvedDetails.payment || log.details.payment || 'N/A',
                paymentBreakdown: normalizePaymentBreakdown(
                  resolvedDetails?.paymentBreakdown || log.details?.paymentBreakdown,
                  resolvedDetails?.payment || log.details?.payment,
                  resolvedDetails?.installments ?? log.details?.installments,
                  resolvedCashReceived,
                  resolvedCashChange,
                  safeTotal,
                ),
                cashReceived: resolvedCashReceived,
                cashChange: resolvedCashChange,
                installments: resolvedDetails.installments ?? log.details.installments ?? 0,
                total: safeTotal,
                client: resolvedDetails.client || resolvedDetails.memberName || log.details.client || log.details.memberName || null,
                memberNumber: resolvedDetails.client?.memberNumber || resolvedDetails.memberNumber || log.details.client?.memberNumber || log.details.memberNumber || null,

                //  FIX: AHORA S? RESCATAMOS LOS PUNTOS DEL FANTASMA
                pointsEarned: resolvedDetails.pointsEarned ?? log.details.pointsEarned ?? 0,
                pointsSpent: resolvedDetails.pointsSpent ?? log.details.pointsSpent ?? 0,

                status: voidedIds.has(txId) ? 'voided' : 'completed',
                isHistoric: true,
                sortDate: logDate,
                isTest: log.isTest,
                isRestored: false, // Generalmente los anulados hist?ricos no est?n restaurados
                isModified: Boolean(modificationEntry),
                modifiedAt: modificationEntry?.log
                  ? `${modificationEntry.log.date || ''}${modificationEntry.log.timestamp ? ` ${modificationEntry.log.timestamp}` : ''}`.trim()
                  : null,
                modificationDetails,
                modificationLogId: modificationEntry?.log?.id || null,
            });
        }
      }
    });
    const reconstructedIds = new Set(txList.map(tx => String(tx.id)));
    latestSaleModificationLogsById.forEach((entry, txId) => {
      const { log, sortDate } = entry;
      const details = log.details || {};
      if (activeIds.has(txId) || permanentlyDeletedIds.has(txId) || restoredSourceIds.has(txId)) return;
      if (reconstructedIds.has(txId)) return;
      reconstructedIds.add(txId);

      const safeTotal = getFirstFiniteNumber(
        details.newTotal,
        details.total,
        details.changes?.total?.new,
        getVentaTotal(details),
      );
      const resolvedCashReceived = getFirstFiniteNumber(details.cashReceived);
      const resolvedCashChange = getFirstFiniteNumber(details.cashChange);

      txList.push({
        id: txId,
        date: details.date || log.date,
        timestamp: details.timestamp || log.timestamp,
        fullDate: `${details.date || log.date}, ${details.timestamp || log.timestamp || '00:00'}:00`,
        user: log.user,
        userId: log.userId || details.userId || null,
        userRole: log.userRole || details.userRole || null,
        items: details.itemsSnapshot || details.items || [],
        payment: details.payment || 'N/A',
        paymentBreakdown: normalizePaymentBreakdown(
          details.paymentBreakdown,
          details.payment,
          details.installments,
          resolvedCashReceived,
          resolvedCashChange,
          safeTotal,
        ),
        cashReceived: resolvedCashReceived,
        cashChange: resolvedCashChange,
        installments: details.installments || 0,
        total: safeTotal,
        client: details.client || details.memberName || null,
        memberNumber: details.client?.memberNumber || details.memberNumber || null,
        pointsEarned: details.pointsEarned || 0,
        pointsSpent: details.pointsSpent || 0,
        status: voidedIds.has(txId) ? 'voided' : 'completed',
        isHistoric: true,
        sortDate,
        isTest: log.isTest,
        isRestored: false,
        isModified: true,
        modifiedAt: `${log.date || ''}${log.timestamp ? ` ${log.timestamp}` : ''}`.trim(),
        modificationDetails: details,
        modificationLogId: log.id || null,
      });
    });
    (combinedHistoryLogs || []).forEach((log) => {
      if (log.action !== 'Venta Anulada' || !log.details) return;
      const txId = String(log.details.transactionId || log.details.id || log.id);
      if (activeIds.has(txId) || permanentlyDeletedIds.has(txId) || restoredSourceIds.has(txId)) return;
      if (reconstructedIds.has(txId)) return;

      const creationLog = saleCreationLogsById.get(txId);
      const logDate = getVoidedSaleOriginalSortDate(log, creationLog);
      if (!logDate) return;
      reconstructedIds.add(txId);

      const safeTotal = Number(log.details.total) || getVentaTotal(log.details) || 0;
      const items =
        log.details.items ||
        log.details.itemsSnapshot ||
        log.details.itemsReturned ||
        [];

      txList.push({
        id: txId,
        date: log.details?.originalDate || creationLog?.date || log.details?.date || log.date,
        timestamp: log.details?.originalTimestamp || creationLog?.timestamp || log.details?.timestamp || log.timestamp,
        fullDate: `${log.details?.originalDate || creationLog?.date || log.details?.date || log.date}, ${log.details?.originalTimestamp || creationLog?.timestamp || log.details?.timestamp || log.timestamp || '00:00'}:00`,
        user: log.user,
        userId: log.userId || log.details?.userId || null,
        userRole: log.userRole || log.details?.userRole || null,
        items,
        payment: log.details.payment || 'N/A',
        paymentBreakdown: normalizePaymentBreakdown(
          log.details?.paymentBreakdown,
          log.details?.payment,
          log.details?.installments,
          log.details?.cashReceived,
          log.details?.cashChange,
          safeTotal,
        ),
        cashReceived: Number(log.details?.cashReceived || 0),
        cashChange: Number(log.details?.cashChange || 0),
        installments: log.details?.installments || 0,
        total: safeTotal,
        client: log.details?.client || log.details?.memberName || null,
        memberNumber: log.details?.memberNumber || log.details?.client?.memberNumber || null,
        pointsEarned: log.details?.pointsEarned || 0,
        pointsSpent: log.details?.pointsSpent || 0,
        status: 'voided',
        isHistoric: true,
        sortDate: logDate,
        voidedAt: `${log.date}, ${log.timestamp || '00:00'}:00`,
        isTest: log.isTest,
        isRestored: false,
      });
    });

    return txList;
  }, [combinedHistoryLogs, isServerBackedHistory, latestSaleModificationLogsById, orphanLogIds, remoteTransactions, transactions]);

  // =====================================================
  // TRANSACCIONES ACTIVAS
  // =====================================================
  const fallbackActiveTransactions = useMemo(() => {
    // Con paginación remota solo se enriquece la página que llegó.
    const pageIds = isServerBackedHistory ? new Set(remoteTransactions.map(tx => String(tx.id))) : null;
    if (pageIds?.size === 0) return [];
    const rows = pageIds
      ? (transactions || []).filter(tx => pageIds.has(String(tx.id)))
      : (transactions || []);
    // Conservar la primera coincidencia del registro, igual que find.
    const creationLogs = new Map();
    for (const log of combinedHistoryLogs || []) {
      if (log.action !== 'Venta Realizada') continue;
      const id = String(log.details?.transactionId);
      if (!creationLogs.has(id)) creationLogs.set(id, log);
    }
    return rows.map((tx) => {
      let resolvedUser = tx.user;
      let resolvedItems = tx.items;
      const creationLog = creationLogs.get(String(tx.id));
      const modificationEntry = latestSaleModificationLogsById.get(String(tx.id));
      const modificationDetails = modificationEntry?.log?.details || null;

      if (!resolvedUser || resolvedUser === 'Desconocido') {
          if (creationLog) resolvedUser = creationLog.user;
      }

      if (modificationDetails?.itemsSnapshot?.length) {
        resolvedItems = modificationDetails.itemsSnapshot;
      } else if ((!resolvedItems || resolvedItems.length === 0) && creationLog?.details?.items?.length) {
        resolvedItems = creationLog.details.items;
      }

      const resolvedTotal = getFirstFiniteNumber(
        modificationDetails?.newTotal,
        modificationDetails?.total,
        modificationDetails?.changes?.total?.new,
        tx.total,
        creationLog?.details?.total,
      );
      const resolvedCashReceived = getFirstFiniteNumber(
        modificationDetails?.cashReceived,
        tx.cashReceived,
        creationLog?.details?.cashReceived,
      );
      const resolvedCashChange = getFirstFiniteNumber(
        modificationDetails?.cashChange,
        tx.cashChange,
        creationLog?.details?.cashChange,
      );
      const resolvedPaymentBreakdown = normalizePaymentBreakdown(
        modificationDetails?.paymentBreakdown || tx.paymentBreakdown || creationLog?.details?.paymentBreakdown,
        modificationDetails?.payment || tx.payment,
        modificationDetails?.installments ?? tx.installments,
        resolvedCashReceived,
        resolvedCashChange,
        resolvedTotal,
      );

      return {
        ...tx,
        status: logVoidedTransactionIds.has(String(tx.id)) ? 'voided' : (tx.status || 'completed'),
        user: resolvedUser || 'Desconocido',
        items: resolvedItems,
        total: resolvedTotal,
        paymentBreakdown: resolvedPaymentBreakdown,
        payment: resolvedPaymentBreakdown.length === 1
          ? resolvedPaymentBreakdown[0].label
          : getPaymentSummary(resolvedPaymentBreakdown, modificationDetails?.payment || tx.payment, modificationDetails?.installments ?? tx.installments),
        cashReceived: resolvedCashReceived,
        cashChange: resolvedCashChange,
        installments: modificationDetails?.installments ?? tx.installments,
        pointsEarned: modificationDetails?.pointsEarned ?? tx.pointsEarned,
        pointsSpent: modificationDetails?.pointsSpent ?? tx.pointsSpent,
        client: modificationDetails?.client || tx.client,
        memberNumber: modificationDetails?.memberNumber || tx.memberNumber,
        isModified: Boolean(modificationEntry),
        modifiedAt: modificationEntry?.log
          ? `${modificationEntry.log.date || ''}${modificationEntry.log.timestamp ? ` ${modificationEntry.log.timestamp}` : ''}`.trim()
          : null,
        modificationDetails,
        modificationLogId: modificationEntry?.log?.id || null,
        isHistoric: false,
        sortDate: getTransactionSortDate(tx),
      };
    });
  }, [transactions, combinedHistoryLogs, latestSaleModificationLogsById, logVoidedTransactionIds, isServerBackedHistory, remoteTransactions]);

  const activeTransactions = useMemo(() => {
    const isVisible = tx => tx.status !== 'deleted' && !logDeletedTransactionIds.has(String(tx.id));
    const local = fallbackActiveTransactions.filter(isVisible);
    if (!isServerBackedHistory) return local;

    // El servidor determina las filas y su orden, sin sumar ventas de otras páginas.
    const localById = new Map(local.map(tx => [String(tx.id), tx]));
    return remoteTransactions.filter(isVisible).map((tx) => ({
      ...(localById.get(String(tx.id)) || {}),
      ...tx,
      status: logVoidedTransactionIds.has(String(tx.id)) ? 'voided' : (tx.status || 'completed'),
      sortDate: getTransactionSortDate(tx),
    }));
  }, [fallbackActiveTransactions, isServerBackedHistory, logDeletedTransactionIds, logVoidedTransactionIds, remoteTransactions]);

  const activeTransactionIds = useMemo(
    () => new Set(activeTransactions.map((tx) => String(tx.id))),
    [activeTransactions],
  );

  const visibleHistoricTransactions = useMemo(
    () =>
      historicTransactions.filter((tx) => {
        if (tx.status !== 'completed') return true;
        return !activeTransactionIds.has(String(tx.id));
      }),
    [activeTransactionIds, historicTransactions],
  );

  const userFilterOptions = useMemo(() => {
    return buildUnifiedUserFilterOptions({
      catalogUsers: userCatalog?.all,
      records: [...activeTransactions, ...visibleHistoricTransactions],
      userCatalog,
    });
  }, [activeTransactions, userCatalog, visibleHistoricTransactions]);

  const selectedUserFilter = useMemo(
    () => userFilterOptions.find((option) => option.key === filterUser) || null,
    [filterUser, userFilterOptions],
  );

  // =====================================================
  // COMBINAR Y FILTRAR
  // =====================================================
  // Ventas que la base no conoce: las que ya no tienen fila en `sales` y se
  // reconstruyen desde su log. Se filtran con las MISMAS reglas del cliente y
  // despues se ubican en la pagina que les corresponde por fecha.
  const reconstructedTransactions = useMemo(() => {
    if (!isServerBackedHistory) return [];

    return filterHistoryTransactions({
      transactions: visibleHistoricTransactions,
      dateRange: salesRange,
      filterPayment,
      filterCategory,
      searchQuery,
      sortOrder,
      inventory,
      selectedUserFilter,
      userCatalog,
    });
  }, [
    filterCategory,
    salesRange,
    filterPayment,
    inventory,
    isServerBackedHistory,
    searchQuery,
    selectedUserFilter,
    sortOrder,
    userCatalog,
    visibleHistoricTransactions,
  ]);

  const filteredTransactions = useMemo(() => {
    if (isServerBackedHistory) {
      // El servidor ya filtro, ordeno y corto esta pagina: volver a filtrarla
      // aca solo podria SACAR filas, que es justo el error que se arreglo.
      const matchCount = Number(remoteTotals?.matchCount || 0);
      const extras = selectPageWindowExtras({
        extras: reconstructedTransactions,
        pageRows: activeTransactions,
        sortOrder,
        isFirstPage: currentPage <= 1,
        isLastPage: currentPage * HISTORY_PAGE_SIZE >= matchCount,
      });

      return [...activeTransactions, ...extras].sort((a, b) => {
        const dateA = a.sortDate?.getTime() || 0;
        const dateB = b.sortDate?.getTime() || 0;
        if (dateA !== dateB) return sortOrder === 'desc' ? dateB - dateA : dateA - dateB;
        return sortOrder === 'desc' ? b.id - a.id : a.id - b.id;
      });
    }

    return filterHistoryTransactions({
      transactions: [...activeTransactions, ...visibleHistoricTransactions],
      dateRange: salesRange, filterPayment, filterCategory, searchQuery,
      sortOrder, inventory, selectedUserFilter, userCatalog,
    });
  }, [
    salesRange, activeTransactions, visibleHistoricTransactions, filterPayment,
    filterCategory, searchQuery, sortOrder, inventory, selectedUserFilter, userCatalog,
    currentPage, isServerBackedHistory, reconstructedTransactions, remoteTotals,
  ]);

  const exactFilteredTransactions = useMemo(
    () => {
      if (isServerBackedHistory) return [];
      // Sin filas descartadas la tabla ya filtró todo el conjunto del encabezado.
      if (fallbackActiveTransactions.length === activeTransactions.length) return filteredTransactions;
      const localIds = new Set(fallbackActiveTransactions.map(tx => String(tx.id)));
      const extras = historicTransactions.filter(tx => tx.status !== 'completed' || !localIds.has(String(tx.id)));
      return filterHistoryTransactions({
        transactions: [...fallbackActiveTransactions, ...extras],
        dateRange: salesRange,
        filterPayment,
        filterCategory,
        searchQuery,
        sortOrder,
        inventory,
        selectedUserFilter,
        userCatalog,
      });
    },
    [
      activeTransactions.length,
      fallbackActiveTransactions,
      filterCategory,
      salesRange,
      filterPayment,
      filteredTransactions,
      historicTransactions,
      inventory,
      isServerBackedHistory,
      searchQuery,
      selectedUserFilter,
      sortOrder,
      userCatalog,
    ],
  );


  // EL NUMERO DEL ENCABEZADO.
  //
  // Antes se sumaba aca, sobre las ventas que el navegador tenia descargadas:
  // con 3.890 ventas en la base mostraba el total de ~100 ($965.454 en vez de
  // $32,7 M) y cambiaba solo al pasar de pagina. Ahora el conteo y la suma los
  // hace Postgres sobre TODAS las ventas que matchean el filtro; lo unico que
  // se agrega aca son las ventas reconstruidas desde los logs, que la base no
  // conoce, para que el cartel diga exactamente lo que muestra la lista.
  const stats = useMemo(() => {
    if (isServerBackedHistory) {
      const vivas = reconstructedTransactions.filter(
        (tx) => tx.status !== 'voided' && tx.status !== 'deleted',
      );

      return {
        count: Number(remoteTotals?.count || 0) + vivas.length,
        total:
          Number(remoteTotals?.amount || 0)
          + vivas.reduce((sum, tx) => sum + (Number(tx.total) || 0), 0),
      };
    }

    const validTx = exactFilteredTransactions.filter((tx) => tx.status !== 'voided' && tx.status !== 'deleted');
    return {
      count: validTx.length,
      total: validTx.reduce((sum, tx) => sum + (Number(tx.total) || 0), 0),
    };
  }, [exactFilteredTransactions, isServerBackedHistory, reconstructedTransactions, remoteTotals]);

  // Cuantas filas tiene el resultado completo, anuladas incluidas: es lo que
  // manda para armar el paginador.
  const totalMatchingRows = isServerBackedHistory
    ? Number(remoteTotals?.matchCount || 0) + reconstructedTransactions.length
    : filteredTransactions.length;

  const categoriesList = useMemo(() => {
    const cats = new Set();
    (inventory || []).forEach(p => {
      if (Array.isArray(p.categories)) {
        p.categories.forEach((category) => {
          const trimmed = String(category || '').trim();
          if (trimmed) cats.add(trimmed);
        });
      }
      if (p.category) {
        p.category.split(',').forEach(c => {
          const trimmed = c.trim();
          if (trimmed) cats.add(trimmed);
        });
      }
    });
    cats.add(UNCATEGORIZED_LABEL);
    return Array.from(cats).sort();
  }, [inventory]);

  const clearFilters = () => {
    setViewMode('all');
    setSalesPage(null);
    setFilterDateStart(''); setFilterDateEnd('');
    setFilterPayment(''); setFilterUser(''); setFilterCategory('');
    setSearchQuery('');
  };

  const handleSoftReload = async () => {
    setIsSoftReloading(true);
    try {
      if (onSoftReload) {
        await onSoftReload();
      }
      setHistoryReloadKey((prev) => prev + 1);
    } finally {
      setIsSoftReloading(false);
    }
  };

  const hasActiveFilters = Boolean(
    viewMode !== 'all' || filterDateStart || filterDateEnd || filterPayment || filterUser || filterCategory || searchQuery,
  );
  const hasExpenseFilters = Boolean(
    expenseViewMode !== 'all' || expenseDateStart || expenseDateEnd || expenseCategoryFilter
    || expensePaymentFilter || expenseUserFilter || expenseSearchQuery,
  );

  // Mientras la base cuenta, el encabezado no muestra un numero viejo: decir
  // que esta contando es mas honesto que mostrar el total de la busqueda anterior.
  const isCountingHistory = isServerBackedHistory && isRemoteTransactionsLoading && stats.count === 0;
  // El paginador sale del total REAL del filtro. Antes se calculaba sobre lo
  // descargado y por eso decia "Pagina 1+" en vez de "Pagina 1 de 78".
  const totalPages = Math.max(1, Math.ceil(totalMatchingRows / HISTORY_PAGE_SIZE));
  const pageStart = totalMatchingRows === 0 ? 0 : (currentPage - 1) * HISTORY_PAGE_SIZE + 1;
  const pageEnd = isServerBackedHistory
    ? Math.min((currentPage - 1) * HISTORY_PAGE_SIZE + filteredTransactions.length, totalMatchingRows)
    : Math.min(currentPage * HISTORY_PAGE_SIZE, totalMatchingRows);
  const visiblePageNumbers = useMemo(() => {
    if (totalPages <= 3) return Array.from({ length: totalPages }, (_, index) => index + 1);
    if (currentPage <= 2) return [1, 2, 3];
    if (currentPage >= totalPages - 1) return [totalPages - 2, totalPages - 1, totalPages];
    return [currentPage - 1, currentPage, currentPage + 1];
  }, [currentPage, totalPages]);
  const paginatedTransactions = useMemo(() => {
    // Con la nube prendida `filteredTransactions` YA es la pagina que devolvio
    // el servidor: cortarla de nuevo aca la dejaria por la mitad.
    if (isServerBackedHistory) return filteredTransactions;

    const startIndex = (currentPage - 1) * HISTORY_PAGE_SIZE;
    return filteredTransactions.slice(startIndex, startIndex + HISTORY_PAGE_SIZE);
  }, [currentPage, filteredTransactions, isServerBackedHistory]);
  const canGoNextPage = currentPage < totalPages;

  // Mantener el indicador separado del feed y de sus snapshots. La consulta
  // depende de los IDs visibles, no de cada cambio de precio o de inventario.
  const [documentedSales, setDocumentedSales] = useState(new Set());
  const documentPage = isActive && isServerBackedHistory && historySection === 'sales' && onOpenSaleDocumentation
    ? paginatedTransactions.filter(canDocumentSale).map(tx => tx.id).join(',') : '';
  useEffect(() => {
    if (!documentPage) return;
    const controller = new AbortController();
    const loadIndicators = async () => {
      try {
        const { data, error } = await supabase.rpc('sale_documentation_ids', {
          p_sale_ids: documentPage.split(',').map(Number),
        }).abortSignal(controller.signal);
        if (!controller.signal.aborted) {
          setDocumentedSales(new Set(!error && Array.isArray(data) ? data.map(String) : []));
        }
      } catch {
        if (!controller.signal.aborted) setDocumentedSales(new Set());
      }
    };
    void loadIndicators();
    return () => controller.abort();
  }, [documentPage, documentationRevision, historyReloadKey]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setSalesPage({ key: salesFilterKey, number: totalPages });
    }
  }, [currentPage, salesFilterKey, totalPages]);

  useEffect(() => {
    if (!navigationRequest?.token) return;

    setViewMode('all');
    setFilterDateStart('');
    setFilterDateEnd('');
    setFilterPayment('');
    setFilterUser('');
    setFilterCategory(navigationRequest.category || '');
    setSearchQuery(navigationRequest.searchQuery || '');
    setSortOrder('desc');
  }, [navigationRequest]);


  // =====================================================
  // GASTOS (COMPUTED & FILTROS)
  // =====================================================
  const nonTestExpenses = useMemo(() => {
    return (expenses || []).filter((e) => !isTestRecord(e));
  }, [expenses]);
  // Hasta abrir Gastos solo hace falta su contador. Después conservar los
  // filtros y el resultado al volver a Ventas, incluso si cambia la lista.
  const cleanExpensesList = hasOpenedExpenses ? nonTestExpenses : EMPTY_EXPENSES;

  const expenseCategoriesList = useMemo(() => {
    const defaultCats = EXPENSE_CATEGORY_OPTIONS;
    const dynamicCats = cleanExpensesList.map((e) => e.category).filter(Boolean);
    return Array.from(new Set([...defaultCats, ...dynamicCats])).sort();
  }, [cleanExpensesList]);

  const expenseUserFilterOptions = useMemo(() => {
    return buildUnifiedUserFilterOptions({
      catalogUsers: userCatalog?.all,
      records: cleanExpensesList,
      userCatalog,
    });
  }, [cleanExpensesList, userCatalog]);

  const selectedExpenseUserFilter = useMemo(
    () => expenseUserFilterOptions.find((option) => option.key === expenseUserFilter) || null,
    [expenseUserFilter, expenseUserFilterOptions],
  );

  const expenseRange = useMemo(() => resolveHistoryDateRange({
    viewMode: expenseViewMode, dateStart: expenseDateStart, dateEnd: expenseDateEnd, today: calendarDay,
  }), [expenseViewMode, expenseDateStart, expenseDateEnd, calendarDay]);
  const filteredExpenses = useMemo(() => {
    let list = cleanExpensesList.map(exp => ({ ...exp, parsedDate: getExpenseHistoryDate(exp) }));

    if (expenseRange.start || expenseRange.end) {
      list = list.filter((exp) => matchesHistoryDateRange(exp.parsedDate, expenseRange, formatLocalDateInputValue));
    }

    if (expenseCategoryFilter) {
      list = list.filter((exp) => String(exp.category || '').toLowerCase() === expenseCategoryFilter.toLowerCase());
    }

    if (expensePaymentFilter) {
      list = list.filter((exp) => getExpensePaymentBreakdown(exp).some((line) => (
        line.method.toLowerCase() === expensePaymentFilter.toLowerCase()
      )));
    }

    if (selectedExpenseUserFilter) {
      list = list.filter((exp) => matchesUnifiedUserFilter(exp, selectedExpenseUserFilter, userCatalog));
    }

    list.sort((a, b) => {
      if (expenseSortOrder === 'amount_desc') {
        return Number(b.amount || 0) - Number(a.amount || 0);
      }
      if (expenseSortOrder === 'amount_asc') {
        return Number(a.amount || 0) - Number(b.amount || 0);
      }
      if (!a.parsedDate || !b.parsedDate) {
        return Number(Boolean(b.parsedDate)) - Number(Boolean(a.parsedDate));
      }
      if (expenseSortOrder === 'date_asc') {
        return a.parsedDate.getTime() - b.parsedDate.getTime();
      }
      return b.parsedDate.getTime() - a.parsedDate.getTime();
    });

    return list;
  }, [
    expenseRange,
    cleanExpensesList,
    expenseCategoryFilter,
    expensePaymentFilter,
    expenseSortOrder,
    selectedExpenseUserFilter,
    userCatalog,
  ]);

  const expenseSearchIndex = useMemo(() => filteredExpenses.map(exp => [
    normalizeSearchText(exp.note || exp.description),
    normalizeSearchText(exp.category),
    normalizeSearchText(exp.user || exp.user_name || exp.userName),
    normalizeSearchText(exp.paymentMethod || exp.payment_method),
    String(exp.id || ''),
  ]), [filteredExpenses]);
  const filteredExpensesList = useMemo(() => {
    const query = normalizeSearchText(expenseSearchQuery);
    return query ? filteredExpenses.filter((_, index) => expenseSearchIndex[index].some(field => field.includes(query)))
      : filteredExpenses;
  }, [expenseSearchIndex, expenseSearchQuery, filteredExpenses]);

  const expenseStats = useMemo(() => {
    const total = filteredExpensesList.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    const count = filteredExpensesList.length;
    const avg = count > 0 ? total / count : 0;

    const catMap = new Map();
    filteredExpensesList.forEach((e) => {
      const c = e.category || 'Otros';
      catMap.set(c, (catMap.get(c) || 0) + Number(e.amount || 0));
    });
    let topCat = '--';
    let topCatAmount = 0;
    catMap.forEach((amt, c) => {
      if (amt > topCatAmount) {
        topCatAmount = amt;
        topCat = c;
      }
    });

    return { total, count, avg, topCat, topCatAmount };
  }, [filteredExpensesList]);

  const resetExpenseFilters = () => {
    setExpenseSearchQuery('');
    setExpenseViewMode('all');
    setExpenseDateStart('');
    setExpenseDateEnd('');
    setExpenseCategoryFilter('');
    setExpensePaymentFilter('');
    setExpenseUserFilter('');
    setExpenseSortOrder('date_desc');
    setExpenseCurrentPage(1);
  };

  const handleExportExpensesExcel = async () => {
    try {
      const XLSX = await import('xlsx');
      const dataToExport = filteredExpensesList.map((exp) => {
        const expDate = exp.parsedDate instanceof Date && !Number.isNaN(exp.parsedDate.getTime()) ? exp.parsedDate : null;
        return {
          'ID': exp.id || '--',
          'Fecha': expDate ? expenseDateFormat.format(expDate) : '--',
          'Hora': expDate ? expenseTimeFormat.format(expDate) : (exp.time || '--'),
          'Concepto / Nota': exp.note || exp.description || 'Sin concepto',
          'Categoría': exp.category || 'Otros',
          'Método de Pago': exp.paymentMethod || exp.payment_method || 'Efectivo',
          'Usuario': exp.user || exp.user_name || exp.userName || 'Sistema',
          'Importe': Number(exp.amount || 0),
        };
      });

      const worksheet = XLSX.utils.json_to_sheet(dataToExport);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Gastos');
      const nowStr = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(workbook, `Historial_Gastos_Rebu_${nowStr}.xlsx`);
    } catch (err) {
      console.error('Error exportando gastos a Excel:', err);
    }
  };

  const EXPENSE_PAGE_SIZE = 50;
  const expenseTotalPages = Math.ceil(filteredExpensesList.length / EXPENSE_PAGE_SIZE) || 1;
  const expensePageStart = (expenseCurrentPage - 1) * EXPENSE_PAGE_SIZE;
  const paginatedExpenses = useMemo(() => {
    return filteredExpensesList.slice(expensePageStart, expensePageStart + EXPENSE_PAGE_SIZE);
  }, [filteredExpensesList, expensePageStart]);

  // Paginar y contar sobre las 50 filas completas. Montar solo las filas
  // cercanas a la vista, sin solicitar otra página al desplazarse.
  const tableFeed = useIncrementalFeed(historySection === 'sales' ? paginatedTransactions : paginatedExpenses, {
    batchSize: 20,
    compactBatchSize: 12,
    resetKey: historySection === 'sales'
      ? `sales:${currentPage}:${salesFilterKey}`
      : JSON.stringify([historySection, expenseCurrentPage, expenseViewMode, expenseDateStart, expenseDateEnd,
        expensePaymentFilter, expenseUserFilter, expenseCategoryFilter, expenseSearchQuery, expenseSortOrder]),
  });

  useEffect(() => {
    if (expenseCurrentPage > expenseTotalPages) setExpenseCurrentPage(expenseTotalPages);
  }, [expenseCurrentPage, expenseTotalPages]);

  useEffect(() => {
    setExpenseCurrentPage(1);
  }, [
    expenseSearchQuery,
    expenseRange,
    expenseCategoryFilter,
    expensePaymentFilter,
    expenseUserFilter,
    expenseSortOrder,
  ]);


  // =====================================================
  // RENDER
  // =====================================================
  const hasHistorySourceData = (transactions?.length || 0) > 0 || (dailyLogs?.length || 0) > 0;

  if ((isLoading || (isActive && isRemoteTransactionsLoading)) && activeTransactions.length === 0 && visibleHistoricTransactions.length === 0) {
    return (
      <div className="history-view flex h-full items-center justify-center rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="text-center">
          <p className="text-sm font-black uppercase tracking-[0.18em] text-slate-400">Cargando historial</p>
          <p className="mt-2 text-sm font-medium text-slate-500">Estamos trayendo ventas y movimientos sin bloquear el resto del sistema.</p>
        </div>
      </div>
    );
  }

  if (emptyStateMessage && !hasHistorySourceData) {
    return (
      <div className="history-view flex h-full items-center justify-center rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="max-w-md text-center">
          <p className="text-sm font-black uppercase tracking-[0.18em] text-slate-400">Historial no disponible</p>
          <p className="mt-2 text-sm font-medium text-slate-500">{emptyStateMessage}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="history-view bg-white rounded-xl shadow-sm border overflow-hidden h-full min-h-0 flex flex-col">
      {/* SECCIÓN PRINCIPAL: VENTAS / GASTOS */}
      <div className="history-tabs border-b border-slate-200 bg-slate-100/90 px-3 py-1.5 shrink-0 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-pressed={historySection === 'sales'}
            onClick={() => setHistorySection('sales')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${
              historySection === 'sales'
                ? 'bg-white text-slate-900 shadow-sm border border-slate-200'
                : 'text-slate-500 hover:text-slate-800 hover:bg-slate-200/60'
            }`}
          >
            <History aria-hidden="true" size={13} className={historySection === 'sales' ? 'text-sky-600' : 'text-slate-400'} />
            <span>Ventas</span>
            <span className="text-[11px] text-slate-600 font-semibold tabular-nums" title="Ventas vigentes, sin anuladas ni eliminadas">
              {stats.count}{totalMatchingRows > stats.count && ` ${stats.count === 1 ? 'vigente' : 'vigentes'} de ${formatHistoryCount(totalMatchingRows)}`}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={historySection === 'expenses'}
            onClick={() => {
              setHasOpenedExpenses(true);
              setHistorySection('expenses');
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${
              historySection === 'expenses'
                ? 'bg-white text-slate-900 shadow-sm border border-slate-200'
                : 'text-slate-500 hover:text-slate-800 hover:bg-slate-200/60'
            }`}
          >
            <TrendingDown aria-hidden="true" size={13} className={historySection === 'expenses' ? 'text-rose-600' : 'text-slate-400'} />
            <span>Gastos</span>
            <span className="text-[11px] text-rose-700 font-semibold tabular-nums">
              {hasOpenedExpenses ? expenseStats.count : nonTestExpenses.length}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <span className="history-header-summary" role="status">
            <span>{historySection === 'sales'
              ? (hasActiveFilters ? 'Ventas filtradas' : 'Total de ventas')
              : (hasExpenseFilters ? 'Gastos filtrados' : 'Total de gastos')}</span>
            <strong className={historySection === 'sales' ? 'text-blue-600' : 'text-rose-600'}>
              {historySection === 'sales' && isCountingHistory ? 'Calculando…' : <FancyPrice amount={historySection === 'sales' ? stats.total : expenseStats.total} />}
            </strong>
          </span>
          {historySection === 'sales' ? (
            <>
              {onSoftReload && (
                <AsyncActionButton onAction={handleSoftReload} pending={isSoftReloading}
                  loadingContent={<RefreshCw aria-hidden="true" size={12} className="animate-spin" />}
                  className={`${HEADER_BUTTON_CLASS} text-slate-500 hover:text-slate-800 disabled:opacity-40`}
                  aria-label="Recargar ventas" title="Recargar ventas">
                  <RefreshCw aria-hidden="true" size={12} />
                </AsyncActionButton>
              )}
              <button type="button" onClick={clearFilters} className={HEADER_BUTTON_CLASS} aria-label="Limpiar filtros" title="Limpiar filtros">
                <RotateCcw aria-hidden="true" size={12} />
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={handleExportExpensesExcel}
                className={`${HEADER_BUTTON_CLASS} text-emerald-700 bg-emerald-50/70 border-emerald-200 hover:bg-emerald-100/70`}
                aria-label="Exportar a Excel" title="Exportar a Excel">
                <Download aria-hidden="true" size={13} /> Excel
              </button>
              <button type="button" onClick={resetExpenseFilters} className={HEADER_BUTTON_CLASS} aria-label="Limpiar filtros" title="Limpiar filtros">
                <RotateCcw aria-hidden="true" size={12} />
              </button>
            </>
          )}
          {historySection === 'expenses' && canManageExpenses && onOpenExpenseModal && (
            <button type="button" onClick={onOpenExpenseModal}
              className="history-primary-action inline-flex items-center gap-1.5 px-3 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold">
              <Plus size={13} aria-hidden="true" /> Nuevo Gasto
            </button>
          )}
        </div>
      </div>

      {historySection === 'sales' ? (
        <>
          {/* HEADER Y FILTROS DE VENTAS */}
          <div className="border-b bg-slate-50 px-3 py-2 shrink-0">
            <div className="history-toolbar">
              <div className="relative history-search">
                <Search aria-hidden="true" size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  aria-label="Buscar ventas" name="sales-search" autoComplete="off"
                  placeholder="Buscar ID, cliente o producto…"
                  className={`${HEADER_ICON_CONTROL_CLASS} w-full`}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <select name="sales-period" aria-label="Período de ventas" className={HEADER_CONTROL_CLASS} value={viewMode} onChange={(e) => setViewMode(e.target.value)}>
                <option value="all">Todas las fechas</option>
                <option value="today">Solo Hoy</option>
                <option value="history">Solo Historial</option>
              </select>

              <div className="history-control history-date-range">
                <Calendar size={12} aria-hidden="true" className="text-slate-400" />
                <label>Desde<input type="date" name="sales-from" aria-label="Fecha inicial de ventas" value={filterDateStart} onChange={(e) => setFilterDateStart(e.target.value)} title="Desde" /></label>
                <label>Hasta<input type="date" name="sales-to" aria-label="Fecha final de ventas" value={filterDateEnd} onChange={(e) => setFilterDateEnd(e.target.value)} title="Hasta" /></label>
              </div>

              <div className="relative shrink-0">
                 <Filter aria-hidden="true" size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                 <select name="sales-payment" aria-label="Método de pago de ventas" className={`${HEADER_ICON_CONTROL_CLASS} appearance-none cursor-pointer`} value={filterPayment} onChange={(e) => setFilterPayment(e.target.value)}>
                   <option value="">{'M\u00E9todo de Pago'}</option>
                   {PAYMENT_METHODS.map((m) => (<option key={m.id} value={m.id}>{m.label}</option>))}
                 </select>
              </div>

              <select name="sales-category" aria-label="Categoría de ventas" className={`${HEADER_CONTROL_CLASS} cursor-pointer`} value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}>
                <option value="">{'Todas las Categor\u00EDas'}</option>
                {categoriesList.map((c) => (<option key={c} value={c}>{c}</option>))}
              </select>

              <HistoryUserFilter label="Usuario de ventas" options={userFilterOptions} selectedOption={selectedUserFilter} onChange={setFilterUser} />

              <select name="sales-order" aria-label="Orden de ventas" className={HEADER_CONTROL_CLASS} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)}>
                <option value="desc">M&aacute;s recientes primero</option>
                <option value="asc">M&aacute;s antiguos primero</option>
              </select>




            </div>
          </div>

          {/* TABLA DE VENTAS */}
          <div className="history-table-wrap flex-1 overflow-auto custom-scrollbar" role="region" aria-label="Tabla de ventas" tabIndex={0}
            ref={tableFeed.scrollRef} onScroll={tableFeed.handleScroll}>
            <table aria-label="Historial de ventas" className="history-table w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-200 font-black">
                <tr>
                  <th scope="col" className="px-3 py-2.5 text-left">ID / Fecha</th>
                  <th scope="col" className="px-3 py-2.5 text-left">Usuario</th>
                  <th scope="col" className="px-3 py-2.5 text-left">Socio</th>
                  <th scope="col" className="px-3 py-2.5 text-left">Detalle</th>
                  <th scope="col" className="px-3 py-2.5 text-left">Pago</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Monto</th>
                  {hasHistoryActions && (
                    <th scope="col" className="px-3 py-2.5 text-center">Acciones</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tableFeed.visibleItems.map((tx, index) => {
                  const isVoided = tx.status === 'voided';
                  const isDeleted = tx.status === 'deleted';
                  const isHistoric = tx.isHistoric;
                  const isRestored = tx.isRestored;
                  const restoredAt = tx.restoredAt;

                  let clientName = null;
                  let memberNum = null;
                  if (tx.client && typeof tx.client === 'object') {
                    clientName = tx.client.name;
                    memberNum = tx.client.memberNumber;
                  } else if (tx.client && typeof tx.client === 'string') {
                    clientName = tx.client;
                    memberNum = tx.memberNumber;
                  } else if (tx.memberName) {
                    clientName = tx.memberName;
                    memberNum = tx.memberNumber;
                  }
                  if (clientName === 'No asociado' || clientName === 'Consumidor Final') {
                    clientName = null;
                  }

                  return (
                    <tr
                      key={`${tx.id}-${index}`}
                      className={`transition-all duration-150 ${
                        isVoided ? 'bg-[#fef2f2] hover:bg-[#fee2e2]'
                                 : isDeleted ? 'bg-[#fff7ed] hover:bg-[#ffedd5]'
                                 : isHistoric ? 'bg-slate-50/30 hover:bg-slate-50'
                                 : 'hover:bg-[#f0f9ff]'
                      }`}
                    >
                      <td className="px-3 py-2 align-middle">
                        <div className="overflow-hidden text-[10px] leading-tight">
                          <div className="flex items-center gap-1.5">
                            <span className={`font-mono font-bold text-[11px] ${isVoided ? 'text-red-800 line-through' : isDeleted ? 'text-orange-800 line-through' : 'text-slate-800'}`}>
                              #{String(tx.id).padStart(6, '0')}
                            </span>
                            {isVoided && (
                              <span className="shrink-0 rounded border border-red-200 bg-red-100 px-1.5 py-[1px] text-[8px] font-black uppercase tracking-wider text-red-600">
                                Anulado
                              </span>
                            )}
                            {isDeleted && (
                              <span className="shrink-0 rounded border border-orange-200 bg-orange-100 px-1.5 py-[1px] text-[8px] font-black uppercase tracking-wider text-orange-700">
                                Eliminado
                              </span>
                            )}
                            {!isVoided && !isDeleted && tx.isModified && (
                              <span className="shrink-0 rounded border border-amber-200 bg-amber-100 px-1.5 py-[1px] text-[8px] font-black uppercase tracking-wider text-amber-700">
                                Modificada
                              </span>
                            )}
                            {!isVoided && !isDeleted && isRestored && (
                              <span className="shrink-0 rounded border border-emerald-200 bg-emerald-100 px-1.5 py-[1px] text-[8px] font-black uppercase tracking-wider text-emerald-600">
                                {restoredAt ? `Restaurado \u00B7 ${restoredAt}` : 'Restaurado'}
                              </span>
                            )}
                          </div>
                          <div className="text-slate-400 font-medium">{formatDateAR(tx.sortDate)} {formatTimeFullAR(tx.sortDate)}</div>
                        </div>
                      </td>
                      <td className="px-3 py-2 align-middle">
                        <HistoryUserName user={getHistoryBadgeUser(tx)} userCatalog={userCatalog} />
                      </td>
                      <td className="px-3 py-2 align-middle">
                        {clientName ? (
                          <div className="text-[10px] leading-tight">
                            <div className="font-bold text-slate-800 text-[11px] [overflow-wrap:anywhere] max-w-[clamp(140px,13vw,260px)]" title={clientName}>{clientName}</div>
                            {memberNum && <div className="text-blue-600 font-medium">#{memberNum}</div>}
                          </div>
                        ) : (
                          <span className="text-slate-400 text-[10px] font-medium">-</span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-middle">
                        <div className="flex flex-col gap-0.5 max-w-[clamp(260px,24vw,490px)]">
                          {(tx.items || []).slice(0, 2).map((item, i) => {
                            const isReward = isRedemptionItem(item);
                            const comboItems = getComboIncludedItems(item);
                            const itemTitle = getHistoryItemTitle(item);
                            const comboDetail = comboItems.map((ci) =>
                              `${formatHistoryQuantity(ci, ci.appliedQuantity)} ${ci.name || ci.title || 'Producto'}`
                            ).join(', ');

                            return (
                              <div key={i} className="text-[10px] leading-tight">
                                <div className="flex items-center gap-1">
                                  <span className="font-bold text-slate-700 shrink-0">
                                    {formatHistoryQuantity(item)}
                                  </span>
                                  <span className="min-w-0 [overflow-wrap:anywhere] text-slate-600" title={itemTitle}>
                                    {itemTitle}
                                  </span>
                                  {isReward && (
                                    <span className="inline-flex items-center gap-0.5 rounded border border-emerald-200 bg-emerald-50 px-1 py-[1px] text-[8px] font-black text-emerald-700 shrink-0">
                                      <Gift size={9} />
                                      Canje
                                    </span>
                                  )}
                                  {comboItems.length > 0 && (
                                    <span className="inline-flex items-center rounded border border-purple-200 bg-purple-50 px-1 py-[1px] text-[8px] font-black text-purple-700 shrink-0">
                                      Combo ({comboItems.length})
                                    </span>
                                  )}
                                </div>
                                {comboItems.length > 0 && (
                                  <div className="pl-4 text-[9px] text-slate-400 truncate" title={comboDetail}>
                                    ↳ {comboDetail}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                          {(tx.items || []).length > 2 && (
                            <span className="text-[9px] font-bold text-blue-600">
                              +{tx.items.length - 2} {tx.items.length === 3 ? 'producto' : 'productos'} más…
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 align-middle">
                        <div className="flex flex-col gap-0.5">
                          {getPaymentBreakdownDisplayItems(tx.paymentBreakdown, tx.payment, tx.installments, tx.cashReceived, tx.cashChange, tx.total).map((item, idx) => (
                            <span key={`${item.label}-${idx}`} className="inline-flex items-center text-[10px] font-semibold text-slate-600">
                              {item.label}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2 align-middle text-right font-black text-slate-800 text-xs">
                        <span className={isVoided ? 'line-through text-red-400' : isDeleted ? 'line-through text-orange-400' : ''}>
                          <FancyPrice amount={tx.total} />
                        </span>
                      </td>
                      {hasHistoryActions && (
                        <td className="px-3 py-2 align-middle text-center">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => setSelectedTx(tx)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 shadow-2xs transition"
                              aria-label={`Ver detalle de venta #${tx.id}`} title="Ver detalle"
                            >
                              <Eye aria-hidden="true" size={12} />
                            </button>
                            <SaleDocumentationButton compact transaction={tx} onOpen={onOpenSaleDocumentation}
                              documented={Boolean(documentPage) && documentedSales.has(String(tx.id))} />
                            {!isVoided && !isDeleted && canEditSale && (
                              <button
                                type="button"
                                onClick={() => onEditTransaction?.(tx)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 shadow-2xs transition"
                                aria-label={`Editar venta #${tx.id}`} title="Editar venta"
                              >
                                <Edit2 aria-hidden="true" size={12} />
                              </button>
                            )}
                            {!isVoided && !isDeleted && canVoidSale && (
                              <button
                                type="button"
                                onClick={() => onDeleteTransaction?.(tx)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 shadow-2xs transition"
                                aria-label={`Anular venta #${tx.id}`} title="Anular venta"
                              >
                                <XCircle aria-hidden="true" size={12} />
                              </button>
                            )}
                            {isVoided && canRestoreSale && (
                              <button
                                type="button"
                                onClick={() => onRestoreTransaction?.(tx)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 shadow-2xs transition"
                                aria-label={`Restaurar venta #${tx.id}`} title="Restaurar venta"
                              >
                                <RotateCcw aria-hidden="true" size={12} />
                              </button>
                            )}
                            {(isVoided || isDeleted) && canDeleteSale && (
                              <button
                                type="button"
                                onClick={() => onDeleteTransaction?.(tx)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 text-slate-700 hover:bg-red-600 hover:text-white shadow-2xs transition"
                                aria-label={`Eliminar venta permanentemente #${tx.id}`} title="Eliminar permanentemente"
                              >
                                <Trash2 aria-hidden="true" size={12} />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {filteredTransactions.length === 0 && (
                  <tr>
                    <td colSpan={hasHistoryActions ? 7 : 6} className="text-center py-16">
                      <div className="flex flex-col items-center justify-center text-slate-400">
                        <History aria-hidden="true" size={32} className="mb-2 opacity-50" />
                        <p className="text-sm font-medium" role="status">
                          {getDateRangeWarning(filterDateStart, filterDateEnd, salesRange)
                            || (hasActiveFilters ? 'No se encontraron ventas con estos filtros.' : 'No hay historial de ventas disponible.')}
                        </p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="history-footer shrink-0 border-t border-slate-200 bg-white px-4 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10px] font-semibold text-slate-500">
                  Mostrando <span className="font-black text-slate-700">{pageStart}</span> a <span className="font-black text-slate-700">{pageEnd}</span> de <span className="font-black text-slate-700">{formatHistoryCount(totalMatchingRows)}</span> registros
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => goToSalesPage(Math.max(1, currentPage - 1))}
                    disabled={currentPage === 1}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Anterior
                  </button>
                  <div className="flex items-center gap-1">
                    {visiblePageNumbers.map((pageNumber) => (
                      <button
                        key={pageNumber}
                        type="button"
                        aria-current={pageNumber === currentPage ? 'page' : undefined}
                        onClick={() => goToSalesPage(pageNumber)}
                        className={`min-w-[30px] rounded-lg border px-2 py-1 text-[10px] font-black transition ${
                          pageNumber === currentPage
                            ? 'border-blue-200 bg-blue-50 text-blue-700'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {pageNumber}
                      </button>
                    ))}
                  </div>
                  <span className="px-1 text-[10px] font-semibold text-slate-600">
                    P&aacute;gina {currentPage} de {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => goToSalesPage(currentPage + 1)}
                    disabled={!canGoNextPage}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Siguiente
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {/* TOOLBAR Y FILTROS DE GASTOS */}
          <div className="border-b bg-slate-50 px-3 py-2 shrink-0">
            <div className="history-toolbar">
              <div className="relative history-search">
                <Search aria-hidden="true" size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  aria-label="Buscar gastos" name="expense-search" autoComplete="off"
                  placeholder="Concepto, categoría o usuario…"
                  className={`${HEADER_ICON_CONTROL_CLASS} w-full`}
                  value={expenseSearchQuery}
                  onChange={(e) => setExpenseSearchQuery(e.target.value)}
                />
              </div>

              <select name="expense-period" aria-label="Período de gastos" className={HEADER_CONTROL_CLASS} value={expenseViewMode} onChange={(e) => setExpenseViewMode(e.target.value)}>
                <option value="all">Todas las fechas</option>
                <option value="today">Solo Hoy</option>
                <option value="yesterday">Ayer</option>
                <option value="7d">Últimos 7 días</option>
                <option value="30d">Últimos 30 días</option>
                <option value="month">Este mes</option>
              </select>

              <div className="history-control history-date-range">
                <Calendar size={12} aria-hidden="true" className="text-slate-400" />
                <label>Desde<input type="date" name="expense-from" aria-label="Fecha inicial de gastos" value={expenseDateStart} onChange={(e) => setExpenseDateStart(e.target.value)} title="Desde" /></label>
                <label>Hasta<input type="date" name="expense-to" aria-label="Fecha final de gastos" value={expenseDateEnd} onChange={(e) => setExpenseDateEnd(e.target.value)} title="Hasta" /></label>
              </div>

              <select name="expense-category" aria-label="Categoría de gastos" className={`${HEADER_CONTROL_CLASS} cursor-pointer`} value={expenseCategoryFilter} onChange={(e) => setExpenseCategoryFilter(e.target.value)}>
                <option value="">Todas las Categorías</option>
                {expenseCategoriesList.map((c) => (<option key={c} value={c}>{c}</option>))}
              </select>

              <div className="relative shrink-0">
                 <Filter aria-hidden="true" size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                 <select name="expense-payment" aria-label="Método de pago de gastos" className={`${HEADER_ICON_CONTROL_CLASS} appearance-none cursor-pointer`} value={expensePaymentFilter} onChange={(e) => setExpensePaymentFilter(e.target.value)}>
                   <option value="">Método de Pago</option>
                   {PAYMENT_METHODS.map((m) => (<option key={m.id} value={m.id}>{m.label}</option>))}
                 </select>
              </div>

              <HistoryUserFilter label="Usuario de gastos" options={expenseUserFilterOptions} selectedOption={selectedExpenseUserFilter} onChange={setExpenseUserFilter} />

              <select name="expense-order" aria-label="Orden de gastos" className={HEADER_CONTROL_CLASS} value={expenseSortOrder} onChange={(e) => setExpenseSortOrder(e.target.value)}>
                <option value="date_desc">M&aacute;s recientes primero</option>
                <option value="date_asc">M&aacute;s antiguos primero</option>
                <option value="amount_desc">Mayor importe</option>
                <option value="amount_asc">Menor importe</option>
              </select>
            </div>
          </div>

          {expenseStats.count > 1 && (
            <div className="grid grid-cols-2 gap-2.5 p-3 bg-slate-50/50 border-b border-slate-100 shrink-0">
              <div className="bg-white p-2.5 rounded-lg border border-slate-200 shadow-xs">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">Gasto Promedio</span>
                <span className="text-sm font-black text-slate-800 block mt-0.5"><FancyPrice amount={expenseStats.avg} /></span>
              </div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200 shadow-xs">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">Rubro Mayor</span>
                <span className="text-sm font-black text-purple-700 truncate block mt-0.5" title={expenseStats.topCat}>{expenseStats.topCat}</span>
              </div>
            </div>
          )}

          {/* TABLA DE GASTOS */}
          <div className="history-table-wrap flex-1 overflow-auto custom-scrollbar" role="region" aria-label="Tabla de gastos" tabIndex={0}
            ref={tableFeed.scrollRef} onScroll={tableFeed.handleScroll}>
            <table aria-label="Historial de gastos" className="history-table w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-200 font-black">
                <tr>
                  <th scope="col" className="px-3 py-2.5 text-left">ID / Fecha</th>
                  <th scope="col" className="px-3 py-2.5 text-left">Concepto / Detalle</th>
                  <th scope="col" className="px-3 py-2.5 text-left">Categor&iacute;a</th>
                  <th scope="col" className="px-3 py-2.5 text-left">Medio de Pago</th>
                  <th scope="col" className="px-3 py-2.5 text-left">Usuario</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Importe</th>
                  <th scope="col" className="px-3 py-2.5 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-12 text-center text-slate-400">
                      <FileText size={32} className="mx-auto mb-2 text-slate-300" />
                      <p className="font-bold text-sm text-slate-600">No se encontraron gastos</p>
                      <p className="text-xs text-slate-400 mt-1" role="status">
                        {getDateRangeWarning(expenseDateStart, expenseDateEnd, expenseRange) || 'Probá cambiar los filtros o registrá un nuevo gasto.'}
                      </p>
                    </td>
                  </tr>
                ) : (
                  tableFeed.visibleItems.map((exp, index) => {
                    const expDate = exp.parsedDate instanceof Date && !Number.isNaN(exp.parsedDate.getTime()) ? exp.parsedDate : null;
                    const userName = exp.user || exp.user_name || exp.userName || 'Sistema';

                    return (
                      <tr
                        key={exp.id || index}
                        className="hover:bg-slate-50/80 transition-colors"
                      >
                        <td className="px-3 py-2 align-middle">
                          <div className="text-[11px] font-mono font-bold text-slate-800">
                            #{String(exp.id || index + 1).padStart(5, '0')}
                          </div>
                          <div className="text-[10px] text-slate-400 font-medium">
                            {expDate ? expenseDateFormat.format(expDate) : '--'}{' '}
                            {expDate ? expenseTimeFormat.format(expDate) : exp.time || ''}
                          </div>
                        </td>
                        <td className="px-3 py-2 align-middle max-w-[clamp(280px,29vw,560px)]">
                          <div className="font-bold text-slate-800 text-[11px] [overflow-wrap:anywhere]" title={exp.note || exp.description || 'Sin concepto'}>
                            {exp.note || exp.description || 'Sin concepto'}
                          </div>
                        </td>
                        <td className="px-3 py-2 align-middle">
                          <span className="text-[11px] font-semibold text-slate-700 [overflow-wrap:anywhere]">
                            {exp.category || 'Otros'}
                          </span>
                        </td>
                        <td className="px-3 py-2 align-middle">
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                            {exp.paymentMethod || exp.payment_method || 'Efectivo'}
                          </span>
                        </td>
                        <td className="px-3 py-2 align-middle">
                          <HistoryUserName
                            user={{ id: exp.userId ?? exp.user_id, name: userName, role: exp.userRole || exp.user_role }}
                            userCatalog={userCatalog}
                          />
                        </td>
                        <td className="px-3 py-2 align-middle text-right font-black text-rose-600 text-xs">
                          - <FancyPrice amount={exp.amount} />
                        </td>
                        <td className="px-3 py-2 align-middle text-center">
                          <button
                            type="button"
                            onClick={() => onViewExpense?.(exp)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 shadow-2xs transition cursor-pointer"
                            aria-label={`Ver o editar gasto #${exp.id}`} title="Ver / Editar Gasto"
                          >
                            <Edit2 aria-hidden="true" size={12} />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* PAGINACIÓN DE GASTOS */}
          {expenseTotalPages > 1 && (
            <div className="history-footer border-t border-slate-200 bg-white px-3 py-2 shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-500">
                  Mostrando {expensePageStart + 1} a {expensePageStart + paginatedExpenses.length} de {formatHistoryCount(filteredExpensesList.length)} gastos
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setExpenseCurrentPage((prev) => Math.max(prev - 1, 1))}
                    disabled={expenseCurrentPage <= 1}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                  >
                    Anterior
                  </button>
                  <span className="px-1 text-[10px] font-semibold text-slate-600">
                    P&aacute;gina {expenseCurrentPage} de {expenseTotalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setExpenseCurrentPage((prev) => Math.min(prev + 1, expenseTotalPages))}
                    disabled={expenseCurrentPage >= expenseTotalPages}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                  >
                    Siguiente
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Modal de Detalle */}
      <TransactionDetailModal
        transaction={selectedTx}
        onClose={() => setSelectedTx(null)}
        currentUser={currentUser}
        userCatalog={userCatalog}
        members={members}
        onEditTransaction={onEditTransaction}
        onOpenSaleDocumentation={onOpenSaleDocumentation}
        onDeleteTransaction={onDeleteTransaction}
        onViewTicket={onViewTicket}
      />
    </div>
  );
}
