import React, { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import useDialogFocus from '../../hooks/useDialogFocus';
import {
  X,
  Printer,
  Calendar,
  Clock,
  User,
  DollarSign,
  TrendingUp,
  CreditCard,
  Package,
  FileText,
  Users // Icono para clientes
} from 'lucide-react';
// ♻️ FIX: Importamos formatNumber y FancyPrice
import { formatNumber, formatWeight } from '../../utils/helpers';
import { FancyPrice } from '../FancyPrice';
import { formatCashClosureDate, formatCashClosureTime } from '../../utils/cashClosureDates';

export const DailyReportModal = ({ isOpen, onClose, report }) => {
  const dialogRef = useRef(null);
  const busyRef = useRef(false);
  const titleId = useId();
  useDialogFocus(dialogRef, onClose, busyRef, isOpen && Boolean(report));
  if (!isOpen || !report) return null;

  const handlePrint = () => {
    window.print();
  };

  const containsTestWord = (value) =>
    String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .includes('test');

  const visibleItemsSold = (report.itemsSold || []).filter(
    (item) => !containsTestWord(item?.title)
  );
  const visibleNewClients = (report.newClients || []).filter(
    (client) => !containsTestWord(client?.name)
  );
  const getItemQtyLabel = (item = {}) => {
    const qty = Number(item.qty || 0);
    const weightQty = Number(item.weightQty || 0);
    const unitQty = Number(item.unitQty || 0);
    const isWeight = item.product_type === 'weight' || weightQty > 0;

    if (isWeight && unitQty > 0) {
      return `${formatWeight(weightQty || qty)} + ${formatNumber(unitQty)} u`;
    }
    if (isWeight) return formatWeight(weightQty || qty);
    return `${formatNumber(unitQty || qty, qty % 1 !== 0 ? 2 : 0)} u`;
  };

  // El panel de Historial se oculta al imprimir y tiene su propio contexto de apilado.
  return createPortal(
    <div className="report-overlay bg-black/80 flex justify-center items-center z-[120] p-2 sm:p-4 backdrop-blur-sm">
      
      {/* The document scrolls beneath the persistent preview controls. */}
      <div ref={dialogRef} role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby={titleId} className="record-dialog report-preview relative w-full max-w-3xl bg-gray-100 flex flex-col shadow-2xl rounded-xl overflow-hidden">
        
        {/* HEADER MODAL (No sale en impresión) */}
        <div className="bg-slate-900 text-white px-3 py-2 flex flex-wrap gap-2 justify-between items-center shrink-0 print:hidden">
          <h2 id={titleId} className="m-0 text-white text-sm font-bold flex items-center gap-2">
            <FileText aria-hidden="true" className="text-fuchsia-400" size={20} /> Visualización de Reporte
          </h2>
          <div className="flex gap-3">
            <button 
              type="button" onClick={handlePrint}
              className="bg-fuchsia-600 hover:bg-fuchsia-700 text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2 transition-colors text-sm"
            >
              <Printer aria-hidden="true" size={16} /> Imprimir / PDF
            </button>
            <button 
              type="button" data-dialog-initial-focus aria-label="Cerrar reporte" onClick={onClose}
              className="bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white px-3 py-2 rounded-lg transition-colors"
            >
              <X aria-hidden="true" size={20} />
            </button>
          </div>
        </div>

        {/* --- DOCUMENTO A4 (ÁREA DE IMPRESIÓN) --- */}
        <div className="report-preview-body min-h-0 flex-1 overflow-auto p-4 print:p-0 bg-gray-50" role="region" aria-label="Contenido del reporte" tabIndex={0}>
          <div 
            id="printable-report"
            className="mx-auto bg-white w-full max-w-[210mm] min-h-[297mm] p-[15mm] shadow-lg print:shadow-none print:w-full print:max-w-none box-border text-slate-800"
          >
            {/* ================= PÁGINA 1: RESUMEN FINANCIERO ================= */}
            
            {/* ENCABEZADO */}
            <div className="border-b-2 border-slate-800 pb-4 mb-6 flex justify-between items-end">
              <div>
                <h1 className="text-3xl font-black text-slate-900 uppercase tracking-wide">Reporte Diario</h1>
                <p className="text-sm text-slate-500 font-bold mt-1">COTILLÓN REBU - RESUMEN DE CIERRE</p>
              </div>
              <div className="text-right">
                <p className="text-xs font-bold text-slate-400 uppercase">Fecha de Cierre</p>
                <p className="text-xl font-bold text-slate-800">{formatCashClosureDate(report)}</p>
              </div>
            </div>

            {/* INFO GENERAL */}
            <div className="grid grid-cols-3 gap-4 mb-8 bg-slate-50 p-4 rounded-lg border border-slate-100 print:bg-white print:border-slate-200">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-blue-100 text-blue-600 rounded-full print:border print:border-slate-300"><Clock size={20} /></div>
                <div>
                  <p className="text-[10px] uppercase font-bold text-slate-400">Horario</p>
                  <p className="font-bold text-sm">{formatCashClosureTime(report.openTime || report.open_time)} - {formatCashClosureTime(report.closeTime || report.close_time)}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="p-2 bg-fuchsia-100 text-fuchsia-600 rounded-full print:border print:border-slate-300"><User size={20} /></div>
                <div>
                  <p className="text-[10px] uppercase font-bold text-slate-400">Responsable</p>
                  <p className="font-bold text-sm">{report.user}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="p-2 bg-emerald-100 text-emerald-600 rounded-full print:border print:border-slate-300"><TrendingUp size={20} /></div>
                <div>
                  <p className="text-[10px] uppercase font-bold text-slate-400">Operaciones</p>
                  <p className="font-bold text-sm">{report.salesCount ?? 0} {Number(report.salesCount) === 1 ? 'venta' : 'ventas'}</p>
                </div>
              </div>
            </div>

            {/* BALANCE FINANCIERO */}
            <div className="mb-8">
              <h3 className="text-sm font-black text-slate-900 uppercase border-b border-slate-200 pb-2 mb-4 flex items-center gap-2">
                <DollarSign size={16} /> Balance Financiero
              </h3>
              <div className="grid grid-cols-2 gap-8">
                <div className="space-y-3">
                  <div className="flex justify-between items-center text-sm border-b border-dashed border-slate-200 pb-2">
                    <span className="text-slate-500 font-medium">Caja Inicial (Apertura)</span>
                    <span className="font-bold text-slate-700"><FancyPrice amount={report.openingBalance} /></span>
                  </div>
                  <div className="flex justify-between items-center text-sm border-b border-dashed border-slate-200 pb-2">
                    <span className="text-slate-500 font-medium">Total facturado</span>
                    <span className="font-bold text-green-600">+ <FancyPrice amount={report.totalSales} /></span>
                  </div>
                  {/* Mostrar gastos si existen */}
                  {report.totalExpenses > 0 && (
                    <div className="flex justify-between items-center text-sm border-b border-dashed border-slate-200 pb-2">
                        <span className="text-slate-500 font-medium">Gastos Operativos</span>
                        <span className="font-bold text-red-500">- <FancyPrice amount={report.totalExpenses} /></span>
                    </div>
                  )}
                  <div className="flex justify-between items-center text-sm border-b border-dashed border-slate-200 pb-2">
                    <span className="text-slate-500 font-medium">Costo Mercadería (Estimado)</span>
                    <span className="font-bold text-slate-400">- <FancyPrice amount={report.totalCost} /></span>
                  </div>
                </div>
                
                <div className="bg-slate-900 text-white p-4 rounded-xl flex flex-col justify-center items-center text-center print:bg-slate-100 print:text-slate-900 print:border-2 print:border-slate-900">
                  <p className="text-xs font-bold uppercase tracking-widest opacity-70 mb-1">Ganancia Neta (Aprox)</p>
                  <p className="text-3xl font-black"><FancyPrice amount={report.netProfit} /></p>
                </div>
              </div>
            </div>

            {/* MÉTODOS DE PAGO */}
            <div className="mb-8">
              <h3 className="text-sm font-black text-slate-900 uppercase border-b border-slate-200 pb-2 mb-4 flex items-center gap-2">
                <CreditCard size={16} /> Cobros del turno por medio de pago
              </h3>
              <div className="grid grid-cols-3 gap-4">
                {Object.entries(report.paymentMethods || {}).map(([method, amount]) => (
                  <div key={method} className="bg-slate-50 p-3 rounded-lg border border-slate-100 text-center print:border-slate-300">
                    <p className="text-[10px] uppercase font-bold text-slate-400 mb-1">{method}</p>
                    <p className="font-bold text-lg text-slate-800"><FancyPrice amount={amount} /></p>
                  </div>
                ))}
              </div>
            </div>

            <p className="mb-4 text-sm font-bold text-slate-800">Efectivo al cierre · <FancyPrice amount={report.finalBalance} /></p>
            {/* DETALLE STOCK VENDIDO */}
            <div className="mb-8">
              <h3 className="text-sm font-black text-slate-900 uppercase border-b border-slate-200 pb-2 mb-4 flex items-center gap-2">
                <Package size={16} /> Stock Vendido ({visibleItemsSold.length} {visibleItemsSold.length === 1 ? 'ítem' : 'ítems'})
              </h3>
              
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-300 bg-slate-50 print:bg-white">
                    <th className="py-2 px-2 font-bold text-slate-600">Producto</th>
                    <th className="py-2 px-2 font-bold text-slate-600 text-center">Cant.</th>
                    <th className="py-2 px-2 font-bold text-slate-600 text-right">Total ($)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleItemsSold.map((item, idx) => (
                    <tr key={idx}>
                      <td className="py-2 px-2 text-slate-700 font-medium max-w-[200px]">{item.title}</td>
                      <td className="py-2 px-2 text-slate-600 text-center font-bold">{getItemQtyLabel(item)}</td>
                      <td className="py-2 px-2 text-slate-800 text-right font-bold"><FancyPrice amount={item.revenue} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {visibleItemsSold.length === 0 && (
                <p className="text-center text-slate-400 py-4 italic">No se registraron ventas de productos.</p>
              )}
            </div>

            {/* ================= PÁGINA 2: NUEVOS CLIENTES ================= */}
            {/* Solo mostramos la página si hay clientes nuevos */}
            {visibleNewClients.length > 0 && (
              <>
                <div className="mt-12 pt-8 print:break-before-page print:mt-0 print:pt-0">
                    <div className="border-b-2 border-slate-800 pb-4 mb-6 flex justify-between items-end">
                      <div>
                        <h1 className="text-2xl font-black text-slate-900 uppercase tracking-wide flex items-center gap-2">
                           <Users size={24} className="text-slate-800"/> Nuevos Socios
                        </h1>
                        <p className="text-sm text-slate-500 font-bold mt-1">REGISTRO DE ALTAS DEL DÍA</p>
                      </div>
                      <div className="text-right">
                        <span className="bg-slate-100 text-slate-600 px-3 py-1 rounded-full text-xs font-bold border border-slate-200">
                           Total: {visibleNewClients.length}
                        </span>
                      </div>
                    </div>

                    <table className="report-members w-full text-xs text-left border border-slate-200 rounded-lg">
                        <thead>
                          <tr className="bg-slate-100 print:bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
                            <th className="py-3 px-4 font-bold">Hora</th>
                            <th className="py-3 px-4 font-bold">N° Socio</th>
                            <th className="py-3 px-4 font-bold">Nombre</th>
                            <th className="py-3 px-4 font-bold">Teléfono</th>
                            <th className="py-3 px-4 font-bold">Contacto</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {visibleNewClients.map((client, idx) => {
                            const phone = client.phone || client.phoneNumber || client.contactNumber || '';
                            const contact = client.email || client.contact;

                            return (
                              <tr key={idx} className="hover:bg-slate-50">
                                <td className="py-3 px-4 font-mono text-slate-500">{client.time}</td>
                                <td className="py-3 px-4 font-bold text-slate-700">#{String(client.number).padStart(4, '0')}</td>
                                <td className="py-3 px-4 font-medium text-slate-800">{client.name}</td>
                                <td className="py-3 px-4 text-slate-700">{phone || '—'}</td>
                                <td className="py-3 px-4 text-slate-600">{contact && contact !== phone ? contact : '—'}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                    </table>
                </div>
              </>
            )}

            {/* FOOTER GLOBAL */}
            <div className="mt-12 pt-4 border-t border-slate-100 flex justify-center text-xs text-slate-500">
                <p>Generado por Cotillón Rebu · {new Date().toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour12: false })}</p>
            </div>

          </div>
        </div>
      </div>

      {/* ESTILOS DE IMPRESIÓN ESPECÍFICOS */}
      <style>{`
        @media print {
          @page { size: A4; margin: 12mm 15mm; }
          body > :not(.report-overlay) { display: none !important; }
          .report-overlay, :root .report-overlay .report-preview, .report-preview-body, #printable-report {
            display: block;
            position: static;
            height: auto;
            min-height: 0;
            max-height: none !important;
            max-width: none;
            overflow: visible;
            padding: 0;
            background: white !important;
            box-shadow: none !important;
            backdrop-filter: none;
            border-radius: 0;
          }
          #printable-report { print-color-adjust: exact; }
          #printable-report .bg-slate-900 { background: #f1f5f9 !important; color: #0f172a !important; }
          #printable-report tr { break-inside: avoid; }
          #printable-report h3 { break-after: avoid; }
        }
      `}</style>
    </div>,
    document.body
  );
};
