import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronDown, FileText, PackageCheck, Pencil, Wallet } from 'lucide-react';
import { calculateBudgetLineSubtotal, formatBudgetItemQuantity } from '../utils/budgetHelpers';
import { formatCurrency } from '../utils/helpers';
import { formatOrderCreatedDate, formatOrderPickupDate } from '../utils/orderDates';
import { getPaymentMethodLabel } from '../utils/paymentBreakdown';
import { getProductDepositStage } from '../utils/productDeposits';
import { formatRecordCode } from '../utils/recordCode';

const pickupLabel = (date) => formatOrderPickupDate(date, 'Sin fecha acordada');

export function ProductDepositCard({ record, isActive, onSelect }) {
  const stage = getProductDepositStage(record);
  return (
    <button type="button" className={`pd-record order-record-card ${isActive ? 'is-active' : ''}`} aria-pressed={isActive} onClick={onSelect}>
      <div className="pd-record-heading"><strong>{record.customerName}</strong><span className={`pd-status is-${stage.tone}`}>{stage.label}</span></div>
      <p className="pd-record-products">{(record.items || []).map((item) => item.title).join(' · ') || 'Sin productos'}</p>
      <div className="pd-record-footer"><span>{record.pickupDate ? `Retiro: ${pickupLabel(record.pickupDate)}` : formatRecordCode(record.id)}</span><strong>{stage.id === 'pending' ? `Faltan ${formatCurrency(record.remainingAmount)}` : formatCurrency(record.totalAmount)}</strong></div>
    </button>
  );
}

export default function ProductDepositDetail({ record, permissions, pending, onPay, onRetire, onEdit, onEditDeposit, onCancel, onDelete, onPrint }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [actionError, setActionError] = useState('');
  const menuRef = useRef(null);
  const stage = getProductDepositStage(record);
  const closed = ['cancelled', 'collected'].includes(stage.id);
  const canEdit = !closed && stage.id !== 'ready' && permissions.edit;
  const hasMoreActions = canEdit || (!closed && permissions.cancel) || permissions.delete;
  useEffect(() => {
    if (!menuOpen) return undefined;
    const outside = (event) => { if (!menuRef.current?.contains(event.target)) setMenuOpen(false); };
    const escape = (event) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      menuRef.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [menuOpen]);
  const performAction = async (action) => {
    setActionError('');
    try { await action(); }
    catch { setActionError('La acción no se completó. Revisá el aviso y volvé a intentarlo.'); }
  };
  const menuAction = (action) => { setMenuOpen(false); void performAction(action); };
  const history = record.paymentHistory || [];

  return (
    <article className="pd-detail" aria-label={`Seña de ${record.customerName}`} aria-busy={pending}>
      <header className="pd-detail-heading">
        <div><p className="pd-eyebrow">Reserva {formatRecordCode(record.id)}</p><h2>{record.customerName}</h2><p className="pd-contact">Socio{record.customerPhone && record.customerPhone !== 'Sin teléfono' ? ` · ${record.customerPhone}` : ''}</p></div>
        <div className="pd-secondary-actions">
          <button type="button" onClick={() => performAction(onPrint)} disabled={pending}><FileText size={15} aria-hidden="true" />Comprobante PDF</button>
          {hasMoreActions && <div className="pd-more" ref={menuRef}>
            <button type="button" aria-expanded={menuOpen} aria-controls="pd-more-actions" onClick={() => setMenuOpen((value) => !value)} disabled={pending}>Más acciones<ChevronDown size={14} aria-hidden="true" /></button>
            {menuOpen && <div id="pd-more-actions" className="pd-more-panel">
              {canEdit && <button type="button" onClick={() => menuAction(onEdit)}><Pencil size={14} aria-hidden="true" />Editar reserva</button>}
              {canEdit && permissions.payment && <button type="button" onClick={() => menuAction(onEditDeposit)}>Corregir seña inicial</button>}
              {!closed && permissions.cancel && <button type="button" className="is-danger" onClick={() => menuAction(onCancel)}>Cancelar reserva</button>}
              {permissions.delete && <button type="button" className="is-danger" onClick={() => menuAction(onDelete)}>Eliminar registro</button>}
            </div>}
          </div>}
        </div>
      </header>

      <div className="pd-detail-scroll">
        {actionError && <p className="pd-field-error" role="alert">{actionError}</p>}
        <section className={`pd-next-step is-${stage.tone}`} aria-label="Estado y próxima acción">
          <div className="pd-next-heading"><span className={`pd-status is-${stage.tone}`}>{stage.label}</span>{!closed && <span className="pd-reserved"><PackageCheck size={15} aria-hidden="true" />Stock apartado</span>}</div>
          <dl className="pd-money">
            <div className="pd-balance"><dt>{stage.id === 'pending' ? 'Saldo a pagar' : stage.id === 'cancelled' ? 'Importe conservado' : 'Total pagado'}</dt><dd>{formatCurrency(stage.id === 'pending' ? record.remainingAmount : record.paidTotal)}</dd></div>
            <div><dt>{stage.id === 'ready' || stage.id === 'collected' ? 'Seña inicial' : 'Total de productos'}</dt><dd>{formatCurrency(stage.id === 'ready' || stage.id === 'collected' ? record.depositAmount : record.totalAmount)}</dd></div>
            {stage.id !== 'cancelled' && <div><dt>{stage.id === 'pending' ? 'Ya abonado' : 'Otros abonos'}</dt><dd>{formatCurrency(stage.id === 'pending' ? record.paidTotal : Math.max(Number(record.paidTotal) - Number(record.depositAmount), 0))}</dd></div>}
          </dl>
          <div className="pd-next-action">
            <p>{stage.id === 'pending' ? 'Completá el pago antes de entregar los productos.' : stage.id === 'ready' ? 'El pago está completo. Confirmá el retiro al entregar los productos.' : stage.id === 'cancelled' ? 'La reserva está cancelada y sus productos volvieron al stock disponible.' : 'Los productos ya fueron entregados al socio.'}</p>
            {stage.id === 'pending' && permissions.payment && <button type="button" className="pd-primary" disabled={pending} onClick={onPay}><Wallet size={16} aria-hidden="true" />Cobrar saldo</button>}
            {stage.id === 'ready' && permissions.retire && <button type="button" className="pd-primary" disabled={pending} onClick={() => performAction(onRetire)}><Check size={16} aria-hidden="true" />{pending ? 'Confirmando…' : 'Marcar retirado'}</button>}
          </div>
        </section>

        <section className="pd-products" aria-labelledby="pd-products-heading">
          <div className="pd-section-heading"><h3 id="pd-products-heading">Productos {closed ? 'del registro' : 'apartados'}</h3><span>{record.items.length} {record.items.length === 1 ? 'producto' : 'productos'}</span></div>
          <table><thead><tr><th scope="col">Producto</th><th scope="col">Cantidad</th><th scope="col">Importe</th></tr></thead><tbody>{record.items.map((item, index) => <tr key={`${item.id}-${index}`}><td><strong>{item.title}</strong><span>{formatCurrency(item.newPrice)} {item.product_type === 'weight' ? '/ kg' : '/ unidad'}</span></td><td>{formatBudgetItemQuantity(item)}</td><td>{formatCurrency(calculateBudgetLineSubtotal(item))}</td></tr>)}</tbody></table>
        </section>

        <section className="pd-pickup" aria-label="Datos del retiro"><CalendarDays size={18} aria-hidden="true" /><div><span>Retiro previsto</span><strong>{pickupLabel(record.pickupDate)}</strong></div>{record.customerNote && <p>{record.customerNote}</p>}</section>

        <details className="pd-payments"><summary>Pagos registrados <span>{history.length}</span></summary><div>{history.map((entry) => <div className="pd-history-entry" key={entry.id}><div><strong>{entry.entryType === 'deposit' ? 'Seña inicial' : 'Abono'}</strong><span>{formatOrderCreatedDate(entry, 'Sin fecha')} · {(entry.lines || []).map((line) => getPaymentMethodLabel(line.method)).join(' + ')}</span></div><strong>{formatCurrency(entry.amount)}</strong></div>)}{!history.length && <p>No hay pagos para mostrar.</p>}</div></details>
        <p className="pd-created">Registrado el {formatOrderCreatedDate(record)}</p>
      </div>
    </article>
  );
}
