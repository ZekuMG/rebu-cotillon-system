import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  X,
  DollarSign,
  Tag,
  CreditCard,
  FileText,
  Save,
  TrendingDown,
  Eye,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
} from 'lucide-react';
import AsyncActionButton from '../AsyncActionButton';
import useDialogFocus from '../../hooks/useDialogFocus';
import usePendingAction from '../../hooks/usePendingAction';
import { PAYMENT_METHODS } from '../../data';
import {
  formatLocalDateInputValue,
  normalizeExpenseDateValue,
  parseExpenseDateValue,
} from '../../utils/expenseDates';
import { EXPENSE_CATEGORY_OPTIONS } from '../../utils/expenseTypes';
import { formatCurrency } from '../../utils/helpers';
import {
  getExpenseCashAmount,
  getExpensePaymentBreakdown,
  getExpensePaymentError,
  getExpensePaymentMethod,
} from '../../utils/expensePayments';

// Métricas lee el resultado del negocio por esta categoría (ver expenseTypes.js).
const EXPENSE_CATEGORIES = EXPENSE_CATEGORY_OPTIONS;

const getExpenseNote = (expense = {}) =>
  expense.note || expense.description || '';

const WEEKDAY_LABELS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

const ExpenseDatePicker = ({ id, describedBy, value, onChange, disabled = false }) => {
  const triggerRef = useRef(null);
  const calendarRef = useRef(null);
  const containerRef = useRef(null);
  const selectedDate = parseExpenseDateValue(value) || new Date();
  const [isOpen, setIsOpen] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState(
    () => new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1),
  );

  useEffect(() => {
    const nextDate = parseExpenseDateValue(value);
    if (nextDate) setVisibleMonth(new Date(nextDate.getFullYear(), nextDate.getMonth(), 1));
  }, [value]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const handlePointerDown = (event) => {
      if (!containerRef.current?.contains(event.target)) setIsOpen(false);
    };

    calendarRef.current?.querySelector('[aria-pressed="true"]')?.focus();
    calendarRef.current?.scrollIntoView({ block: 'nearest' });
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen]);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const selectedDay = new Date(selectedDate);
  selectedDay.setHours(0, 0, 0, 0);
  const monthLabel = new Intl.DateTimeFormat('es-AR', {
    month: 'long',
    year: 'numeric',
  }).format(visibleMonth);
  const selectedLabel = new Intl.DateTimeFormat('es-AR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(selectedDate);
  const firstWeekday = (visibleMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(
    visibleMonth.getFullYear(),
    visibleMonth.getMonth() + 1,
    0,
  ).getDate();
  const calendarCells = [
    ...Array(firstWeekday).fill(null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ];
  const nextMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1);
  const canAdvanceMonth = nextMonth <= new Date(today.getFullYear(), today.getMonth(), 1);

  const selectDate = (date) => {
    onChange(formatLocalDateInputValue(date));
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div ref={containerRef} className="relative" onKeyDown={(event) => {
      if (event.key === 'Escape' && isOpen) {
        event.preventDefault();
        event.stopPropagation();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
      if (!isOpen || !event.target.dataset.calendarDate) return;
      const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
      if (!offset) return;
      event.preventDefault();
      const next = parseExpenseDateValue(event.target.dataset.calendarDate);
      next.setDate(next.getDate() + offset);
      if (next > today) return;
      setVisibleMonth(new Date(next.getFullYear(), next.getMonth(), 1));
      requestAnimationFrame(() => calendarRef.current?.querySelector(`[data-calendar-date="${formatLocalDateInputValue(next)}"]`)?.focus());
    }}>
      <button
        type="button"
        id={id}
        ref={triggerRef}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-controls={isOpen ? `${id}-calendar` : undefined}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((current) => !current)}
        className="expense-input expense-date-trigger"
      >
        <CalendarDays aria-hidden="true" size={18} className="shrink-0 text-slate-400" />
        <span className="flex-1 capitalize tabular-nums">{selectedLabel}</span>
        <ChevronRight aria-hidden="true" size={16} className={`text-slate-400 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
      </button>

      {isOpen && !disabled && (
        <div
          ref={calendarRef}
          id={`${id}-calendar`}
          role="dialog"
          aria-label="Elegir fecha del gasto"
          className="expense-date-calendar absolute left-0 right-0 z-20 mt-2 rounded-lg border border-slate-200 bg-white p-3 shadow-xl"
        >
          <div className="mb-3 flex items-center justify-between">
            <button
              type="button"
              aria-label="Mes anterior"
              onClick={() => setVisibleMonth(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() - 1, 1))}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <ChevronLeft aria-hidden="true" size={17} />
            </button>
            <p className="text-sm font-bold capitalize text-slate-800">{monthLabel}</p>
            <button
              type="button"
              aria-label="Mes siguiente"
              disabled={!canAdvanceMonth}
              onClick={() => setVisibleMonth(nextMonth)}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ChevronRight aria-hidden="true" size={17} />
            </button>
          </div>

          <div className="grid grid-cols-7 text-center">
            {WEEKDAY_LABELS.map((label, index) => (
              <span key={`${label}-${index}`} className="pb-1 text-[10px] font-bold text-slate-400">
                {label}
              </span>
            ))}
            {calendarCells.map((day, index) => {
              if (!day) return <span key={`empty-${index}`} />;
              const date = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), day);
              const isFuture = date > today;
              const isSelected = date.getTime() === selectedDay.getTime();
              const isToday = date.getTime() === today.getTime();

              return (
                <button
                  key={day}
                  type="button"
                  disabled={isFuture}
                  data-calendar-date={formatLocalDateInputValue(date)}
                  aria-label={date.toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' })}
                  aria-pressed={isSelected}
                  aria-current={isToday ? 'date' : undefined}
                  onClick={() => selectDate(date)}
                  className={`mx-auto my-0.5 flex h-8 w-8 items-center justify-center rounded-lg text-xs font-bold tabular-nums transition-colors ${
                    isSelected
                      ? 'bg-red-600 text-white'
                      : isToday
                        ? 'bg-red-50 text-red-700'
                        : 'text-slate-600 hover:bg-slate-100'
                  } disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent`}
                >
                  {day}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => selectDate(today)}
            className="mt-2 w-full rounded-lg border border-slate-200 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            Usar hoy
          </button>
        </div>
      )}
    </div>
  );
};

export const ExpenseModal = ({
  isOpen,
  onClose,
  onSave,
  initialExpense = null,
  mode = 'create',
  readOnly = false,
}) => {
  const { isPending, runAction } = usePendingAction();
  const dialogRef = useRef(null);
  const busyRef = useRef(false);
  const fieldId = useId();
  const isEditMode = mode === 'edit' && initialExpense;
  const actionKey = isEditMode ? 'expense-modal-edit' : 'expense-modal-save';
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [paymentLines, setPaymentLines] = useState([{ method: 'Efectivo', amount: '' }]);
  const [note, setNote] = useState('');
  const [expenseDate, setExpenseDate] = useState(() => formatLocalDateInputValue());

  useEffect(() => {
    if (!isOpen) return;

    if (isEditMode) {
      setAmount(String(Number(initialExpense.amount || 0) || ''));
      setCategory(initialExpense.category || EXPENSE_CATEGORIES[0]);
      setPaymentLines(getExpensePaymentBreakdown(initialExpense));
      setNote(getExpenseNote(initialExpense));
      setExpenseDate(normalizeExpenseDateValue(
        initialExpense.expenseDate ||
          initialExpense.expense_date ||
          initialExpense.metricDate ||
          initialExpense.createdAt ||
          initialExpense.created_at,
      ));
      return;
    }

    setAmount('');
    setCategory(EXPENSE_CATEGORIES[0]);
    setPaymentLines([{ method: 'Efectivo', amount: '' }]);
    setNote('');
    setExpenseDate(formatLocalDateInputValue());
  }, [initialExpense, isEditMode, isOpen]);

  const modalCopy = useMemo(() => {
    if (readOnly) {
      return {
        title: 'Detalle de Gasto',
        eyebrow: 'Solo lectura',
        button: '',
        Icon: Eye,
      };
    }

    if (isEditMode) {
      return {
        title: 'Editar Gasto',
        eyebrow: 'Ajuste de salida',
        button: 'Guardar cambios',
        Icon: TrendingDown,
      };
    }

    return {
      title: 'Registrar Gasto',
      eyebrow: 'Salida de dinero',
      button: 'Confirmar Gasto',
      Icon: TrendingDown,
    };
  }, [isEditMode, readOnly]);

  const isSplitPayment = paymentLines.length > 1;
  const effectivePaymentLines = isSplitPayment
    ? paymentLines
    : [{ ...paymentLines[0], amount }];
  const paymentError = getExpensePaymentError(effectivePaymentLines, amount);
  const allocatedAmount = effectivePaymentLines.reduce((sum, line) => sum + Math.round(Number(line.amount || 0) * 100), 0) / 100;
  const remainingAmount = Math.round((Number(amount || 0) - allocatedAmount) * 100) / 100;
  const cashAmount = getExpenseCashAmount({ paymentBreakdown: effectivePaymentLines });
  const isSaving = isPending(actionKey);
  const controlsDisabled = readOnly || isSaving;

  const addPaymentLine = () => {
    const nextMethod = PAYMENT_METHODS.find((method) => !paymentLines.some((line) => line.method === method.id));
    if (!nextMethod) return;
    setPaymentLines([
      ...effectivePaymentLines,
      { method: nextMethod.id, amount: remainingAmount > 0 ? String(remainingAmount) : '' },
    ]);
  };

  const updatePaymentLine = (index, field, value) => {
    setPaymentLines((current) => current.map((line, lineIndex) => (
      lineIndex === index ? { ...line, [field]: value } : line
    )));
  };

  busyRef.current = isSaving;
  useDialogFocus(dialogRef, onClose, busyRef, isOpen);

  if (!isOpen) return null;

  const handleSubmit = async () => {
    if (readOnly || paymentError) return;

    const value = parseFloat(amount);
    if (!value || value <= 0 || !parseExpenseDateValue(expenseDate)) return;

    const savedExpense = await onSave({
      id: initialExpense?.id || null,
      amount: value,
      category,
      paymentMethod: getExpensePaymentMethod({ paymentBreakdown: effectivePaymentLines }),
      paymentBreakdown: getExpensePaymentBreakdown({ paymentBreakdown: effectivePaymentLines }),
      note,
      description: note,
      expenseDate,
    });

    if (!savedExpense) return;
    onClose();
  };

  const FormIcon = modalCopy.Icon;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-sm p-2 sm:p-4">
      <div ref={dialogRef} role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby={`${fieldId}-title`} className="record-dialog expense-form-dialog">
        <div className="expense-form-header">
          <div className="flex items-center gap-2">
            <FormIcon size={18} aria-hidden="true" />
            <div>
              <h3 id={`${fieldId}-title`}>{modalCopy.title}</h3>
              <p>{modalCopy.eyebrow}</p>
            </div>
          </div>
          <button type="button" aria-label="Cerrar gasto" disabled={isSaving} onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(event) => {
          event.preventDefault();
          void runAction(actionKey, handleSubmit);
        }} className="expense-form">
          <div className="expense-form-body custom-scrollbar">
            {readOnly && <p className="expense-help" role="note">No tenés permiso para editar gastos.</p>}
            <div className="expense-form-row">
              <div className="expense-form-field">
                <label htmlFor={`${fieldId}-amount`}>Monto del Gasto *</label>
                <div className="relative">
                  <DollarSign className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={15} aria-hidden="true" />
                  <input id={`${fieldId}-amount`} name="amount" type="number" inputMode="decimal" step="0.01" min="0.01"
                    data-dialog-initial-focus required disabled={controlsDisabled} autoComplete="off"
                    className="expense-input expense-input--icon expense-input--amount" placeholder="0.00"
                    value={amount} onChange={(event) => setAmount(event.target.value)} />
                </div>
              </div>
              <div className="expense-form-field">
                <label htmlFor={`${fieldId}-category`}>Categoría *</label>
                <div className="relative">
                  <Tag className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={15} aria-hidden="true" />
                  <select id={`${fieldId}-category`} name="category" disabled={controlsDisabled} className="expense-input expense-input--icon"
                    value={category} title={category} onChange={(event) => setCategory(event.target.value)}>
                    {isEditMode && initialExpense.category && !EXPENSE_CATEGORIES.includes(initialExpense.category) && (
                      <option value={initialExpense.category}>{initialExpense.category}</option>
                    )}
                    {EXPENSE_CATEGORIES.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
                  </select>
                </div>
              </div>
            </div>
            <div className="expense-form-field">
              <label htmlFor={`${fieldId}-date`}>Fecha del Gasto *</label>
              <ExpenseDatePicker id={`${fieldId}-date`} describedBy={`${fieldId}-date-help`} value={expenseDate} onChange={setExpenseDate} disabled={controlsDisabled} />
              <p id={`${fieldId}-date-help`} className="expense-help">Día al que se imputa en el historial y las métricas.</p>
            </div>

            <fieldset className="min-w-0 space-y-2" disabled={controlsDisabled}>
              <legend>Origen del Dinero *</legend>
              {paymentLines.map((line, index) => <div key={index} className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <CreditCard className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={15} aria-hidden="true" />
                  <select name={`payment-method-${index}`} aria-label={`Método de pago ${index + 1}`} className="expense-input expense-input--icon"
                    value={line.method} onChange={(event) => updatePaymentLine(index, 'method', event.target.value)}>
                    {PAYMENT_METHODS.map((method) => <option key={method.id} value={method.id} disabled={paymentLines.some((other, otherIndex) => otherIndex !== index && other.method === method.id)}>{method.label}</option>)}
                  </select>
                </div>
                {isSplitPayment && <>
                  <input type="number" name={`payment-amount-${index}`} inputMode="decimal" autoComplete="off" step="0.01" min="0.01" required
                    aria-label={`Importe del método ${index + 1}`} aria-describedby={`${fieldId}-payment-summary`} aria-invalid={Boolean(paymentError)}
                    className="expense-input expense-payment-amount" placeholder="0.00" value={line.amount}
                    onChange={(event) => updatePaymentLine(index, 'amount', event.target.value)} />
                  {!readOnly && <button type="button" aria-label={`Quitar método de pago ${index + 1}`}
                    onClick={() => setPaymentLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}
                    className="shrink-0 rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40">
                    <X size={16} aria-hidden="true" />
                  </button>}
                </>}
              </div>)}
              {!readOnly && paymentLines.length < PAYMENT_METHODS.length && <button type="button" onClick={addPaymentLine}
                className="flex items-center gap-1 rounded px-1 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-40">
                <Plus size={13} aria-hidden="true" /> Agregar método
              </button>}
              {isSplitPayment && <p id={`${fieldId}-payment-summary`} role="status" className={`expense-payment-summary ${paymentError ? 'is-error' : 'is-valid'}`}>
                {remainingAmount > 0 ? `Falta repartir ${formatCurrency(remainingAmount)}`
                  : remainingAmount < 0 ? `El reparto supera el total por ${formatCurrency(-remainingAmount)}`
                    : paymentError || `Total repartido: ${formatCurrency(allocatedAmount)}`}
              </p>}
              <p className="expense-help">{cashAmount > 0 ? `Se descuentan ${formatCurrency(cashAmount)} de la caja física.` : 'No afecta la caja física, solo la ganancia neta.'}</p>
            </fieldset>

            <div className="expense-form-field">
              <label htmlFor={`${fieldId}-note`}>Detalle / Nota</label>
              <div className="relative">
                <FileText className="pointer-events-none absolute left-2.5 top-2 text-slate-400" size={15} aria-hidden="true" />
                <textarea id={`${fieldId}-note`} name="note" autoComplete="off" rows={2} disabled={controlsDisabled}
                  className="expense-input expense-input--icon" placeholder="Ej.: pago de factura de luz…" value={note}
                  onChange={(event) => setNote(event.target.value)} />
              </div>
            </div>
          </div>
          <div className="expense-form-footer">
            <button type="button" disabled={isSaving} onClick={onClose}>{readOnly ? 'Cerrar' : 'Cancelar'}</button>
            {!readOnly && <AsyncActionButton type="submit" pending={isSaving} disabled={isSaving || Boolean(paymentError)}>
              <Save size={15} aria-hidden="true" /> {modalCopy.button}
            </AsyncActionButton>}
          </div>
        </form>
      </div>
    </div>
  );
};
