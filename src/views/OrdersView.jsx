import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarRange, CheckCircle2, ChevronDown, ClipboardList, CreditCard, FileText, Package, Pencil, Plus, ReceiptText, Search, Trash2, Wallet, X } from 'lucide-react';
import Swal from 'sweetalert2';
import BudgetBuilderModal from '../components/BudgetBuilderModal';
import ProductDepositModal from '../components/ProductDepositModal';
import ProductDepositDetail, { ProductDepositCard } from '../components/ProductDepositDetail';
import ProductDepositPaymentModal from '../components/ProductDepositPaymentModal';
import AsyncActionButton from '../components/AsyncActionButton';
import { FancyPrice } from '../components/FancyPrice';
import useDialogFocus from '../hooks/useDialogFocus';
import usePendingAction from '../hooks/usePendingAction';
import { calculateBudgetLineSubtotal, deriveOrderStatus, formatBudgetItemQuantity, hydrateBudgetSnapshot } from '../utils/budgetHelpers';
import { formatCurrency } from '../utils/helpers';
import {
  formatOrderCreatedDate, formatOrderPickupDate, getOrderPickupDateError,
  normalizeOrderPickupDate, sortOrdersByCreatedDate,
} from '../utils/orderDates';
import {
  createPaymentLine,
  getPaymentBreakdownDisplayItems,
  getPaymentLineCashChange,
  getPaymentLineCashMissing,
  getPaymentLineCashReceived,
  getPaymentMethodLabel,
  getPaymentSummary,
  normalizeOrderPaymentHistory,
} from '../utils/paymentBreakdown';
import { hasPermission } from '../utils/userPermissions';
import { isOrderStockPending, isOrderStockReserved } from '../utils/orderStockPolicy';
import { getProductDepositStage, isProductDeposit } from '../utils/productDeposits';
import { getSearchTerms, normalizeSearchText } from '../utils/searchText';
import useIncrementalFeed from '../hooks/useIncrementalFeed';
import { formatRecordCode as codigoDeRegistro } from '../utils/recordCode';

const RECORD_TYPE_LABELS = { budget: 'Presupuesto', order: 'Pedido' };
const getRecordTypeLabel = (record) => isProductDeposit(record) ? 'Producto señado' : RECORD_TYPE_LABELS[record.type];
const getCustomRecordTitle = (record) => {
  const title = record?.documentTitle?.trim();
  return title && title.toLowerCase() !== getRecordTypeLabel(record).toLowerCase() ? title : '';
};
const STATUS_STYLES = {
  Pendiente: 'bg-amber-50 text-amber-700 border-amber-200',
  'Se\u00f1ado': 'bg-sky-50 text-sky-700 border-sky-200',
  Pagado: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Cancelado: 'bg-rose-50 text-rose-700 border-rose-200',
  Retirado: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200',
};
const STATUS_TONES = {
  Pendiente: 'warning',
  'Se\u00f1ado': 'info',
  Pagado: 'success',
  Cancelado: 'danger',
  Retirado: 'brand',
};
const ORDER_TYPE_FILTER_OPTIONS = [
  { value: 'all', label: 'Todos' },
  { value: 'budget', label: 'Presupuestos' },
  { value: 'order', label: 'Pedidos' },
];
const ORDER_STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'Todos' },
  { value: 'Presupuesto', label: 'Presupuesto' },
  { value: 'Pendiente', label: 'Pendiente' },
  { value: 'Señado', label: 'Señado' },
  { value: 'Pagado', label: 'Pagado' },
  { value: 'Cancelado', label: 'Cancelado' },
  { value: 'Retirado', label: 'Retirado' },
];
const PRIMARY_BUTTON_CLASS = 'inline-flex items-center gap-1 rounded-xl border border-sky-200 bg-sky-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.08em] text-sky-700 transition hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-40';
const NEUTRAL_BUTTON_CLASS = 'inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.08em] text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-40';
const DANGER_BUTTON_CLASS = 'inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.08em] text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-40';
const SUCCESS_BUTTON_CLASS = 'inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.08em] text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-40';
const ORDER_PAYMENT_METHODS = [
  { id: 'Efectivo', label: 'Efectivo', icon: Wallet },
  { id: 'Debito', label: 'Débito', icon: CreditCard },
  { id: 'Credito', label: 'Crédito', icon: CreditCard },
  { id: 'MercadoPago', label: 'Mercado Pago', icon: CreditCard },
];
const roundOrderPaymentValue = (value) => Math.round((Number(value) || 0) * 100) / 100;

const normalizeLegacyOrderStatus = (value = '') => String(value || '').replace('Se?ado', 'Se\u00f1ado').replace('Se?ado', 'Se\u00f1ado');
const formatPickupDate = formatOrderPickupDate;
const getSharedRecordId = (recordOrType, id, budgetId) => {
  if (recordOrType && typeof recordOrType === 'object') {
    return recordOrType.type === 'order' && recordOrType.budgetId ? recordOrType.budgetId : recordOrType.id;
  }
  return recordOrType === 'order' && budgetId ? budgetId : id;
};
const formatRecordCode = (recordOrType, id, budgetId) =>
  codigoDeRegistro(getSharedRecordId(recordOrType, id, budgetId));

const getOrderItemStockTone = (item, linkedProduct) => {
  if (!linkedProduct || linkedProduct.stock === undefined || linkedProduct.stock === null) {
    return 'slate';
  }

  const available = Number(linkedProduct.stock || 0);
  const required = Math.max(Number(item.qty || 0), 0);
  if (available <= 0 || (required > 0 && available < required)) return 'rose';

  const lowThreshold = item.product_type === 'weight'
    ? Math.max(required * 1.2, 500)
    : Math.max(required + 2, 5);

  return available <= lowThreshold ? 'amber' : 'emerald';
};

const createOrderPaymentDraft = (amount = 0, preferredMethod = 'Efectivo') => ({
  amountInput: amount > 0 ? String(roundOrderPaymentValue(amount)) : '',
  isSplitPayment: false,
  activeLineIndex: 0,
  paymentLines: [
    createPaymentLine({
      id: 'order_primary',
      method: preferredMethod,
      amount: roundOrderPaymentValue(amount),
      installments: preferredMethod === 'Credito' ? 1 : 0,
      cashReceived: '',
    }),
  ],
});

const createOrderDepositDraft = (record) => {
  const depositAmount = Math.max(roundOrderPaymentValue(record?.depositAmount || 0), 0);
  const paymentHistory = normalizeOrderPaymentHistory(
    record?.paymentHistory || record?.paymentBreakdown,
    record?.paymentMethod || 'Efectivo',
    record?.installments || 0,
    record?.paidTotal || 0,
    record?.cashReceived || 0,
    record?.cashChange || 0,
  );
  const depositEntry = paymentHistory.find((entry) => entry.entryType === 'deposit');
  const sourceLines = Array.isArray(depositEntry?.lines) && depositEntry.lines.length > 0
    ? depositEntry.lines
    : [createPaymentLine({
        id: 'order_deposit_primary',
        method: record?.paymentMethod || 'Efectivo',
        amount: depositAmount,
        installments: record?.installments || 0,
        cashReceived: depositAmount,
      })];
  const paymentLines = sourceLines.map((line, index) => createPaymentLine({
    ...line,
    id: line.id || `order_deposit_${index}`,
  }));

  return {
    amountInput: depositAmount > 0 ? String(depositAmount) : '',
    isSplitPayment: paymentLines.length > 1,
    activeLineIndex: 0,
    paymentLines,
  };
};

const setOrderPaymentDraftAmount = (draft, value) => {
  const amount = Math.max(roundOrderPaymentValue(value || 0), 0);
  const paymentLines = Array.isArray(draft?.paymentLines) ? draft.paymentLines : [];
  const primaryLine = paymentLines[0] || createPaymentLine({ id: 'order_primary', method: 'Efectivo', amount });
  const syncCashReceivedWithAmount = (line, nextAmount) => {
    if (line.method !== 'Efectivo') return line.cashReceived;
    const previousLineAmount = roundOrderPaymentValue(line.amount || 0);
    const previousCashReceived = line.cashReceived === ''
      ? previousLineAmount
      : roundOrderPaymentValue(line.cashReceived || 0);
    return previousCashReceived === previousLineAmount ? nextAmount : line.cashReceived;
  };

  if (!draft?.isSplitPayment) {
    return {
      ...draft,
      amountInput: value,
      paymentLines: [{
        ...primaryLine,
        amount,
        cashReceived: syncCashReceivedWithAmount(primaryLine, amount),
      }],
    };
  }

  const secondaryLine = paymentLines[1] || createPaymentLine({
    id: 'order_secondary',
    method: primaryLine.method === 'Efectivo' ? 'Debito' : 'Efectivo',
    amount: 0,
  });
  const primaryAmount = Math.min(Math.max(roundOrderPaymentValue(primaryLine.amount || 0), 0), amount);
  const secondaryAmount = Math.max(roundOrderPaymentValue(amount - primaryAmount), 0);

  return {
    ...draft,
    amountInput: value,
    paymentLines: [
      {
        ...primaryLine,
        amount: primaryAmount,
        cashReceived: syncCashReceivedWithAmount(primaryLine, primaryAmount),
      },
      {
        ...secondaryLine,
        amount: secondaryAmount,
        cashReceived: syncCashReceivedWithAmount(secondaryLine, secondaryAmount),
      },
    ],
  };
};

const getDraftBaseLine = (line, fallbackMethod = 'Efectivo', fallbackAmount = 0) =>
  createPaymentLine({
    id: line?.id,
    method: line?.method || fallbackMethod,
    amount: roundOrderPaymentValue(line?.amount ?? fallbackAmount),
    installments: (line?.method || fallbackMethod) === 'Credito' ? Number(line?.installments || 1) || 1 : 0,
    cashReceived: line?.cashReceived ?? '',
  });

const getNormalizedOrderDraftLines = (draft) => {
  const totalAmount = Math.max(roundOrderPaymentValue(draft?.amountInput || 0), 0);
  const configuredLines = Array.isArray(draft?.paymentLines) ? draft.paymentLines : [];
  const primaryBase = getDraftBaseLine(configuredLines[0], 'Efectivo', totalAmount);

  if (!draft?.isSplitPayment) {
    return [getDraftBaseLine({ ...primaryBase, amount: totalAmount }, primaryBase.method || 'Efectivo', totalAmount)];
  }

  const secondaryBase = getDraftBaseLine(
    configuredLines[1],
    primaryBase.method === 'Efectivo' ? 'Debito' : 'Efectivo',
    0,
  );
  const primaryAmount = Math.min(Math.max(roundOrderPaymentValue(primaryBase.amount || 0), 0), totalAmount);
  const secondaryAmount = Math.max(roundOrderPaymentValue(totalAmount - primaryAmount), 0);

  return [
    getDraftBaseLine({ ...primaryBase, amount: primaryAmount }, primaryBase.method || 'Efectivo', primaryAmount),
    getDraftBaseLine({ ...secondaryBase, amount: secondaryAmount }, secondaryBase.method || 'Debito', secondaryAmount),
  ];
};

const buildOrderPaymentPayload = (draft, maxAmount) => {
  const amount = Math.max(roundOrderPaymentValue(draft?.amountInput || 0), 0);
  const normalizedLines = getNormalizedOrderDraftLines(draft)
    .filter((line) => Number(line.amount || 0) > 0)
    .map((line) => ({
      id: line.id,
      method: line.method,
      amount: roundOrderPaymentValue(line.amount || 0),
      installments: line.method === 'Credito' ? Number(line.installments || 1) || 1 : 0,
      cashReceived: line.method === 'Efectivo' ? getPaymentLineCashReceived(line) : 0,
      cashChange: line.method === 'Efectivo' ? getPaymentLineCashChange(line) : 0,
    }));

  if (amount <= 0) {
    return { error: 'Ingresá un monto mayor a cero.' };
  }
  if (Number.isFinite(maxAmount) && amount > Number(maxAmount || 0)) {
    return { error: 'El monto no puede superar el saldo restante del pedido.' };
  }

  const linesTotal = roundOrderPaymentValue(
    normalizedLines.reduce((sum, line) => sum + Number(line.amount || 0), 0)
  );
  if (roundOrderPaymentValue(linesTotal) !== roundOrderPaymentValue(amount)) {
    return { error: 'La suma de métodos debe coincidir con el monto del abono.' };
  }

  const cashLineWithMissing = normalizedLines.find(
    (line) => line.method === 'Efectivo' && roundOrderPaymentValue(line.cashReceived || 0) < roundOrderPaymentValue(line.amount || 0)
  );
  if (cashLineWithMissing) {
    return { error: `El efectivo debe cubrir ${getPaymentMethodLabel(cashLineWithMissing.method)}.` };
  }

  return {
    amount,
    paymentBreakdown: normalizedLines,
    paymentMethod: getPaymentSummary(normalizedLines, normalizedLines[0]?.method || 'Efectivo', normalizedLines[0]?.installments || 0),
    installments: normalizedLines.find((line) => line.method === 'Credito')?.installments || 0,
    cashReceived: normalizedLines
      .filter((line) => line.method === 'Efectivo')
      .reduce((sum, line) => sum + Number(line.cashReceived || 0), 0),
    cashChange: normalizedLines
      .filter((line) => line.method === 'Efectivo')
      .reduce((sum, line) => sum + Number(line.cashChange || 0), 0),
  };
};

const buildRecordView = (record, membersMap, type) => {
  const member = record.memberId ? membersMap.get(String(record.memberId)) : null;
  return {
    ...record,
    type,
    customerKind: member ? 'Socio' : 'No socio',
    customerName: member?.name || record.customerName || 'Cliente sin nombre',
    customerPhone: member?.phone || record.customerPhone || 'Sin teléfono',
    status: type === 'budget' ? 'Presupuesto' : deriveOrderStatus({ ...record, currentStatus: normalizeLegacyOrderStatus(record.status) }),
    items: hydrateBudgetSnapshot(record.itemsSnapshot || []),
  };
};

function MiniModal({
  title, children, onClose, onConfirm, confirmLabel, pending, loadingLabel = 'Guardando...',
  maxWidth = 'max-w-md', correction = false, alignActionsRight = false,
}) {
  const dialogRef = useRef(null);
  const busyRef = useRef(pending);
  const titleId = useId();
  busyRef.current = pending;
  useDialogFocus(dialogRef, onClose, busyRef);

  return createPortal(
    <div className="orders-view fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/70 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={pending}
        tabIndex={-1}
        className={`order-mini-dialog flex max-h-[calc(100dvh-36px)] w-full ${maxWidth} flex-col overflow-hidden rounded-[24px] border border-slate-200 bg-white shadow-2xl outline-none`}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-2">
          <h3 id={titleId} className="text-sm font-black uppercase tracking-[0.16em] text-slate-800">{title}</h3>
          <button type="button" aria-label="Cerrar" disabled={pending} onClick={onClose} className="rounded-xl border border-slate-200 bg-white p-2 text-slate-500 transition hover:bg-slate-100"><X size={16} /></button>
        </div>
        <div className="scrollbar-visible min-h-0 overflow-y-auto overscroll-contain p-3">
          <fieldset disabled={pending} className="min-w-0">{children}</fieldset>
        </div>
        <footer className="shrink-0 border-t border-slate-200 px-3 py-2">
          <div className={`grid grid-cols-2 gap-2 ${alignActionsRight ? 'lg:ml-auto lg:w-[44%]' : ''}`}>
            <button type="button" onClick={onClose} disabled={pending} className="rounded-[14px] border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-600 transition hover:bg-slate-100">
              Cancelar
            </button>
            <AsyncActionButton
              onAction={onConfirm}
              pending={pending}
              loadingLabel={loadingLabel}
              className={`rounded-[14px] border px-4 py-2 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-60 ${correction
                ? 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100'
                : 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100'}`}
            >
              {confirmLabel}
            </AsyncActionButton>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

function FilterSelect({ label, value, options, onChange }) {
  const [isOpen, setIsOpen] = useState(false);
  const controlRef = useRef(null);
  const selectedOption = options.find((option) => option.value === value) || options[0];

  useEffect(() => {
    if (!isOpen) return undefined;

    const closeOnOutsideClick = (event) => {
      if (!controlRef.current?.contains(event.target)) setIsOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key !== 'Escape') return;
      setIsOpen(false);
      controlRef.current?.querySelector('.orders-filter-trigger')?.focus();
    };

    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [isOpen]);

  return (
    <div ref={controlRef} className={`orders-filter-control ${isOpen ? 'is-open' : ''}`}>
      <button
        type="button"
        className="orders-filter-trigger"
        onClick={() => setIsOpen((current) => !current)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={`${label}: ${selectedOption.label}`}
      >
        <span>{label}</span>
        <strong>{selectedOption.label}</strong>
        <ChevronDown size={13} aria-hidden="true" />
      </button>

      {isOpen && (
        <div className="orders-filter-menu" role="listbox" aria-label={`Opciones de ${label.toLowerCase()}`}>
          {options.map((option) => {
            const isSelected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`orders-filter-option ${isSelected ? 'is-selected' : ''}`}
                onClick={() => {
                  onChange(option.value);
                  setIsOpen(false);
                }}
              >
                <span>{option.label}</span>
                {isSelected && <CheckCircle2 size={12} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const RecordCard = React.memo(function RecordCard({ record, isActive, onSelect }) {
  const hasPendingStock = record.type === 'order' && isOrderStockPending(record);
  const itemCount = record.items?.length || record.itemsSnapshot?.length || 0;
  const recordTitle = getCustomRecordTitle(record);
  return (
    <button
      type="button"
      onClick={() => onSelect(`${record.type}-${record.id}`)}
      aria-pressed={isActive}
      className={`order-record-card ${isActive ? 'is-active' : ''}`}
    >
      <div className="order-record-topline">
        <div className="order-record-labels">
          <span>{getRecordTypeLabel(record)}</span>
          {record.type === 'order' && (
            <span className={`order-record-status rounded-full border uppercase ${STATUS_STYLES[record.status] || STATUS_STYLES.Pendiente}`}>{record.status}</span>
          )}
          {hasPendingStock && <span className="order-record-stock">Stock pendiente</span>}
        </div>
        <div className="order-record-reference">
          <span>{formatOrderCreatedDate(record)}</span>
          <span>{formatRecordCode(record)}</span>
        </div>
      </div>

      <div className="order-record-main">
        <div className="min-w-0">
          <p className="order-record-customer" title={record.customerName}>{record.customerName}</p>
          {recordTitle && <p className="order-record-title" title={recordTitle}><span>Título:</span> {recordTitle}</p>}
        </div>
        <p className="order-record-amount"><FancyPrice amount={record.totalAmount} /></p>
      </div>

      <p className="order-record-client">{record.customerKind} · {record.customerPhone}</p>
      {record.eventLabel && <p className="order-record-note">{record.eventLabel}</p>}

      <div className="order-record-footer">
        <div className="order-record-stats">
          {record.type === 'budget' ? <span>Items: {itemCount}</span> : <><span>Seña: {formatCurrency(record.depositAmount || 0)}</span><span>Restante: {formatCurrency(record.remainingAmount || 0)}</span></>}
        </div>
      </div>
    </button>
  );
});

function OrderPaymentEditor({ draft, onChange, maxAmount, title = 'Abono', hint = '', compact = false, variant = 'default', error = '' }) {
  const editorId = useId();
  const normalizedLines = useMemo(() => getNormalizedOrderDraftLines(draft), [draft]);
  const totalAmount = Math.max(roundOrderPaymentValue(draft?.amountInput || 0), 0);
  const paymentSummary = getPaymentSummary(
    normalizedLines.filter((line) => Number(line.amount || 0) > 0),
    normalizedLines[0]?.method || 'Efectivo',
    normalizedLines.find((line) => line.method === 'Credito')?.installments || 0,
  );

  const updateDraft = (updater) => {
    onChange((prev) => {
      const nextDraft = typeof updater === 'function' ? updater(prev) : updater;
      return {
        ...nextDraft,
        paymentLines: Array.isArray(nextDraft.paymentLines) ? nextDraft.paymentLines : [],
      };
    });
  };

  const handleMethodSelect = (methodId, lineIndex) => {
    updateDraft((prev) => {
      const nextLines = getNormalizedOrderDraftLines(prev).map((line) => ({ ...line }));
      const targetIndex = prev.isSplitPayment ? (lineIndex ?? (prev.activeLineIndex === 1 ? 1 : 0)) : 0;
      nextLines[targetIndex] = {
        ...nextLines[targetIndex],
        method: methodId,
        installments: methodId === 'Credito' ? Number(nextLines[targetIndex].installments || 1) || 1 : 0,
        cashReceived: methodId === 'Efectivo' ? nextLines[targetIndex].cashReceived : '',
      };

      return {
        ...prev,
        paymentLines: nextLines,
      };
    });
  };

  const handleSplitToggle = () => {
    updateDraft((prev) => {
      const nextLines = getNormalizedOrderDraftLines(prev);
      if (prev.isSplitPayment) {
        return {
          ...prev,
          isSplitPayment: false,
          activeLineIndex: 0,
          paymentLines: [nextLines[0]],
        };
      }

      return {
        ...prev,
        isSplitPayment: true,
        activeLineIndex: 0,
        paymentLines: [
          nextLines[0],
          nextLines[1] || createPaymentLine({ id: 'order_secondary', method: nextLines[0]?.method === 'Efectivo' ? 'Debito' : 'Efectivo', amount: 0 }),
        ],
      };
    });
  };

  const handlePrimaryAmountChange = (value) => {
    updateDraft((prev) => {
      const nextLines = getNormalizedOrderDraftLines(prev).map((line, index) => (
        index === 0
          ? { ...line, amount: Math.min(Math.max(roundOrderPaymentValue(value), 0), totalAmount) }
          : line
      ));
      return {
        ...prev,
        paymentLines: nextLines,
      };
    });
  };

  const handleInstallmentsChange = (lineIndex, value) => {
    updateDraft((prev) => {
      const nextLines = getNormalizedOrderDraftLines(prev).map((line, index) => (
        index === lineIndex ? { ...line, installments: Number(value || 1) || 1 } : line
      ));
      return {
        ...prev,
        paymentLines: nextLines,
      };
    });
  };

  const handleCashReceivedChange = (lineIndex, value) => {
    updateDraft((prev) => {
      const nextLines = getNormalizedOrderDraftLines(prev).map((line, index) => (
        index === lineIndex ? { ...line, cashReceived: value } : line
      ));
      return {
        ...prev,
        paymentLines: nextLines,
      };
    });
  };

  const activeMethod = draft?.isSplitPayment
    ? normalizedLines[draft.activeLineIndex === 1 ? 1 : 0]?.method || normalizedLines[0]?.method || 'Efectivo'
    : normalizedLines[0]?.method || 'Efectivo';

  if (variant === 'deposit') return (
    <div className="pd-payment-editor">
      <label htmlFor={`${editorId}-amount`}><span>{title}</span><input id={`${editorId}-amount`} name="deposit-payment-amount" type="number" inputMode="decimal" autoComplete="off" min="0.01" max={maxAmount} step="0.01" aria-label={title} value={draft?.amountInput || ''} aria-invalid={Boolean(error)} aria-describedby={error ? `${editorId}-error` : undefined} onChange={(event) => onChange((prev) => setOrderPaymentDraftAmount(prev, event.target.value))} placeholder="0,00" /></label>
      {error && <p id={`${editorId}-error`} role="alert" className="pd-field-error">{error}</p>}
      {normalizedLines.map((line, index) => {
        const cashMissing = line.method === 'Efectivo' ? getPaymentLineCashMissing(line) : 0;
        const change = line.method === 'Efectivo' ? getPaymentLineCashChange(line) : 0;
        return <div className="pd-payment-line" key={line.id}>
          <fieldset className="pd-methods"><legend>{draft.isSplitPayment ? `Medio de pago ${index + 1}` : 'Medio de pago'}</legend>{ORDER_PAYMENT_METHODS.map(({ id, label, icon: Icon }) => <label key={id}><input type="radio" name={`${editorId}-method-${index}`} value={id} checked={line.method === id} onChange={() => handleMethodSelect(id, index)} /><Icon size={14} aria-hidden="true" /><span>{label}</span></label>)}</fieldset>
          {draft.isSplitPayment && (index === 0 ? <label><span>Importe con {getPaymentMethodLabel(line.method)}</span><input type="number" inputMode="decimal" min="0" max={totalAmount} step="0.01" name="deposit-first-payment" aria-label="Importe del primer medio de pago" value={line.amount} onChange={(event) => handlePrimaryAmountChange(event.target.value)} /></label> : <p className="pd-split-balance">Resto con {getPaymentMethodLabel(line.method)}<strong>{formatCurrency(line.amount)}</strong></p>)}
          {line.method === 'Credito' && <label><span>Cuotas</span><select aria-label={`Cuotas del pago ${index + 1}`} value={Number(line.installments || 1)} onChange={(event) => handleInstallmentsChange(index, event.target.value)}>{[1, 3, 6, 12].map((value) => <option key={value} value={value}>{value === 1 ? '1 pago' : `${value} cuotas`}</option>)}</select></label>}
          {line.method === 'Efectivo' && <><label><span>Efectivo recibido <small>(opcional)</small></span><input type="number" inputMode="decimal" name={`deposit-cash-${index}`} min="0" step="0.01" value={line.cashReceived === '' ? '' : line.cashReceived} onChange={(event) => handleCashReceivedChange(index, event.target.value)} placeholder="Importe exacto" aria-label={`Efectivo recibido${draft.isSplitPayment ? ` en el pago ${index + 1}` : ''}`} aria-invalid={cashMissing > 0} /><small className="pd-cash-hint">Si dejás este campo vacío, se toma el importe exacto.</small></label>{cashMissing > 0 ? <p className="pd-cash-result is-error" role="status">Faltan para cubrir este pago<strong>{formatCurrency(cashMissing)}</strong></p> : change > 0 && <p className="pd-cash-result" role="status">Vuelto a entregar<strong>{formatCurrency(change)}</strong></p>}</>}
        </div>;
      })}
      <button type="button" className="pd-split-toggle" aria-pressed={draft.isSplitPayment} onClick={handleSplitToggle}>{draft.isSplitPayment ? 'Usar un solo medio de pago' : 'Dividir entre dos medios de pago'}</button>
    </div>
  );

  return (
    <div data-order-payment-editor data-order-payment-split={draft?.isSplitPayment ? 'true' : 'false'} className={compact ? 'space-y-2' : 'space-y-3'}>
      <label className={`block border px-3 py-2 ${compact ? 'rounded-[14px] border-sky-100 bg-sky-50/70' : 'rounded-2xl border-slate-200 bg-slate-50'}`}>
        <span className="mb-1 flex items-center gap-1 text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">
          <Wallet size={11} />
          {title}
        </span>
        <input
          type="number"
          data-dialog-initial-focus
          aria-label={title}
          min="0"
          step="0.01"
          value={draft?.amountInput || ''}
          onChange={(e) => onChange((prev) => setOrderPaymentDraftAmount(prev, e.target.value))}
          className="no-number-spinner w-full bg-transparent text-sm font-semibold text-slate-700 outline-none"
          placeholder="0"
        />
        <div className="mt-1 flex items-center justify-between text-[11px] font-semibold text-slate-500">
          <span>Máximo disponible</span>
          <span className="font-black text-slate-700">{formatCurrency(maxAmount || 0)}</span>
        </div>
      </label>

      <div className={`border p-3 ${compact ? 'rounded-[14px] border-sky-100 bg-sky-50/70' : 'rounded-2xl border-slate-200 bg-slate-50'}`}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Métodos de pago</p>
            <p className="mt-0.5 text-[12px] font-black text-slate-800">{paymentSummary}</p>
            {hint ? <p className="mt-1 text-[11px] font-medium text-slate-500">{hint}</p> : null}
          </div>
          <button
            type="button"
            onClick={handleSplitToggle}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.08em] transition ${
              draft?.isSplitPayment
                ? 'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-700'
                : 'border-slate-200 bg-white text-slate-500 hover:border-fuchsia-200 hover:bg-fuchsia-50 hover:text-fuchsia-700'
            }`}
          >
            <Plus size={11} />
            {draft?.isSplitPayment ? 'Quitar pago extra' : 'Dividir en 2'}
          </button>
        </div>

        <div data-order-payment-methods className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {ORDER_PAYMENT_METHODS.map(({ id, label, icon: Icon }) => {
            const isActive = activeMethod === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleMethodSelect(id)}
                className={`inline-flex items-center justify-center gap-1 rounded-xl border px-2 py-2 text-[10px] font-black uppercase tracking-[0.08em] transition ${
                  isActive
                    ? 'border-sky-200 bg-sky-50 text-sky-700'
                    : 'border-slate-200 bg-white text-slate-500 hover:border-sky-200 hover:bg-sky-50 hover:text-sky-700'
                }`}
              >
                <Icon size={12} />
                {label}
              </button>
            );
          })}
        </div>

        <div className={`mt-3 grid gap-2 ${draft?.isSplitPayment ? 'md:grid-cols-2' : ''}`}>
          {normalizedLines.map((line, index) => {
            const cashMissing = line.method === 'Efectivo' ? getPaymentLineCashMissing(line) : 0;
            const cashChange = line.method === 'Efectivo' ? getPaymentLineCashChange(line) : 0;

            return (
              <div
                key={line.id || `order_line_${index}`}
                data-order-payment-line
                className={`border p-3 ${compact ? 'rounded-[14px]' : 'rounded-2xl'} ${
                  draft?.isSplitPayment && draft?.activeLineIndex === index
                    ? 'border-sky-200 bg-white shadow-sm'
                    : compact ? 'border-sky-100 bg-white/90' : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">
                      {index === 0 ? (draft?.isSplitPayment ? 'Método 1' : 'Método') : 'Método 2'}
                    </p>
                    <p className="mt-0.5 text-[12px] font-black text-slate-800">{getPaymentMethodLabel(line.method)}</p>
                  </div>
                  {draft?.isSplitPayment ? (
                    <button
                      type="button"
                      onClick={() => onChange((prev) => ({ ...prev, activeLineIndex: index }))}
                      className={`rounded-full border px-2 py-1 text-[9px] font-black uppercase tracking-[0.08em] ${
                        draft?.activeLineIndex === index
                          ? 'border-sky-200 bg-sky-50 text-sky-700'
                          : 'border-slate-200 bg-slate-50 text-slate-500'
                      }`}
                    >
                      Editar
                    </button>
                  ) : null}
                </div>

                <div data-order-payment-amount className={`mt-2 rounded-xl border px-3 py-2 ${compact ? 'border-sky-100 bg-white/90' : 'border-slate-200 bg-slate-50'}`}>
                  <p className="text-[9px] font-black uppercase tracking-[0.1em] text-slate-400">Monto</p>
                  {draft?.isSplitPayment && index === 0 ? (
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.amount}
                      onChange={(e) => handlePrimaryAmountChange(e.target.value)}
                      className="no-number-spinner mt-1 w-full bg-transparent text-sm font-black text-slate-800 outline-none"
                    />
                  ) : (
                    <p className="mt-1 text-sm font-black text-slate-800">{formatCurrency(line.amount || 0)}</p>
                  )}
                </div>

                {line.method === 'Credito' ? (
                  <select
                    className="mt-2 w-full rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-700 outline-none"
                    value={Number(line.installments || 1)}
                    onChange={(e) => handleInstallmentsChange(index, e.target.value)}
                  >
                    <option value={1}>1 pago</option>
                    <option value={3}>3 cuotas</option>
                    <option value={6}>6 cuotas</option>
                    <option value={12}>12 cuotas</option>
                  </select>
                ) : null}

                {line.method === 'Efectivo' && !draft?.isSplitPayment ? (
                  <div className="mt-2 space-y-2">
                    <label className={`block rounded-xl border px-3 py-2 ${compact ? 'border-sky-100 bg-white/90' : 'border-slate-200 bg-slate-50'}`}>
                      <span className="text-[9px] font-black uppercase tracking-[0.1em] text-slate-400">Monto recibido</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.cashReceived === '' ? '' : Number(line.cashReceived || 0)}
                        onChange={(e) => handleCashReceivedChange(index, e.target.value)}
                        placeholder="Ingresar efectivo recibido"
                        className="no-number-spinner mt-1 w-full bg-transparent text-sm font-black text-slate-800 outline-none"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2 text-[11px] font-semibold">
                      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                        <p className="text-[9px] font-black uppercase tracking-[0.1em] text-slate-400">Cambio</p>
                        <p className="mt-1 font-black text-emerald-700">{formatCurrency(cashChange)}</p>
                      </div>
                      <div className={`rounded-xl border px-3 py-2 ${cashMissing > 0 ? 'border-rose-200 bg-rose-50' : 'border-slate-200 bg-slate-50'}`}>
                        <p className={`text-[9px] font-black uppercase tracking-[0.1em] ${cashMissing > 0 ? 'text-rose-400' : 'text-slate-400'}`}>Falta</p>
                        <p className={`mt-1 font-black ${cashMissing > 0 ? 'text-rose-700' : 'text-slate-700'}`}>{formatCurrency(cashMissing)}</p>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default function OrdersView({ budgets, orders, members, inventory, categories, offers, currentUser = null, isLoading = false, emptyStateMessage = '', onCreateBudget, onCreateProductDeposit, onUpdateBudget, onUpdateOrder, onUpdateOrderDeposit, onDeleteBudget, onDeleteOrder, onConvertBudgetToOrder, onRegisterOrderPayment, onCancelOrder, onMarkOrderRetired, onPrintRecord }) {
  const [section, setSection] = useState('budgets');
  const [depositMobileDetail, setDepositMobileDetail] = useState(false);
  const [depositModal, setDepositModal] = useState(null);
  const [productDepositPaymentDraft, setProductDepositPaymentDraft] = useState(() => createOrderPaymentDraft(0));
  const closeProductDepositModal = useCallback(() => setDepositModal(null), []);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [isBudgetModalOpen, setIsBudgetModalOpen] = useState(false);
  const [editingBudget, setEditingBudget] = useState(null);
  const [isSavingBudget, setIsSavingBudget] = useState(false);
  const [convertTarget, setConvertTarget] = useState(null);
  const [pickupDate, setPickupDate] = useState('');
  const [convertPaymentDraft, setConvertPaymentDraft] = useState(() => createOrderPaymentDraft(0));
  const [isConverting, setIsConverting] = useState(false);
  const [paymentTarget, setPaymentTarget] = useState(null);
  const [paymentDraft, setPaymentDraft] = useState(() => createOrderPaymentDraft(0));
  const [isSavingPayment, setIsSavingPayment] = useState(false);
  const paymentSaveRef = useRef(false);
  const closeOrderPayment = useCallback(() => { if (!paymentSaveRef.current) setPaymentTarget(null); }, []);
  const [depositEditTarget, setDepositEditTarget] = useState(null);
  const [depositEditDraft, setDepositEditDraft] = useState(() => createOrderPaymentDraft(0));
  const [isSavingDepositEdit, setIsSavingDepositEdit] = useState(false);
  const depositAmount = convertPaymentDraft.amountInput;
  const setDepositAmount = (value) => setConvertPaymentDraft((prev) => setOrderPaymentDraftAmount(prev, value));
  const { isPending, runAction } = usePendingAction();
  const canCreateBudget = hasPermission(currentUser, 'orders.createBudget');
  const canEditBudget = hasPermission(currentUser, 'orders.editBudget');
  const canDeleteBudget = hasPermission(currentUser, 'orders.deleteBudget');
  const canCreateOrder = hasPermission(currentUser, 'orders.createOrder');
  const canEditOrder = hasPermission(currentUser, 'orders.editOrder');
  const canCancelOrder = hasPermission(currentUser, 'orders.cancelOrder');
  const canDeleteOrder = hasPermission(currentUser, 'orders.deleteOrder');
  const canMarkRetired = hasPermission(currentUser, 'orders.markRetired');
  const canRegisterOrderPayment = hasPermission(currentUser, 'orders.registerPayment');
  const depositEditAmount = Math.max(roundOrderPaymentValue(depositEditDraft.amountInput || 0), 0);
  const depositEditAdditionalPaid = depositEditTarget
    ? Math.max(
        roundOrderPaymentValue(depositEditTarget.paidTotal || 0) -
          roundOrderPaymentValue(depositEditTarget.depositAmount || 0),
        0,
      )
    : 0;
  const depositEditMaxAmount = depositEditTarget
    ? Math.max(
        roundOrderPaymentValue(depositEditTarget.totalAmount || 0) - depositEditAdditionalPaid,
        0,
      )
    : 0;
  const depositEditNextPaidTotal = Math.min(
    roundOrderPaymentValue(depositEditAdditionalPaid + depositEditAmount),
    roundOrderPaymentValue(depositEditTarget?.totalAmount || 0),
  );
  const depositEditNextRemaining = Math.max(
    roundOrderPaymentValue(depositEditTarget?.totalAmount || 0) - depositEditNextPaidTotal,
    0,
  );

  const membersMap = useMemo(() => new Map((members || []).map((member) => [String(member.id), member])), [members]);
  const { inventoryById, inventoryByTitle } = useMemo(() => {
    const byId = new Map();
    const byTitle = new Map();
    for (const product of inventory || []) {
      byId.set(String(product.id), product);
      const title = String(product.title || '').trim().toLowerCase();
      if (title) byTitle.set(title, product);
    }
    return { inventoryById: byId, inventoryByTitle: byTitle };
  }, [inventory]);
  const allRecords = useMemo(() => {
    const activeOrders = (orders || []).filter((record) => record.isActive !== false);
    const linkedBudgetIds = new Set(
      activeOrders
        .map((record) => record.budgetId)
        .filter((budgetId) => budgetId !== undefined && budgetId !== null)
        .map((budgetId) => String(budgetId))
    );
    const budgetRecords = (budgets || [])
      .filter((record) => record.isActive !== false)
      .filter((record) => !linkedBudgetIds.has(String(record.id)))
      .map((record) => buildRecordView(record, membersMap, 'budget'));
    const orderRecords = activeOrders.map((record) => buildRecordView(record, membersMap, 'order'));
    return sortOrdersByCreatedDate([...budgetRecords, ...orderRecords]);
  }, [budgets, orders, membersMap]);
  const eligibleRecords = useMemo(() => {
    return allRecords.filter((record) => {
      if (isProductDeposit(record) !== (section === 'deposits')) return false;
      if (typeFilter !== 'all' && record.type !== typeFilter) return false;
      if (section === 'deposits') {
        const stage = getProductDepositStage(record).id;
        if (statusFilter === 'pending' && stage !== 'pending') return false;
        if (statusFilter === 'ready' && stage !== 'ready') return false;
        if (statusFilter === 'closed' && !['collected', 'cancelled'].includes(stage)) return false;
      } else if (statusFilter !== 'all' && record.status !== statusFilter) return false;
      return true;
    });
  }, [allRecords, statusFilter, typeFilter, section]);
  const recordTexts = useMemo(() => eligibleRecords.map((record) => normalizeSearchText([
    record.customerName, record.customerPhone, record.documentTitle, record.eventLabel,
    record.status, record.customerKind, ...record.items.map((item) => item.title), formatRecordCode(record),
  ].filter(Boolean).join(' '))), [eligibleRecords]);
  const filteredRecords = useMemo(() => {
    const words = getSearchTerms(search);
    if (!words.length) return eligibleRecords;
    return eligibleRecords.filter((_, index) => words.every((word) => recordTexts[index].includes(word)));
  }, [eligibleRecords, recordTexts, search]);
  const visibleRecordsFeed = useIncrementalFeed(filteredRecords, {
    batchSize: 15,
    compactBatchSize: 8,
    resetKey: `${section}|${search}|${typeFilter}|${statusFilter}`,
  });
  const firstKey = filteredRecords.length ? `${filteredRecords[0].type}-${filteredRecords[0].id}` : null;
  const [selectedKey, setSelectedKey] = useState(firstKey);
  const selectedRecord = useMemo(() => selectedKey
    ? filteredRecords.find(record => `${record.type}-${record.id}` === selectedKey) || null
    : null, [filteredRecords, selectedKey]);
  useEffect(() => {
    if (!selectedRecord && selectedKey !== firstKey) setSelectedKey(firstKey);
  }, [firstKey, selectedKey, selectedRecord]);
  const hasSourceRecords = (budgets?.length || 0) > 0 || (orders?.length || 0) > 0;
  if (isLoading && !hasSourceRecords) {
    return (
      <div className="flex h-full items-center justify-center rounded-[28px] border border-slate-200 bg-white shadow-sm">
        <div className="text-center">
          <p className="text-sm font-black uppercase tracking-[0.18em] text-slate-400">Cargando pedidos</p>
          <p className="mt-2 text-sm font-medium text-slate-500">Estamos trayendo presupuestos y pedidos sin frenar el resto de la app.</p>
        </div>
      </div>
    );
  }

  if (emptyStateMessage && !hasSourceRecords) {
    return (
      <div className="flex h-full items-center justify-center rounded-[28px] border border-slate-200 bg-white shadow-sm">
        <div className="max-w-md text-center">
          <p className="text-sm font-black uppercase tracking-[0.18em] text-slate-400">Pedidos no disponibles</p>
          <p className="mt-2 text-sm font-medium text-slate-500">{emptyStateMessage}</p>
        </div>
      </div>
    );
  }
  const linkedOrderForBudget = selectedRecord?.type === 'budget' ? orders.find((order) => String(order.budgetId) === String(selectedRecord.id) && order.isActive !== false) : null;
  const selectedRecordTitle = getCustomRecordTitle(selectedRecord);
  const selectedRecordStatus = selectedRecord?.type === 'order' ? selectedRecord.status : '';
  const selectedRecordStatusTone = STATUS_TONES[selectedRecordStatus] || 'warning';
  const selectedOrderPaymentHistory = selectedRecord?.type === 'order' ? (selectedRecord.paymentHistory || []) : [];
  const showPaymentMethods = selectedRecord?.type === 'budget' ||
    (selectedRecord?.paidTotal > 0 && !selectedOrderPaymentHistory.length);
  const paymentMethods = showPaymentMethods ? getPaymentBreakdownDisplayItems(
    selectedRecord.paymentBreakdown, selectedRecord.paymentMethod || 'Efectivo',
    selectedRecord.installments || 0, 0, 0,
    selectedRecord.type === 'budget' ? selectedRecord.totalAmount : selectedRecord.paidTotal,
  ).map((item) => item.title).join(' + ') : '';
  const resolveRecordItemProduct = (item) => {
    if (item?.productId !== null && item?.productId !== undefined) {
      const productFromId = inventoryById.get(String(item.productId));
      if (productFromId) return productFromId;
    }

    const normalizedTitle = String(item?.title || '').trim().toLowerCase();
    if (!normalizedTitle) return null;
    return inventoryByTitle.get(normalizedTitle) || null;
  };

  const handleSaveProductDeposit = async (payload) => {
    if (depositModal?.record) return onUpdateOrder(depositModal.record.id, payload);
    const payment = buildOrderPaymentPayload(productDepositPaymentDraft, payload.totalAmount);
    if (payment.error) throw new Error(payment.error);
    const saved = await onCreateProductDeposit(payload, payment);
    if (saved) {
      setSearch('');
      setStatusFilter('all');
      setSelectedKey(`order-${saved.id}`);
      setDepositMobileDetail(true);
    }
    return saved;
  };

  const handleSaveBudget = async (payload) => {
    setIsSavingBudget(true);
    try {
      let savedRecord = null;
      if (editingBudget?.type === 'order') savedRecord = await onUpdateOrder(editingBudget.id, payload);
      else if (editingBudget) savedRecord = await onUpdateBudget(editingBudget.id, payload);
      else savedRecord = await onCreateBudget(payload);
      if (!savedRecord) return null;
      setIsBudgetModalOpen(false);
      setEditingBudget(null);
      return savedRecord;
    } finally {
      setIsSavingBudget(false);
    }
  };

  const handleConvertBudget = async () => {
    if (!convertTarget) return;
    const pickupError = getOrderPickupDateError(pickupDate);
    if (pickupError) return void Swal.fire('Fecha inválida', pickupError, 'warning');
    const normalizedDepositPayload = buildOrderPaymentPayload(convertPaymentDraft, convertTarget.totalAmount || 0);
    if (convertPaymentDraft.amountInput && normalizedDepositPayload.error) {
      return void Swal.fire('Seña inválida', normalizedDepositPayload.error, 'warning');
    }
    const normalizedDeposit = Math.max(Number(depositAmount || 0), 0);
    const missingFields = [];
    if (!pickupDate) missingFields.push('fecha de retiro');
    if (normalizedDeposit <= 0) missingFields.push('seña inicial');
    if (missingFields.length > 0) {
      const result = await Swal.fire({
        title: 'Datos opcionales sin completar',
        text: missingFields.length === 2 ? 'No seleccionaste fecha de retiro ni seña inicial. ¿Continuar sin agregar?' : `No seleccionaste ${missingFields[0]}. ¿Continuar sin agregar?`,
        icon: 'question',
        showCancelButton: true,
        confirmButtonText: 'Sí, continuar',
        cancelButtonText: 'No',
        confirmButtonColor: '#0ea5e9',
        cancelButtonColor: '#94a3b8',
      });
      if (!result.isConfirmed) return;
    }
    setIsConverting(true);
    try {
      const newOrder = await onConvertBudgetToOrder(convertTarget, {
        pickupDate: normalizeOrderPickupDate(pickupDate) || null,
        depositPayment: normalizedDeposit > 0 ? normalizedDepositPayload : { amount: 0, paymentBreakdown: [] },
      });
      if (newOrder?.id) {
        setSelectedKey(`order-${newOrder.id}`);
      }
      setConvertTarget(null);
      setPickupDate('');
      setConvertPaymentDraft(createOrderPaymentDraft(0));
    } finally {
      setIsConverting(false);
    }
  };

  const handleSavePayment = async () => {
    if (paymentSaveRef.current) return null;
    const normalizedPayment = buildOrderPaymentPayload(paymentDraft, paymentTarget?.remainingAmount || 0);
    if (normalizedPayment.error) {
      if (isProductDeposit(paymentTarget)) throw new Error(normalizedPayment.error);
      await Swal.fire('Monto inválido', normalizedPayment.error, 'warning');
      return null;
    }
    if (!paymentTarget) return null;
    paymentSaveRef.current = true;
    setIsSavingPayment(true);
    try {
      const saved = await onRegisterOrderPayment(paymentTarget, normalizedPayment);
      if (!saved) return null;
      if (isProductDeposit(paymentTarget)) {
        setStatusFilter('all');
        setSelectedKey(`order-${saved.id}`);
        setDepositMobileDetail(true);
      }
      setPaymentTarget(null);
      setPaymentDraft(createOrderPaymentDraft(0));
      return saved;
    } finally {
      paymentSaveRef.current = false;
      setIsSavingPayment(false);
    }
  };

  const openDepositEditor = (orderRecord) => {
    setDepositEditTarget(orderRecord);
    setDepositEditDraft(createOrderDepositDraft(orderRecord));
  };

  const closeDepositEditor = () => {
    setDepositEditTarget(null);
    setDepositEditDraft(createOrderPaymentDraft(0));
  };

  const handleSaveDepositEdit = async () => {
    if (!depositEditTarget) return;
    const normalizedDeposit = Math.max(roundOrderPaymentValue(depositEditDraft.amountInput || 0), 0);
    const normalizedPayment = normalizedDeposit > 0
      ? buildOrderPaymentPayload(depositEditDraft, depositEditMaxAmount)
      : { amount: 0, paymentBreakdown: [] };

    if (normalizedPayment.error) {
      return void Swal.fire('Se\u00f1a inv\u00e1lida', normalizedPayment.error, 'warning');
    }
    if (normalizedDeposit <= 0) {
      const result = await Swal.fire({
        title: 'Quitar se\u00f1a inicial',
        text: depositEditAdditionalPaid > 0
          ? 'La se\u00f1a quedar\u00e1 en cero. Los pagos posteriores se conservar\u00e1n.'
          : 'La se\u00f1a quedar\u00e1 en cero y el pedido volver\u00e1 a quedar sin pagos.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'S\u00ed, quitar se\u00f1a',
        cancelButtonText: 'Volver',
        confirmButtonColor: '#d97706',
        cancelButtonColor: '#64748b',
      });
      if (!result.isConfirmed) return;
    }

    setIsSavingDepositEdit(true);
    try {
      const updatedOrder = await onUpdateOrderDeposit(depositEditTarget, normalizedPayment);
      if (!updatedOrder) return;
      closeDepositEditor();
    } finally {
      setIsSavingDepositEdit(false);
    }
  };

  const handleRetireOrder = async (orderRecord) => {
    if (Number(orderRecord.remainingAmount || 0) > 0) return void Swal.fire('Saldo pendiente', 'El pedido debe estar totalmente abonado para retirarse.', 'warning');
    const result = await Swal.fire({ title: 'Marcar como retirado', text: isProductDeposit(orderRecord) ? 'Confirmá que el socio recibió los productos. La reserva quedará cerrada como entregada.' : 'El pedido quedará cerrado como entregado.', icon: 'question', showCancelButton: true, confirmButtonText: 'Sí, marcar', cancelButtonText: 'Cancelar', confirmButtonColor: '#059669', cancelButtonColor: '#94a3b8' });
    if (result.isConfirmed) {
      const saved = await onMarkOrderRetired(orderRecord);
      if (saved && isProductDeposit(orderRecord)) { setStatusFilter('all'); setSelectedKey(`order-${saved.id}`); }
    }
  };

  const handleCancelSelectedOrder = async (orderRecord) => {
    const currentDeposit = Number(orderRecord.depositAmount || 0);
    const currentPaid = Number(orderRecord.paidTotal || 0);
    const hasDeposit = currentDeposit > 0 || currentPaid > 0;
    const result = await Swal.fire({
      title: isProductDeposit(orderRecord) ? 'Cancelar reserva' : 'Cancelar pedido',
      text: isProductDeposit(orderRecord)
        ? `Los productos volverán al stock disponible. Podés devolver ${formatCurrency(currentPaid)} o conservar la seña inicial de ${formatCurrency(Math.min(currentDeposit, currentPaid))}.${currentPaid > currentDeposit ? ` Si conservás la seña, se devolverán ${formatCurrency(currentPaid - currentDeposit)} de los otros abonos.` : ''}`
        : hasDeposit ? 'Elegí si querés conservar la seña o devolverla.' : 'El pedido pasará a estado cancelado.',
      icon: 'warning',
      showCancelButton: true,
      showDenyButton: hasDeposit,
      confirmButtonText: hasDeposit ? 'Conservar seña' : 'Cancelar pedido',
      denyButtonText: 'Devolver seña',
      cancelButtonText: 'Volver',
      confirmButtonColor: '#dc2626',
      denyButtonColor: '#0f766e',
      cancelButtonColor: '#94a3b8',
    });
    if (!result.isConfirmed && !result.isDenied) return;
    const saved = await onCancelOrder(orderRecord, { keepDeposit: result.isConfirmed });
    if (saved && isProductDeposit(orderRecord)) { setStatusFilter('all'); setSelectedKey(`order-${saved.id}`); }
  };

  const handleDeleteSelectedBudget = async (budgetRecord) => {
    const linkedOrder = orders.find((order) => String(order.budgetId) === String(budgetRecord.id) && order.isActive !== false) || null;
    const result = await Swal.fire({
      title: 'Eliminar presupuesto',
      text: linkedOrder ? 'Este presupuesto ya tiene un pedido vinculado. Se eliminará solo el presupuesto y el pedido se mantendrá.' : 'El presupuesto dejará de aparecer en Pedidos.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Sí, eliminar',
      cancelButtonText: 'Volver',
      confirmButtonColor: '#dc2626',
      cancelButtonColor: '#94a3b8',
    });
    if (result.isConfirmed) await onDeleteBudget(budgetRecord);
  };

  const handleDeleteSelectedOrder = async (orderRecord) => {
    // Borrar un pedido ya retirado deshace la compra entera (venta anulada,
    // stock devuelto, puntos quitados). Antes el aviso decía solo que "dejaba de
    // aparecer" y se borraron pedidos buscando cambiarles la fecha.
    const pointsCredited = Number(orderRecord.pointsCredited || 0);
    const undoesSale = orderRecord.status === 'Retirado';
    const consequences = [
      undoesSale ? 'Se <b>anula la venta</b> del pedido y sale de la caja, el Historial y Métricas.' : '',
      undoesSale ? 'Los productos <b>vuelven al stock</b>.' : '',
      pointsCredited > 0 ? `Al cliente se le <b>quitan ${pointsCredited} puntos</b>.` : '',
    ].filter(Boolean);
    const html = consequences.length > 0
      ? `<div style="text-align:left;font-size:14px">Además de sacarlo de Pedidos:<ul style="margin:8px 0 8px 18px;list-style:disc">${consequences.map((line) => `<li>${line}</li>`).join('')}</ul>Para corregir solo la fecha, usá <b>Historial → Editar</b> en la venta. No hace falta borrar.</div>`
      : 'El pedido dejará de aparecer en Pedidos.';
    const result = await Swal.fire({ title: 'Eliminar pedido', html, icon: 'warning', showCancelButton: true, focusCancel: true, confirmButtonText: consequences.length > 0 ? 'Sí, deshacer la compra' : 'Sí, eliminar', cancelButtonText: 'Volver', confirmButtonColor: '#dc2626', cancelButtonColor: '#94a3b8' });
    if (result.isConfirmed) await onDeleteOrder(orderRecord);
  };

  return (
    <>
      <div className={`orders-view grid h-full min-h-0 gap-0 xl:grid-cols-[356px_minmax(0,1fr)] ${section === 'deposits' ? 'product-deposits-workspace' : ''}`} data-mobile-detail={depositMobileDetail}>
        <div className="pd-rail min-h-0 border-b border-slate-200 bg-white xl:border-b-0 xl:border-r">
          <div className="flex h-full min-h-0 flex-col">
            <div className="orders-rail-toolbar">
              <div className="orders-section-tabs" role="group" aria-label="Apartados de presupuestos">
                <button type="button" aria-pressed={section === 'budgets'} onClick={() => { setSection('budgets'); setDepositMobileDetail(false); setTypeFilter('all'); setStatusFilter('all'); setSearch(''); }}>Presupuestos y pedidos</button>
                <button type="button" aria-pressed={section === 'deposits'} onClick={() => { setSection('deposits'); setDepositMobileDetail(false); setTypeFilter('all'); setStatusFilter('all'); setSearch(''); }}>Productos señados</button>
              </div>
              <div className="orders-rail-heading">
                <div className="min-w-0">
                  <p className="orders-rail-title">{section === 'deposits' ? 'Productos señados' : 'Pedidos y presupuestos'}</p>
                  <p className="orders-rail-subtitle">Seña, saldo y retiro en un solo lugar.</p>
                </div>
                {(section === 'deposits' ? canCreateOrder : canCreateBudget) && <button
                    type="button"
                    onClick={() => { if (section === 'deposits') { setProductDepositPaymentDraft(createOrderPaymentDraft(0)); setDepositModal({ record: null }); } else { setEditingBudget(null); setIsBudgetModalOpen(true); } }}
                    className="orders-create-budget"
                  >
                    <Plus size={12} />
                    {section === 'deposits' ? 'Registrar seña' : 'Nuevo presupuesto'}
                  </button>}
              </div>

              <label className="orders-search-control">
                <Search size={14} aria-hidden="true" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Socio, producto o código…"
                  aria-label={section === 'deposits' ? 'Buscar productos señados' : 'Buscar pedidos y presupuestos'}
                />
              </label>

              <div className="orders-filter-heading">
                <span>Organizar listado</span>
                <div>
                  <span>{filteredRecords.length} {filteredRecords.length === 1 ? 'resultado' : 'resultados'}</span>
                  {(search || typeFilter !== 'all' || statusFilter !== 'all') && (
                    <button type="button" onClick={() => { setSearch(''); setTypeFilter('all'); setStatusFilter('all'); }}>
                      Limpiar
                    </button>
                  )}
                </div>
              </div>

              {section === 'deposits' ? <div className="pd-filters" role="group" aria-label="Filtrar reservas">{[['all', 'Todos'], ['pending', 'Falta pagar'], ['ready', 'Para retirar'], ['closed', 'Cerrados']].map(([value, label]) => <button type="button" key={value} aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)}>{label}</button>)}</div> : <div className="orders-filter-grid">
                <FilterSelect label="Tipo" value={typeFilter} options={ORDER_TYPE_FILTER_OPTIONS} onChange={setTypeFilter} />
                <FilterSelect label="Estado" value={statusFilter} options={ORDER_STATUS_FILTER_OPTIONS} onChange={setStatusFilter} />
              </div>}
            </div>
            <div ref={visibleRecordsFeed.scrollRef} className="min-h-0 flex-1 overflow-y-auto bg-slate-50/70 px-2 py-1.5 scrollbar-visible" onScroll={visibleRecordsFeed.handleScroll}>
              <div className="space-y-1.5">
                {visibleRecordsFeed.visibleItems.map((record) => section === 'deposits' ? <ProductDepositCard key={record.id} record={record} isActive={`order-${record.id}` === selectedKey} onSelect={() => { setSelectedKey(`order-${record.id}`); setDepositMobileDetail(true); }} /> : <RecordCard key={`${record.type}-${record.id}`} record={record} isActive={`${record.type}-${record.id}` === selectedKey} onSelect={setSelectedKey} />)}
                {filteredRecords.length === 0 && <div className="rounded-[24px] border border-dashed border-slate-300 bg-slate-50 px-4 py-12 text-center"><p className="text-sm font-bold text-slate-500">{section === 'deposits' && !search && statusFilter === 'all' ? 'Todavía no hay productos señados. Registrá una seña para apartar productos.' : 'No hay registros que coincidan con la búsqueda.'}</p></div>}
              </div>
            </div>
            {filteredRecords.length > 0 && (
              <div className="border-t border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold text-slate-500">
                Mostrando <span className="font-black text-slate-700">{visibleRecordsFeed.visibleCount}</span> de <span className="font-black text-slate-700">{filteredRecords.length}</span> {filteredRecords.length === 1 ? 'registro' : 'registros'}
              </div>
            )}
          </div>
        </div>
        <div className="pd-main min-h-0 bg-slate-50">
          {section === 'deposits' && <button type="button" className="pd-mobile-back" onClick={() => setDepositMobileDetail(false)}>← Volver al listado</button>}
          {section === 'deposits' ? (selectedRecord ? <ProductDepositDetail key={selectedRecord.id} record={selectedRecord}
            permissions={{ edit: canEditOrder, payment: canRegisterOrderPayment, retire: canMarkRetired, cancel: canCancelOrder, delete: canDeleteOrder }}
            pending={isPending(`deposit:${selectedRecord.id}`)}
            onPrint={() => onPrintRecord(selectedRecord)}
            onPay={() => { setPaymentTarget(selectedRecord); setPaymentDraft(createOrderPaymentDraft(selectedRecord.remainingAmount)); }}
            onEdit={() => setDepositModal({ record: selectedRecord })}
            onEditDeposit={() => openDepositEditor(selectedRecord)}
            onRetire={() => runAction(`deposit:${selectedRecord.id}`, () => handleRetireOrder(selectedRecord))}
            onCancel={() => runAction(`deposit:${selectedRecord.id}`, () => handleCancelSelectedOrder(selectedRecord))}
            onDelete={() => runAction(`deposit:${selectedRecord.id}`, () => handleDeleteSelectedOrder(selectedRecord))}
          /> : <div className="pd-empty-detail"><p>Elegí una reserva del listado para ver sus productos, cobrar el saldo o confirmar el retiro.</p></div>) : selectedRecord ? (
            <div className="flex h-full min-h-0 flex-col">
              <div className="border-b border-slate-200 bg-white px-2.5 py-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="order-detail-identity">
                    <h2>{selectedRecord.customerName}</h2>
                    {selectedRecordTitle && <p className="order-detail-title" title={selectedRecordTitle}>{selectedRecordTitle}</p>}
                    <div className="order-detail-meta">
                      {selectedRecordStatus && <span className={`order-detail-status is-${selectedRecordStatusTone}`}>
                        <i aria-hidden="true" />
                        {selectedRecordStatus}
                      </span>}
                      <span>{getRecordTypeLabel(selectedRecord)}</span>
                      <span className="order-detail-id">{formatRecordCode(selectedRecord)}</span>
                      <span>{selectedRecord.customerKind} · {selectedRecord.customerPhone}</span>
                      {selectedRecord.eventLabel && <span>{selectedRecord.eventLabel}</span>}
                    </div>
                  </div>
                  <div className="order-detail-actions">
                    <button type="button" onClick={() => onPrintRecord(selectedRecord)} className={NEUTRAL_BUTTON_CLASS}><FileText size={12} />Generar PDF</button>
                    {selectedRecord.type === 'budget' && <>
                      {canEditBudget && <button type="button" onClick={() => { setEditingBudget(selectedRecord); setIsBudgetModalOpen(true); }} className={NEUTRAL_BUTTON_CLASS}><FileText size={12} />Editar</button>}
                      {canCreateOrder && <button type="button" onClick={() => { setConvertTarget(selectedRecord); setPickupDate(''); setConvertPaymentDraft(createOrderPaymentDraft(0)); }} disabled={Boolean(linkedOrderForBudget)} className={PRIMARY_BUTTON_CLASS}><ReceiptText size={12} />{linkedOrderForBudget ? 'Pedido ya creado' : 'Convertir a pedido'}</button>}
                      {canDeleteBudget && <AsyncActionButton type="button" onAction={() => runAction(`delete-budget:${selectedRecord.id}`, () => handleDeleteSelectedBudget(selectedRecord))} pending={isPending(`delete-budget:${selectedRecord.id}`)} loadingContent={<Trash2 size={12} className="animate-pulse" />} className={DANGER_BUTTON_CLASS}><Trash2 size={12} />Eliminar</AsyncActionButton>}
                    </>}
                    {selectedRecord.type === 'order' && <>
                      {!['Pagado', 'Retirado', 'Cancelado'].includes(selectedRecord.status) && canEditOrder && <button type="button" onClick={() => { if (isProductDeposit(selectedRecord)) setDepositModal({ record: selectedRecord }); else { setEditingBudget(selectedRecord); setIsBudgetModalOpen(true); } }} className={NEUTRAL_BUTTON_CLASS}><FileText size={12} />Editar</button>}
                      {!['Pagado', 'Retirado', 'Cancelado'].includes(selectedRecord.status) && canRegisterOrderPayment && <button type="button" onClick={() => { setPaymentTarget(selectedRecord); setPaymentDraft(createOrderPaymentDraft(selectedRecord.remainingAmount || 0)); }} className={PRIMARY_BUTTON_CLASS}><Wallet size={12} />Registrar pago</button>}
                      {!['Retirado', 'Cancelado'].includes(selectedRecord.status) && canCancelOrder && <AsyncActionButton type="button" onAction={() => runAction(`cancel-order:${selectedRecord.id}`, () => handleCancelSelectedOrder(selectedRecord))} pending={isPending(`cancel-order:${selectedRecord.id}`)} loadingContent={<X size={12} className="animate-pulse" />} className={DANGER_BUTTON_CLASS}><X size={12} />{isProductDeposit(selectedRecord) ? 'Cancelar seña' : 'Cancelar pedido'}</AsyncActionButton>}
                      {!['Retirado', 'Cancelado'].includes(selectedRecord.status) && canMarkRetired && <AsyncActionButton type="button" onAction={() => runAction(`retire-order:${selectedRecord.id}`, () => handleRetireOrder(selectedRecord))} pending={isPending(`retire-order:${selectedRecord.id}`)} disabled={Number(selectedRecord.remainingAmount || 0) > 0} title={Number(selectedRecord.remainingAmount || 0) > 0 ? 'Completá el pago antes de retirar' : undefined} loadingContent={<CheckCircle2 size={12} className="animate-pulse" />} className={SUCCESS_BUTTON_CLASS}><CheckCircle2 size={12} />Marcar retirado</AsyncActionButton>}
                      {canDeleteOrder && <AsyncActionButton type="button" onAction={() => runAction(`delete-order:${selectedRecord.id}`, () => handleDeleteSelectedOrder(selectedRecord))} pending={isPending(`delete-order:${selectedRecord.id}`)} loadingContent={<Trash2 size={12} className="animate-pulse" />} className={DANGER_BUTTON_CLASS}><Trash2 size={12} />{isProductDeposit(selectedRecord) ? 'Eliminar seña' : 'Eliminar pedido'}</AsyncActionButton>}
                    </>}
                  </div>
                </div>
              </div>
              <div key={selectedKey} className="order-detail-body grid min-h-0 flex-1 gap-1.5 p-2">
                <aside className="order-summary-panel scrollbar-visible lg:order-2">
                  <div className="order-summary-heading">
                    <p>Resumen operativo</p>
                    <span>{getRecordTypeLabel(selectedRecord)}</span>
                  </div>

                  <dl className="order-summary-facts">
                    <div>
                      <dt>ID</dt>
                      <dd className="is-mono">{formatRecordCode(selectedRecord)}</dd>
                    </div>
                    <div>
                      <dt>Creado</dt>
                      <dd>{formatOrderCreatedDate(selectedRecord)}</dd>
                    </div>
                    <div>
                      <dt>Retiro</dt>
                      <dd>{formatPickupDate(selectedRecord.pickupDate)}</dd>
                    </div>
                  </dl>

                  <div className="order-summary-money">
                    <div className="order-summary-metric is-success">
                      <div>
                        <span className="order-summary-metric-label">{'Se\u00f1a'}</span>
                        {selectedRecord.type === 'order' &&
                          !['Pagado', 'Retirado', 'Cancelado'].includes(selectedRecord.status) &&
                          canEditOrder ? (
                            <button type="button" onClick={() => openDepositEditor(selectedRecord)} className="order-summary-edit" aria-label={'Editar se\u00f1a inicial'}>
                              <Pencil size={9} />
                              Editar
                            </button>
                          ) : null}
                      </div>
                      <strong><FancyPrice amount={selectedRecord.depositAmount || 0} /></strong>
                    </div>
                    <div className="order-summary-metric is-info">
                      <span className="order-summary-metric-label">Abonado</span>
                      <strong><FancyPrice amount={selectedRecord.paidTotal || 0} /></strong>
                    </div>
                    <div className="order-summary-metric is-warning">
                      <span className="order-summary-metric-label">Restante</span>
                      <strong><FancyPrice amount={selectedRecord.remainingAmount || 0} /></strong>
                    </div>
                    <div className="order-summary-metric">
                      <span className="order-summary-metric-label">Total</span>
                      <strong><FancyPrice amount={selectedRecord.totalAmount || 0} /></strong>
                    </div>
                  </div>

                  {isProductDeposit(selectedRecord) && isOrderStockReserved(selectedRecord) && (
                    <div className="mx-2 mt-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-emerald-700">
                      <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em]"><Package size={12} />Stock apartado</p>
                      <p className="mt-1 text-[11px] font-semibold leading-relaxed">Estos productos ya están descontados del stock disponible y quedan guardados para el socio.</p>
                    </div>
                  )}
                  {selectedRecord.type === 'order' && isOrderStockPending(selectedRecord) && (
                    <div className="mx-2 mt-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-amber-800">
                      <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em]"><Package size={12} />Stock pendiente</p>
                      <p className="mt-1 text-[11px] font-semibold leading-relaxed">La seña está registrada. La mercadería se controlará antes de completar el pago o entregar el pedido.</p>
                    </div>
                  )}

                  <section className="order-summary-customer">
                    <p className="order-summary-label">Cliente</p>
                    <p className="order-summary-customer-name">{selectedRecord.customerName}</p>
                    <p className="order-summary-customer-meta">{selectedRecord.customerKind} · {selectedRecord.customerPhone}</p>

                    {selectedRecord.type === 'budget' && (
                      <div className="order-summary-subsection">
                        <span>Pago previsto</span>
                        <strong>{paymentMethods}</strong>
                      </div>
                    )}

                    {selectedRecord.type === 'order' && (
                      <div className="order-summary-subsection">
                        <span>{selectedOrderPaymentHistory.length || paymentMethods ? 'Pagos registrados' : 'Sin pagos registrados'}</span>
                        {paymentMethods && <strong>{paymentMethods}</strong>}
                        {selectedOrderPaymentHistory.length > 0 && (
                          <div className="order-summary-history">
                            {selectedOrderPaymentHistory.map((entry) => (
                              <div key={entry.id} className="order-summary-history-entry">
                                <div>
                                  <span>{entry.entryType === 'deposit' ? 'Seña inicial' : entry.entryType === 'legacy' ? 'Pago previo' : 'Pago'}</span>
                                  <time>{formatOrderCreatedDate(entry, 'Sin fecha')}</time>
                                </div>
                                <strong>{formatCurrency(entry.amount || 0)}</strong>
                                <p>{(entry.lines || []).map((line) => `${getPaymentMethodLabel(line.method)}${line.method === 'Credito' && Number(line.installments) > 1 ? ` · ${line.installments} cuotas` : ''}${line.method === 'Efectivo' && Number(line.cashChange || 0) > 0 ? ` · cambio ${formatCurrency(line.cashChange || 0)}` : ''}`).join(' · ')}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {selectedRecord.customerNote && <div className="order-summary-subsection"><span>Nota</span><p>{selectedRecord.customerNote}</p></div>}
                    {linkedOrderForBudget && <div className="order-summary-subsection"><span>Pedido vinculado</span><strong className="is-mono">{formatRecordCode(linkedOrderForBudget)}</strong></div>}
                  </section>
                </aside>
                <div className="order-items-ledger min-h-0 overflow-y-auto rounded-[18px] border border-slate-200 bg-white p-2 scrollbar-visible lg:order-1">
                  <div className="order-items-ledger-head">
                    <div className="min-w-0">
                      <p className="order-items-ledger-kicker">Artículos del {getRecordTypeLabel(selectedRecord).toLowerCase()}</p>
                      <p className="order-items-ledger-subtitle">{selectedRecord.items.length} {selectedRecord.items.length === 1 ? 'artículo' : 'artículos'} en este registro</p>
                    </div>
                    <div className="order-items-ledger-total">
                      <span>Total</span>
                      <strong><FancyPrice amount={selectedRecord.totalAmount || 0} /></strong>
                    </div>
                  </div>

                  <div className="order-items-ledger-table" role="table" aria-label="Artículos del presupuesto o pedido">
                    <div className="order-items-ledger-columns" role="row">
                      <span role="columnheader">Artículo</span>
                      <span role="columnheader">Cant.</span>
                      <span role="columnheader">Precio</span>
                      <span role="columnheader">Stock</span>
                      <span role="columnheader">Subtotal</span>
                    </div>
                    <div className="order-items-ledger-body">
                    {selectedRecord.items.map((item, itemIndex) => {
                      const subtotal = calculateBudgetLineSubtotal(item);
                      const linkedProduct = resolveRecordItemProduct(item);
                      const resolvedCategory = linkedProduct?.category || item.category || 'Sin categoría';
                      const isReservedDeposit = isProductDeposit(selectedRecord) && isOrderStockReserved(selectedRecord);
                      const stockLabel = isReservedDeposit ? `Apartado: ${formatBudgetItemQuantity(item)}` :
                        linkedProduct?.stock !== undefined
                          ? item.product_type === 'weight'
                            ? `Disp. ${formatBudgetItemQuantity({ ...item, qty: linkedProduct.stock })}`
                            : `Disp. ${linkedProduct.stock || 0} u.`
                          : item.productId
                            ? `Stock #${item.productId}`
                            : 'Item manual';

                      const stockTone = isReservedDeposit ? 'emerald' : getOrderItemStockTone(item, linkedProduct);
                      const originLabel = item.productId ? `Stock #${item.productId}` : 'Manual';

                      return (
                        <div key={`${item.id || 'item'}_${itemIndex}`} className={`order-item-row order-item-row-${stockTone}`} role="row">
                          <div className="order-item-product" role="cell">
                            <div className="min-w-0">
                              <p title={item.title}>{item.title}</p>
                              <div>
                                <span>{resolvedCategory}</span>
                                <span>{originLabel}</span>
                              </div>
                            </div>
                          </div>

                          <div className="order-item-metric" role="cell">
                            <span>Cant.</span>
                            <strong>{formatBudgetItemQuantity(item)}</strong>
                          </div>

                          <div className="order-item-metric" role="cell">
                            <span>{item.product_type === 'weight' ? 'Precio/Kg' : 'Precio/u'}</span>
                            <strong>{formatCurrency(item.newPrice)}</strong>
                          </div>

                          <div className="order-item-stock" role="cell">
                            <span className={`order-item-stock-pill order-item-stock-${stockTone}`}>{stockLabel}</span>
                          </div>

                          <div className="order-item-total" role="cell">
                            <span>Subtotal</span>
                            <strong>{formatCurrency(subtotal)}</strong>
                          </div>
                        </div>
                      );

                    })}
                  </div>
                </div>
              </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full items-center justify-center px-6 text-center">
              <div className="max-w-md">
                <ClipboardList size={42} className="mx-auto mb-4 text-slate-300" />
                <p className="text-base font-black text-slate-600">
                  {filteredRecords.length ? 'Seleccioná un presupuesto o pedido' : 'No hay registros para mostrar'}
                </p>
                <p className="mt-2 text-sm font-medium text-slate-500">
                  {!filteredRecords.length && (search || typeFilter !== 'all' || statusFilter !== 'all')
                    ? 'Probá con otra búsqueda o limpiá los filtros.'
                    : 'Acá vas a ver artículos, cantidades, precios, seña, saldo pendiente y fecha de retiro.'}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {depositModal && <ProductDepositModal inventory={inventory} members={members} initialRecord={depositModal.record} depositAmount={productDepositPaymentDraft.amountInput} renderPayment={(total, error) => <OrderPaymentEditor variant="deposit" error={error} draft={productDepositPaymentDraft} onChange={setProductDepositPaymentDraft} maxAmount={total} title="Monto de seña" />} onSave={handleSaveProductDeposit} onClose={closeProductDepositModal} />}

      <BudgetBuilderModal isOpen={isBudgetModalOpen} onClose={() => { setIsBudgetModalOpen(false); setEditingBudget(null); }} inventory={inventory} categories={categories} members={members} offers={offers} initialRecord={editingBudget} onSave={handleSaveBudget} isSaving={isSavingBudget} />

      {convertTarget && <MiniModal
        title="Convertir a pedido"
        maxWidth="max-w-4xl"
        alignActionsRight
        onClose={() => { setConvertTarget(null); setConvertPaymentDraft(createOrderPaymentDraft(0)); }}
        onConfirm={handleConvertBudget}
        confirmLabel="Crear pedido"
        pending={isConverting}
        loadingLabel="Convirtiendo..."
      >
      <div className="grid min-h-[420px] gap-2.5 lg:grid-cols-[1.05fr_0.85fr]">
        <div className="flex min-h-0 flex-col gap-2">
          <div className="shrink-0 rounded-[14px] border border-slate-200 bg-slate-50 p-2.5">
            <div className="order-record-labels">
              <span>Presupuesto</span>
              <span className="is-mono">{formatRecordCode(convertTarget)}</span>
            </div>
            <p className="mt-1.5 truncate text-[15px] font-black leading-tight text-slate-800" title={convertTarget.customerName}>{convertTarget.customerName}</p>
            <p className="mt-0.5 text-[11px] font-semibold text-slate-500">{convertTarget.customerKind} - {convertTarget.customerPhone}</p>
            {convertTarget.eventLabel && <p className="mt-1 text-[11px] font-semibold text-slate-500">{convertTarget.eventLabel}</p>}
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div className="rounded-[12px] border border-slate-200 bg-white px-2.5 py-1.5">
                <p className="text-[9px] font-black uppercase tracking-[0.1em] text-slate-400">Total</p>
                <p className="mt-0.5 text-[16px] font-black text-slate-800"><FancyPrice amount={convertTarget.totalAmount || 0} /></p>
              </div>
              <label className="block rounded-[12px] border border-slate-200 bg-white px-2.5 py-1.5">
                <span className="flex items-center gap-1 text-[9px] font-black uppercase tracking-[0.1em] text-slate-400"><CalendarRange size={11} />Retiro</span>
                <input type="date" data-dialog-initial-focus value={pickupDate} onChange={(e) => setPickupDate(e.target.value)} className="mt-0.5 w-full bg-transparent text-[13px] font-black text-slate-800 outline-none" />
              </label>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col rounded-[14px] border border-slate-200 bg-white p-2">
            <div className="flex shrink-0 items-center justify-between gap-2 px-1">
              <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Artículos</p>
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[9px] font-black text-slate-500">{convertTarget.items?.length || 0}</span>
            </div>
            <div className="scrollbar-visible mt-1.5 min-h-[170px] flex-1 space-y-1 overflow-y-auto pr-1 lg:[contain:size]" role="region" aria-label="Artículos del presupuesto" tabIndex={0}>
              {(convertTarget.items || []).map((item) => {
                const subtotal = calculateBudgetLineSubtotal(item);
                return (
                  <div key={item.id} className="flex items-center gap-2 rounded-[11px] border border-slate-200 bg-slate-50 px-2 py-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-black leading-tight text-slate-800" title={item.title}>{item.title}</p>
                      <p className="mt-0.5 text-[10px] font-semibold text-slate-500">{formatBudgetItemQuantity(item)} - {formatCurrency(item.newPrice)}</p>
                    </div>
                    <p className="shrink-0 text-right text-[12px] font-black text-slate-800">{formatCurrency(subtotal)}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <div className="flex min-h-0 flex-col gap-2">
          <div className="rounded-[14px] border border-sky-200 bg-sky-50 px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="flex items-center gap-1 text-[10px] font-black uppercase tracking-[0.16em] text-sky-600"><CreditCard size={12} />Seña inicial</p>
                <p className="mt-0.5 text-[11px] font-semibold text-sky-700">Puede quedar en cero si se convierte sin anticipo.</p>
              </div>
              <div className="rounded-[11px] border border-white/80 bg-white px-2.5 py-1.5 text-right">
                <p className="text-[9px] font-black uppercase tracking-[0.1em] text-slate-400">Restante estimado</p>
                <p className="text-[14px] font-black text-slate-800">{formatCurrency(Math.max(Number(convertTarget.totalAmount || 0) - Number(depositAmount || 0), 0))}</p>
              </div>
            </div>
          </div>
          <OrderPaymentEditor compact draft={convertPaymentDraft} onChange={setConvertPaymentDraft} maxAmount={convertTarget.totalAmount || 0} title="Monto de seña" hint="Podés cobrarla con uno o dos métodos." />
        </div>
        {import.meta.env.VITE_SHOW_LEGACY_ORDER_DEPOSIT === 'true' && <div className="hidden">
        <label className="block rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2"><span className="mb-1 flex items-center gap-1 text-[10px] font-black uppercase tracking-[0.16em] text-slate-400"><CreditCard size={11} />Seña inicial</span><input type="number" min="0" step="0.01" value={depositAmount} onChange={(e) => setDepositAmount(e.target.value)} className="w-full bg-transparent text-sm font-semibold text-slate-700 outline-none" /></label>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-semibold text-slate-600">Total del presupuesto: <span className="font-black text-slate-800">{formatCurrency(convertTarget.totalAmount)}</span></div>
        <OrderPaymentEditor compact draft={convertPaymentDraft} onChange={setConvertPaymentDraft} maxAmount={convertTarget.totalAmount || 0} title="Seña inicial" hint="Cada seña puede cobrarse con uno o dos métodos." />
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={() => { setConvertTarget(null); setConvertPaymentDraft(createOrderPaymentDraft(0)); }} className="flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-600 transition hover:bg-slate-100">Cancelar</button>
          <AsyncActionButton type="button" onAction={handleConvertBudget} pending={isConverting} disabled={isConverting} loadingLabel="Convirtiendo..." className="flex-1 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm font-black text-sky-700 transition hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-60">Crear pedido</AsyncActionButton>
        </div>
      </div>}</div></MiniModal>}

      {depositEditTarget && (
        <MiniModal
          title="Editar seña inicial"
          maxWidth="max-w-lg"
          correction
          onClose={closeDepositEditor}
          onConfirm={handleSaveDepositEdit}
          confirmLabel="Guardar corrección"
          pending={isSavingDepositEdit}
        >
          <div className="space-y-2">
            <div className="rounded-[16px] border border-amber-200 bg-amber-50 px-3 py-2.5">
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-amber-700">{'Correcci\u00f3n contable'}</p>
              <p className="mt-1 text-[11px] font-semibold leading-relaxed text-amber-800">
                {'Us\u00e1 esta opci\u00f3n para corregir la se\u00f1a original. Para cobrar dinero nuevo, us\u00e1 Registrar pago.'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-[14px] border border-slate-200 bg-slate-50 px-2.5 py-2">
                <p className="text-[9px] font-black uppercase tracking-[0.1em] text-slate-400">{'Se\u00f1a actual'}</p>
                <p className="mt-1 font-mono text-[13px] font-black tabular-nums text-slate-800">{formatCurrency(depositEditTarget.depositAmount || 0)}</p>
              </div>
              <div className="rounded-[14px] border border-sky-200 bg-sky-50 px-2.5 py-2">
                <p className="text-[9px] font-black uppercase tracking-[0.1em] text-sky-500">Otros pagos</p>
                <p className="mt-1 font-mono text-[13px] font-black tabular-nums text-sky-700">{formatCurrency(depositEditAdditionalPaid)}</p>
              </div>
              <div className="rounded-[14px] border border-emerald-200 bg-emerald-50 px-2.5 py-2">
                <p className="text-[9px] font-black uppercase tracking-[0.1em] text-emerald-500">Nuevo abonado</p>
                <p className="mt-1 font-mono text-[13px] font-black tabular-nums text-emerald-700">{formatCurrency(depositEditNextPaidTotal)}</p>
              </div>
              <div className="rounded-[14px] border border-amber-200 bg-amber-50 px-2.5 py-2">
                <p className="text-[9px] font-black uppercase tracking-[0.1em] text-amber-500">Nuevo restante</p>
                <p className="mt-1 font-mono text-[13px] font-black tabular-nums text-amber-700">{formatCurrency(depositEditNextRemaining)}</p>
              </div>
            </div>

            <OrderPaymentEditor
              compact
              draft={depositEditDraft}
              onChange={setDepositEditDraft}
              maxAmount={depositEditMaxAmount}
              title={'Nueva se\u00f1a'}
              hint={'Pod\u00e9s corregir tambi\u00e9n el m\u00e9todo o dividir la se\u00f1a en dos medios de pago.'}
            />
          </div>
        </MiniModal>
      )}

      {paymentTarget && isProductDeposit(paymentTarget) && <ProductDepositPaymentModal record={paymentTarget} amount={paymentDraft.amountInput} onSave={handleSavePayment} onClose={closeOrderPayment} validatePayment={() => buildOrderPaymentPayload(paymentDraft, paymentTarget.remainingAmount).error} renderPayment={(error) => <OrderPaymentEditor variant="deposit" error={error} draft={paymentDraft} onChange={setPaymentDraft} maxAmount={paymentTarget.remainingAmount} title="Monto a cobrar" />} />}

      {paymentTarget && !isProductDeposit(paymentTarget) && (
        <MiniModal
          title="Registrar pago"
          onClose={() => { setPaymentTarget(null); setPaymentDraft(createOrderPaymentDraft(0)); }}
          onConfirm={handleSavePayment}
          confirmLabel="Aplicar pago"
          pending={isSavingPayment}
        >
          <div className="space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-semibold text-slate-600">Restante actual: <span className="font-black text-slate-800">{formatCurrency(paymentTarget.remainingAmount)}</span></div>
            <OrderPaymentEditor draft={paymentDraft} onChange={setPaymentDraft} maxAmount={paymentTarget.remainingAmount || 0} title="Monto a registrar" hint="Podés repartir este abono entre dos métodos si hace falta." />
          </div>
        </MiniModal>
      )}
    </>
  );
}
