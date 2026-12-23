import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Package, Plus, Search, Trash2, X } from 'lucide-react';
import { calculateBudgetLineSubtotal, calculateBudgetTotal, formatBudgetItemQuantity, hydrateBudgetSnapshot } from '../utils/budgetHelpers';
import { normalizeFinalSalePrice } from '../utils/finalSalePrice';
import { formatCurrency } from '../utils/helpers';
import { getOrderPickupDateError, normalizeOrderPickupDate } from '../utils/orderDates';
import { buildProductDepositSnapshot, getProductDepositAvailability, getProductDepositStockErrors, getProductDepositValidationError } from '../utils/productDeposits';
import useDialogFocus from '../hooks/useDialogFocus';
import useIncrementalFeed from '../hooks/useIncrementalFeed';
import useMemberSearch from '../hooks/useMemberSearch';
import useProductSearch from '../hooks/useProductSearch';
import './ProductDepositModal.css';

function DepositProductSearch({ inventory, inputRef, error, availableToAdd, addProduct }) {
  const [search, setSearch] = useState('');
  const activeProducts = useMemo(() => inventory.filter((product) => product.isActive !== false), [inventory]);
  const products = useProductSearch(activeProducts, search, { includeCode: true });
  const { visibleItems, hasMore, handleScroll, scrollRef } = useIncrementalFeed(products, { batchSize: 12, resetKey: search });
  return <>
    <label className="product-deposit-search"><Search size={15} aria-hidden="true" /><input ref={inputRef} name="deposit-product-search" autoComplete="off" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nombre o código del producto…" aria-label="Buscar producto para señar" aria-describedby={error ? 'pd-products-error' : undefined} /></label>
    {error && <p id="pd-products-error" className="pd-field-error" role="alert">{error}</p>}
    <div ref={scrollRef} className="product-deposit-results product-deposit-catalog" onScroll={handleScroll}>
      {visibleItems.map((product) => {
        const available = availableToAdd(product);
        const noPrice = Number(product.price || 0) <= 0;
        const unavailable = available <= 0 || (product.product_type !== 'weight' && available < 1);
        return <button type="button" key={product.id} onClick={() => addProduct(product)} disabled={unavailable || noPrice} aria-label={`Agregar ${product.title}`}>
          <div>
            <strong>{product.title}</strong>
            <span>{noPrice ? 'Sin precio de venta' : `${formatCurrency(product.price)}${product.product_type === 'weight' ? ' / kg' : ' / unidad'}`} · {unavailable ? 'No quedan unidades para agregar' : `Disponible: ${formatBudgetItemQuantity({ qty: available, product_type: product.product_type })}`}</span>
          </div>
          <Plus size={16} aria-hidden="true" />
        </button>;
      })}
      {!products.length && <p>No encontramos productos. Probá con otro nombre o código.</p>}
    </div>
    {hasMore && <p className="pd-search-hint">Mostrando {visibleItems.length} de {products.length} productos. Escribí para acotar la búsqueda.</p>}
  </>;
}

export default function ProductDepositModal({ inventory = [], members = [], initialRecord = null, depositAmount = 0, renderPayment, onSave, onClose }) {
  const [memberId, setMemberId] = useState(initialRecord?.memberId || null);
  const [memberSearch, setMemberSearch] = useState('');
  const [items, setItems] = useState(() => hydrateBudgetSnapshot(initialRecord?.itemsSnapshot || []));
  const [pickupDate, setPickupDate] = useState(() => normalizeOrderPickupDate(initialRecord?.pickupDate));
  const [note, setNote] = useState(initialRecord?.customerNote || '');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveAttempted, setSaveAttempted] = useState(false);
  const savingRef = useRef(false);
  const operationKey = useRef(null);
  if (!operationKey.current) operationKey.current = crypto.randomUUID();
  const dialogRef = useRef(null);
  const productSearchRef = useRef(null);
  useDialogFocus(dialogRef, onClose, savingRef);
  const title = initialRecord ? 'Editar productos señados' : 'Registrar seña';
  const member = members.find((entry) => String(entry.id) === String(memberId));
  const activeMembers = useMemo(() => members.filter((entry) => entry.isActive !== false), [members]);
  const memberResults = useMemberSearch(activeMembers, memberSearch);
  const stockErrors = getProductDepositStockErrors(items, inventory, initialRecord);
  const totalAmount = Math.round(calculateBudgetTotal(items) * 100) / 100;
  const remaining = Math.max(0, Math.round((totalAmount - Number(initialRecord?.paidTotal ?? depositAmount ?? 0)) * 100) / 100);
  const memberError = !member ? 'Elegí el socio que deja la seña.' : '';
  const productsError = member ? getProductDepositValidationError({ memberId, items, isEditing: true, paidTotal: initialRecord?.paidTotal || 0 }) : '';
  const paymentError = member && !productsError && !initialRecord
    ? getProductDepositValidationError({ memberId, items, depositAmount }) : '';

  // El resultado ya contiene el producto vigente. Evitá recorrer todo el inventario por cada fila.
  const availableToAdd = (product) => Math.max(0, (getProductDepositAvailability(product.id, [product], initialRecord) || 0) - items.reduce((sum, item) => String(item.productId) === String(product.id) ? sum + Number(item.qty || 0) : sum, 0));
  const addProduct = (product) => {
    setError('');
    setItems((previous) => {
      const selected = previous.reduce((sum, item) => String(item.productId) === String(product.id) ? sum + Number(item.qty || 0) : sum, 0);
      const available = Math.max(0, (getProductDepositAvailability(product.id, inventory, initialRecord) || 0) - selected);
      const quantity = product.product_type === 'weight' ? Math.min(1000, available) : 1;
      if (available < quantity || quantity <= 0) return previous;
      const existing = previous.find((item) => String(item.productId) === String(product.id));
      if (existing) return previous.map((item) => item === existing ? { ...item, qty: Number(item.qty) + quantity } : item);
      return [...previous, { id: `deposit-${product.id}`, productId: product.id, title: product.title,
        category: product.category, product_type: product.product_type || 'quantity', qty: quantity,
        newPrice: normalizeFinalSalePrice(product.price), purchasePrice: product.purchasePrice ?? product.purchase_price ?? 0 }];
    });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (savingRef.current) return;
    setSubmitted(true);
    const pickupError = getOrderPickupDateError(pickupDate);
    if (pickupError) return setError(pickupError);
    // After a failed response, the server may already have reserved this stock.
    // Let the same operation key reach the atomic RPC on retry.
    const stockBlocksFirstSave = !saveAttempted && Object.keys(stockErrors).length > 0;
    const field = memberError ? 'member' : productsError || stockBlocksFirstSave ? 'products' : paymentError ? 'payment' : null;
    if (field) {
      requestAnimationFrame(() => {
        const group = dialogRef.current?.querySelector(`[data-deposit-field="${field}"]`);
        (group?.querySelector('[aria-invalid="true"]') || group?.querySelector('input'))?.focus();
      });
      return;
    }
    savingRef.current = true;
    setSaveAttempted(true);
    setIsSaving(true);
    setError('');
    try {
      const saved = await onSave({ operationKey: operationKey.current, memberId: member.id, customerName: member.name,
        customerPhone: member.phone || '', customerNote: note.trim(), pickupDate: normalizeOrderPickupDate(pickupDate) || null,
        documentTitle: 'PRODUCTOS SEÑADOS', eventLabel: '', itemsSnapshot: buildProductDepositSnapshot(items), totalAmount });
      if (saved) onClose();
      else setError('La reserva no se guardó. Revisá el aviso y volvé a intentarlo.');
    } catch (saveError) { setError(saveError.message || 'No se pudo guardar la reserva. Volvé a intentarlo.'); }
    finally { savingRef.current = false; setIsSaving(false); }
  };

  return createPortal(<div className="orders-view product-deposit-overlay">
    <form ref={dialogRef} tabIndex={-1} className="product-deposit-dialog" role="dialog" aria-modal="true" aria-labelledby="product-deposit-title" noValidate onSubmit={handleSubmit} aria-busy={isSaving}>
      <header className="product-deposit-header"><div><h2 id="product-deposit-title">{title}</h2><p>El socio deja un anticipo y sus productos quedan apartados hasta el retiro.</p></div><button type="button" disabled={isSaving} onClick={onClose} aria-label="Cerrar registro de seña"><X size={18} aria-hidden="true" /></button></header>
      <div className="product-deposit-scroll"><fieldset className="product-deposit-body" disabled={isSaving} onChange={() => setError('')}>
        <div className="product-deposit-selection">
          <section data-deposit-field="member" aria-labelledby="pd-member-heading"><h3 id="pd-member-heading">1. ¿Para qué socio?</h3>
            {member ? <div className="product-deposit-member"><div><strong>{member.name}</strong><span>Socio #{member.memberNumber || member.id}{member.phone ? ` · ${member.phone}` : ''}</span></div><button type="button" onClick={() => setMemberId(null)}>Cambiar socio</button></div> : <>
              <label className="product-deposit-search"><Search size={15} aria-hidden="true" /><input data-dialog-initial-focus name="deposit-member-search" autoComplete="off" value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} placeholder="Nombre, número de socio o DNI…" aria-label="Buscar socio para la seña" aria-invalid={submitted && Boolean(memberError)} aria-describedby={submitted && memberError ? 'pd-member-error' : undefined} /></label>
              {submitted && memberError && <p id="pd-member-error" className="pd-field-error" role="alert">{memberError}</p>}
              <div className="product-deposit-results pd-member-results">{memberResults.slice(0, 6).map((entry) => <button type="button" key={entry.id} onClick={() => { setMemberId(entry.id); setError(''); productSearchRef.current?.focus(); }}><strong>{entry.name}</strong><span>Socio #{entry.memberNumber || entry.id}{entry.phone ? ` · ${entry.phone}` : ''}</span></button>)}{!memberResults.length && <p>No encontramos ese socio. Probá con su número o DNI.</p>}</div>
              {memberResults.length > 6 && <p className="pd-search-hint">{memberResults.length} socios. Escribí para encontrar el que buscás.</p>}
            </>}
          </section>
          <section data-deposit-field="products" aria-labelledby="pd-catalog-heading"><h3 id="pd-catalog-heading">2. ¿Qué productos aparta?</h3>
            <DepositProductSearch inventory={inventory} inputRef={productSearchRef} error={submitted && productsError} availableToAdd={availableToAdd} addProduct={addProduct} />
            <div className="product-deposit-items" aria-label="Productos seleccionados">{items.map((item, index) => <div className="product-deposit-item" key={item.id}>
              <div><strong>{item.title}</strong><span>{formatCurrency(calculateBudgetLineSubtotal(item))}</span></div>
              <label htmlFor={`pd-quantity-${index}`}><span>{item.product_type === 'weight' ? 'Gramos' : 'Cantidad'}</span><input id={`pd-quantity-${index}`} name={`deposit-quantity-${index}`} inputMode="decimal" type="number" min={item.product_type === 'weight' ? '0.01' : '1'} max={getProductDepositAvailability(item.productId, inventory, initialRecord) ?? 0} step={item.product_type === 'weight' ? '0.01' : '1'} value={item.qty} aria-label={`Cantidad de ${item.title}`} aria-invalid={Boolean(stockErrors[item.id]) || (submitted && !(Number(item.qty) > 0))} aria-describedby={stockErrors[item.id] ? `pd-stock-${index}` : undefined} onChange={(event) => setItems((previous) => previous.map((entry) => entry.id === item.id ? { ...entry, qty: event.target.value } : entry))} /></label>
              <button type="button" onClick={() => setItems((previous) => previous.filter((entry) => entry.id !== item.id))} aria-label={`Quitar ${item.title}`}><Trash2 size={15} aria-hidden="true" /></button>
              {stockErrors[item.id] && <p id={`pd-stock-${index}`} className="pd-field-error" role="alert">{stockErrors[item.id]}</p>}
            </div>)}{!items.length && <p className="product-deposit-empty"><Package size={20} aria-hidden="true" />Los productos que agregues aparecerán acá.</p>}</div>
          </section>
          <details className="pd-optional" open={initialRecord?.pickupDate || initialRecord?.customerNote ? true : undefined}><summary>Retiro y nota <span>Opcional</span></summary><label className="product-deposit-field"><span>Fecha de retiro</span><input name="deposit-pickup" type="date" aria-label="Fecha de retiro" value={pickupDate} onChange={(event) => setPickupDate(event.target.value)} /></label><label className="product-deposit-field"><span>Nota sobre los productos</span><textarea name="deposit-note" autoComplete="off" rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ej.: guardar junto a caja…" /></label></details>
        </div>
        <section className="product-deposit-payment" data-deposit-field="payment" aria-labelledby="pd-payment-heading"><h3 id="pd-payment-heading">{initialRecord ? '3. Pago registrado' : '3. ¿Cuánto deja de seña?'}</h3>
          {initialRecord ? <div className="pd-existing-payment"><span>Ya abonado</span><strong>{formatCurrency(initialRecord.paidTotal)}</strong><p>Para cobrar un nuevo abono, usá “Cobrar saldo” en la reserva.</p></div> : renderPayment(totalAmount, submitted ? paymentError : '')}
          <p className="product-deposit-stock-note">Al guardar, estos productos dejan de estar disponibles para otras ventas. El saldo se cobra antes de entregarlos.</p>
        </section>
      </fieldset></div>
      <footer className="product-deposit-footer">{error && <p role="alert">{error}</p>}<div className="product-deposit-totals"><span>Total de productos<strong>{formatCurrency(totalAmount)}</strong></span><span className="is-remaining">Queda por pagar<strong>{formatCurrency(remaining)}</strong></span></div><div className="product-deposit-footer-actions"><button type="button" disabled={isSaving} onClick={onClose}>Volver</button><button type="submit" className="is-primary" disabled={isSaving}>{isSaving ? 'Guardando…' : initialRecord ? 'Guardar cambios' : 'Registrar seña'}</button></div></footer>
    </form>
  </div>, document.body);
}
