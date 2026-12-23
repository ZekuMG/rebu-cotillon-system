// src/components/modals/HistoryModals.jsx
// ♻️ REFACTOR: Modal de detalle con búsqueda de Puntos Totales en tiempo real

import React, { useId, useRef } from 'react';
import useDialogFocus from '../../hooks/useDialogFocus';
import SaleDocumentationButton from '../history/SaleDocumentationButton';
import {
  Edit2, XCircle, X, FileText, Calendar, User,
  CreditCard, ShoppingCart, Trash2, UserCheck, Gift
} from 'lucide-react';
import { formatNumber } from '../../utils/helpers';
import { hasPermission } from '../../utils/userPermissions';
import { FancyPrice } from '../FancyPrice';
import { resolveUserPresentation } from '../../utils/userPresentation';
import { getPaymentBreakdownDisplayItems } from '../../utils/paymentBreakdown';

const getHistoryBadgeUser = (transaction) => {
  const normalizedRole = String(transaction?.userRole || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  const normalizedName = String(transaction?.user || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

  const isLegacyCajaLike =
    !transaction?.userId &&
    (
      ['owner', 'seller'].includes(normalizedRole) ||
      ['dueno', 'duenio', 'dueño', 'vendedor', 'caja', 'seller'].includes(normalizedName)
    );

  if (isLegacyCajaLike) {
    return { role: 'seller', name: 'Caja' };
  }

  return { id: transaction?.userId, role: transaction?.userRole, name: transaction?.user };
};

const isRedemptionItem = (item = {}) =>
  Boolean(item.isReward || item.is_reward || /^canje\s*:/i.test(String(item.title || item.product_title || item.name || '')));
const getItemQuantity = (item) => Number(item.qty ?? item.quantity) || 0;
const isWeightItem = (item) => item.product_type === 'weight' || item.isWeight === true;
const getQuantitySummary = (items) => {
  let grams = 0;
  let units = 0;
  for (const item of items) {
    if (isRedemptionItem(item) || item.isDiscount || item.is_discount) continue;
    if (isWeightItem(item)) grams += getItemQuantity(item);
    else units += getItemQuantity(item);
  }
  return [grams && `${formatNumber(grams)} g`, units && `${formatNumber(units)} u.`].filter(Boolean).join(' + ');
};

const getHistoryItemTitle = (item = {}) =>
  String(item.title || item.product_title || item.name || 'Producto Desconocido')
    .replace(/^canje\s*:\s*/i, '')
    .trim() || 'Canje';

// ==========================================
// MODAL: DETALLE DE TRANSACCIÓN
// ==========================================

export const TransactionDetailModal = ({
  transaction,
  onClose,
  currentUser,
  userCatalog,
  members = [],
  onEditTransaction,
  onOpenSaleDocumentation,
  onDeleteTransaction,
  onViewTicket,
}) => {
  const dialogRef = useRef(null);
  const busyRef = useRef(false);
  const titleId = useId();
  useDialogFocus(dialogRef, onClose, busyRef, Boolean(transaction));
  if (!transaction) return null;

  const isVoided = transaction.status === 'voided';
  const canEditSale = hasPermission(currentUser, 'history.editSale');
  const canVoidSale = hasPermission(currentUser, 'history.voidSale');
  const canDeleteSale = hasPermission(currentUser, 'history.deleteSale');

  let clientName = null;
  let memberNum = null;

  if (transaction.client && typeof transaction.client === 'object') {
    clientName = transaction.client.name;
    memberNum = transaction.client.memberNumber || transaction.client.number;
  } else if (transaction.client && typeof transaction.client === 'string') {
    clientName = transaction.client;
    memberNum = transaction.memberNumber;
  } else if (transaction.memberName) {
    clientName = transaction.memberName;
    memberNum = transaction.memberNumber;
  }
  if (/^(?:No asociado|Consumidor final)$/i.test(clientName)) {
    clientName = null;
  }

  let currentTotal = null;
  if (memberNum && memberNum !== '---') {
    const socio = members.find(m =>
      String(m.memberNumber) === String(memberNum) || String(m.number) === String(memberNum)
    );
    if (socio && socio.points !== undefined) {
      currentTotal = socio.points;
    }
  }

  const ptsEarned = Number(transaction.pointsEarned ?? transaction.client?.pointsEarned) || 0;
  const ptsSpent = Number(transaction.pointsSpent ?? transaction.client?.pointsSpent) || 0;
  // Algunos registros de ventas sólo traen el nombre y número del socio.
  const viewTicket = () => {
    if (!clientName || currentTotal == null) return onViewTicket?.(transaction);
    const client = typeof transaction.client === 'object' ? transaction.client : {};
    onViewTicket?.({
      ...transaction,
      client: { ...client, name: clientName, memberNumber: memberNum, currentPoints: currentTotal },
    });
  };
  const paymentItems = getPaymentBreakdownDisplayItems(
    transaction.paymentBreakdown,
    transaction.payment,
    transaction.installments,
    transaction.cashReceived,
    transaction.cashChange,
    transaction.total,
  );
  const cashier = resolveUserPresentation(getHistoryBadgeUser(transaction), userCatalog);
  const items = transaction.items || [];
  const quantitySummary = getQuantitySummary(items);
  const isModified = Boolean(transaction.isModified);
  const modificationDetails = transaction.modificationDetails || {};
  const modifiedAt = transaction.modifiedAt || null;
  const modificationOldTotal = modificationDetails?.changes?.total?.old ?? modificationDetails?.previousTotal;
  const modificationNewTotal = modificationDetails?.changes?.total?.new ?? modificationDetails?.newTotal ?? modificationDetails?.total;
  const showPreviousTotal = isModified && modificationOldTotal != null &&
    Number(modificationOldTotal) !== Number(modificationNewTotal ?? transaction.total);

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-[120] p-4 animate-in fade-in duration-200">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="record-dialog transaction-detail-dialog bg-[#f8fafc] rounded-xl shadow-2xl max-w-5xl w-full flex flex-col overflow-hidden border border-slate-200">

        {/* HEADER */}
        <div className={`shrink-0 px-4 py-2 border-b flex justify-between items-center gap-2 ${isVoided ? 'bg-red-50 border-red-100' : 'bg-white border-slate-200'}`}>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h4 id={titleId} className={`font-black text-lg tracking-tight ${isVoided ? 'text-red-700' : 'text-slate-800'}`}>
              Venta #{String(transaction.id).padStart(6, '0')}
            </h4>
            {!isVoided && !isModified && !transaction.isHistoric && (
              <span className="text-[11px] font-bold text-[var(--rebu-success)]">Completada</span>
            )}
            {isVoided && (
              <span className="bg-red-200 text-red-800 text-[10px] font-black px-2 py-0.5 rounded-md uppercase tracking-widest border border-red-300">
                Anulada
              </span>
            )}
            {transaction.isHistoric && !isVoided && (
              <span className="bg-slate-200 text-slate-600 text-[10px] font-bold px-2 py-0.5 rounded-md uppercase tracking-wider border border-slate-300">
                Histórica
              </span>
            )}
            {isModified && !isVoided && (
              <span className="bg-amber-100 text-amber-700 text-[10px] font-black px-2 py-0.5 rounded-md uppercase tracking-wider border border-amber-200">
                Modificada
              </span>
            )}
            {isModified && modifiedAt && (
              <span className="text-[11px] font-semibold text-[var(--rebu-text-secondary)]">Último ajuste {modifiedAt}</span>
            )}
          </div>
          <button type="button" data-dialog-initial-focus aria-label="Cerrar detalle de venta" onClick={onClose} className="text-slate-400 hover:text-slate-700 transition-colors bg-white hover:bg-slate-100 rounded-full p-1.5 shadow-sm border border-slate-200">
            <X size={18} />
          </button>
        </div>

        {/* BODY */}
        <div className="transaction-detail-body grid min-h-0 gap-3 overflow-y-auto p-3 lg:grid-cols-[330px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
          <div className="grid min-h-0 min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] content-start gap-2 [overflow-wrap:anywhere] lg:overflow-y-auto custom-scrollbar">
            <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
              <p className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--rebu-text-tertiary)]"><Calendar size={12}/> Fecha</p>
              <p className="text-xs font-bold tabular-nums text-slate-700">{transaction.date}</p>
              <p className="text-[11px] font-medium tabular-nums text-[var(--rebu-text-tertiary)]">{transaction.timestamp || transaction.time || '--:--'} hs</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
              <p className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--rebu-text-tertiary)]"><User size={12}/> Cajero</p>
              <p className="flex items-baseline gap-1.5 text-xs font-bold leading-snug text-slate-700">
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: cashier.nameColor }} />
                {cashier.displayName}
              </p>
            </div>

            <div className="col-span-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
              <p className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--rebu-text-tertiary)]"><CreditCard size={12}/> Pago</p>
              {paymentItems.map((payment) => (
                <div key={payment.key} className="text-xs font-bold leading-snug text-slate-700">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span>{payment.title}</span>
                    {paymentItems.length > 1 && <FancyPrice amount={payment.chargedAmount} />}
                  </div>
                  {payment.method === 'Efectivo' && (
                    <div className="my-0.5 flex flex-wrap gap-x-3 text-[11px] font-semibold text-[var(--rebu-success)]">
                      <span>Recibido <FancyPrice amount={payment.cashReceived} /></span>
                      <span>Vuelto <FancyPrice amount={payment.cashChange} /></span>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="col-span-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
              <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--rebu-text-tertiary)]">
                <UserCheck size={12}/> Cliente / Socio
              </p>
              {clientName ? (
                <>
                  <div className="flex items-center gap-2">
                    <div aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-black ${isVoided ? 'bg-red-100 text-red-500' : 'bg-indigo-100 text-indigo-600'}`}>
                      {clientName.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0 text-xs font-bold leading-snug">
                      <p className={isVoided ? 'line-through text-red-800' : 'text-slate-800'}>{clientName}</p>
                      {memberNum && memberNum !== '---' && (
                        <p className="font-mono text-[11px] text-[var(--rebu-info)]">#{String(memberNum).padStart(4, '0')}</p>
                      )}
                    </div>
                  </div>

                  {(ptsEarned > 0 || ptsSpent > 0 || currentTotal !== null) && (
                    <div className="mt-2 flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-1.5 text-[11px] font-medium leading-snug tabular-nums text-[var(--rebu-text-tertiary)]">
                      <div className={isVoided ? 'line-through' : ''}>
                        <p>En esta venta</p>
                        <div className="flex flex-wrap gap-x-2 text-[12px] font-bold">
                          {ptsEarned > 0 && <span className="text-[var(--rebu-success)]">+{formatNumber(ptsEarned)} pts</span>}
                          {ptsSpent > 0 && <span className="text-[var(--rebu-danger)]">−{formatNumber(ptsSpent)} pts</span>}
                          {!ptsEarned && !ptsSpent && <span>0 pts</span>}
                        </div>
                      </div>
                      {currentTotal !== null && (
                        <div className="text-right">
                          <p>Saldo actual</p>
                          <p className="text-[12px] font-bold text-[var(--rebu-info)]">{formatNumber(currentTotal)} pts</p>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs font-medium text-[var(--rebu-text-secondary)]">Consumidor final</p>
              )}
            </div>
          </div>

          <div className="grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
              <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-slate-600">
                <ShoppingCart size={14}/> Detalles del pedido
              </p>
              <span className="text-[11px] font-semibold tabular-nums text-[var(--rebu-text-secondary)]">
                {items.length} {items.length === 1 ? 'ítem' : 'ítems'}{quantitySummary && ` · ${quantitySummary}`}
              </span>
            </div>

            <div className="min-h-0 divide-y divide-slate-100 overflow-y-auto custom-scrollbar">
              {items.map((item, idx) => {
                const qty = getItemQuantity(item);
                const isWeight = isWeightItem(item);
                const price = Number(item.price) || 0;
                const explicitSubtotal = Number(item.subtotal ?? item.lineSubtotal ?? item.line_subtotal);
                const lineSubtotal = Number.isFinite(explicitSubtotal) && explicitSubtotal !== 0
                  ? explicitSubtotal
                  : isWeight && price >= 100
                    ? price * (qty / 1000)
                    : qty * price;
                const comboIncludedItems = item.isCombo && Array.isArray(item.productsIncluded)
                  ? item.productsIncluded.map((includedItem) => ({
                      ...includedItem,
                      appliedQuantity: Number(includedItem.quantity || includedItem.qty || 1) * qty,
                    }))
                  : [];

                const displayUnitPrice = isWeight && price < 100 ? price * 1000 : price;
                const isRedemption = isRedemptionItem(item);

                return (
                  <div key={idx} className={`px-3 py-2 flex justify-between items-center transition-colors hover:bg-slate-50 ${isVoided ? 'opacity-50' : ''}`}>
                    <div className="min-w-0 flex-1 pr-3 [overflow-wrap:anywhere]">
                      <p className={`font-bold text-[11px] mb-0.5 leading-tight ${isVoided ? 'line-through text-slate-400' : 'text-slate-700'}`}>
                        {getHistoryItemTitle(item)}
                      </p>
                      <p className="text-[11px] text-[var(--rebu-text-tertiary)] font-medium flex flex-wrap items-center gap-1.5 leading-snug">
                        {isRedemption ? (
                          <span className="inline-flex items-center gap-1 rounded border border-fuchsia-200 bg-fuchsia-50 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-[0.08em] text-fuchsia-700 leading-none">
                            <Gift size={10} /> Canje
                          </span>
                        ) : (
                          <>
                            <span className="font-bold text-slate-600 tabular-nums">
                              {formatNumber(qty)}{isWeight ? ' g' : ' u.'}
                            </span>
                            × <FancyPrice amount={displayUnitPrice} /> {isWeight ? '/kg' : 'c/u'}
                          </>
                        )}
                      </p>
                      {comboIncludedItems.length > 0 && (
                        <div className="mt-1.5 space-y-1 pl-2">
                          {comboIncludedItems.map((includedItem, includedIndex) => {
                            const includedIsWeight = isWeightItem(includedItem);
                            return (
                              <div key={`${idx}-${includedIndex}`} className="flex items-center gap-2 text-[10px] text-violet-700 leading-tight">
                                <span className="font-bold tabular-nums whitespace-nowrap">
                                  {formatNumber(includedItem.appliedQuantity)}{includedIsWeight ? ' g' : ' u.'}
                                </span>
                                <span className="min-w-0">{includedItem.title}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <p className={`font-black text-[13px] leading-none ${isVoided ? 'text-slate-400 line-through' : 'text-slate-800'}`}>
                      <FancyPrice amount={lineSubtotal} />
                    </p>
                  </div>
                );
              })}
            </div>

            <div className={`px-3 py-2.5 border-t flex flex-wrap justify-between items-center gap-2 ${isVoided ? 'bg-red-50 border-red-100' : 'bg-blue-50/50 border-blue-100'}`}>
              <span className={`text-[11px] font-black uppercase tracking-[0.18em] ${isVoided ? 'text-red-700' : 'text-blue-800'}`}>
                Total Final
              </span>
              {showPreviousTotal && (
                <span className="ml-auto text-[11px] font-semibold text-[var(--rebu-warning)]">
                  Antes <FancyPrice amount={Number(modificationOldTotal)} />
                </span>
              )}
              <span className={`text-[26px] font-black tracking-tight leading-none flex items-center gap-1 ${isVoided ? 'text-red-700 line-through' : 'text-blue-600'}`}>
                <FancyPrice amount={Number(transaction.total) || 0} />
              </span>
            </div>
          </div>
        </div>

        {/* FOOTER ACCIONES */}
        <div className="transaction-detail-footer shrink-0 px-3 py-2 border-t bg-white flex flex-wrap gap-2 justify-end items-center">
          <SaleDocumentationButton transaction={transaction} onOpen={onOpenSaleDocumentation} />
          <button onClick={viewTicket} className="px-4 py-2.5 text-[11px] font-bold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 hover:text-slate-800 rounded-lg transition-all flex items-center gap-1.5 shadow-sm">
            <FileText size={14} /> Ver Ticket
          </button>
          {(canEditSale || canVoidSale || canDeleteSale) && (
            <>
              {!isVoided && !transaction.isHistoric && (
                <>
                  {canEditSale && <button onClick={() => { onClose(); onEditTransaction?.(transaction); }} className="px-4 py-2.5 text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg transition-all flex items-center gap-1.5 shadow-sm">
                    <Edit2 size={14} /> Editar
                  </button>}
                  {canVoidSale && <button onClick={() => { onClose(); onDeleteTransaction?.(transaction); }} className="px-4 py-2.5 text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg transition-all flex items-center gap-1.5 shadow-sm">
                    <XCircle size={14} /> Anular Venta
                  </button>}
                </>
              )}
              {isVoided && canDeleteSale && (
                <button onClick={() => { onClose(); onDeleteTransaction?.(transaction); }} className="px-4 py-2.5 text-[11px] font-bold text-slate-600 bg-slate-100 border border-slate-300 hover:bg-red-50 hover:text-red-700 hover:border-red-200 rounded-lg transition-all flex items-center gap-1.5 shadow-sm">
                  <Trash2 size={14} /> Eliminar Registro
                </button>
              )}
            </>
          )}
          <div className="flex-1"></div>
          <button onClick={onClose} className="px-6 py-2.5 text-[11px] font-bold text-white bg-slate-800 hover:bg-slate-900 rounded-lg transition-all shadow-md">
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};
