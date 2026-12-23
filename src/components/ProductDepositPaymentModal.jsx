import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import useDialogFocus from '../hooks/useDialogFocus';
import { formatCurrency } from '../utils/helpers';

export default function ProductDepositPaymentModal({ record, amount, renderPayment, validatePayment, onSave, onClose }) {
  const dialogRef = useRef(null);
  const busyRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [validationError, setValidationError] = useState('');
  useDialogFocus(dialogRef, onClose, busyRef);
  const submit = async (event) => {
    event.preventDefault();
    if (busyRef.current) return;
    const invalid = validatePayment?.();
    setValidationError(invalid || '');
    if (invalid) {
      requestAnimationFrame(() => dialogRef.current?.querySelector('[aria-invalid="true"], input')?.focus());
      return;
    }
    busyRef.current = true;
    setSaving(true);
    setError('');
    try {
      const saved = await onSave();
      if (!saved) setError('El pago no se guardó. Revisá el aviso y volvé a intentarlo.');
    } catch (saveError) { setError(saveError.message || 'No se pudo guardar el pago. Podés volver a intentarlo.'); }
    finally { busyRef.current = false; setSaving(false); }
  };
  return createPortal(<div className="orders-view product-deposit-overlay"><form ref={dialogRef} tabIndex={-1} className="product-deposit-dialog pd-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="pd-payment-title" noValidate onSubmit={submit} aria-busy={saving}>
    <header className="product-deposit-header"><div><h2 id="pd-payment-title">Cobrar saldo</h2><p>{record.customerName} · Pendiente: {formatCurrency(record.remainingAmount)}</p></div><button type="button" disabled={saving} onClick={onClose} aria-label="Cerrar cobro de saldo"><X size={18} aria-hidden="true" /></button></header>
    <div className="product-deposit-scroll"><fieldset disabled={saving} className="pd-payment-fields" onChange={() => { setError(''); setValidationError(''); }}>{renderPayment(validationError)}</fieldset></div>
    <footer className="product-deposit-footer">{error && <p role="alert">{error}</p>}<p className="pd-payment-after">{Number(amount) >= Number(record.remainingAmount) ? 'Al confirmar, los productos quedarán listos para retirar.' : `Después de este abono faltarán ${formatCurrency(Math.max(Number(record.remainingAmount) - Number(amount || 0), 0))}.`}</p><div className="product-deposit-footer-actions"><button type="button" disabled={saving} onClick={onClose}>Volver</button><button type="submit" className="is-primary" disabled={saving}>{saving ? 'Guardando…' : `Confirmar pago de ${formatCurrency(amount)}`}</button></div></footer>
  </form></div>, document.body);
}
