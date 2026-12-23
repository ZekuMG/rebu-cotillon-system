import { useSyncExternalStore } from 'react';
import { RefreshCw, ShoppingBasket } from 'lucide-react';
import { getCartSyncStatus, requestCartSync, subscribeCartSync } from '../supplierCartSync.js';

// Same operative-counter hierarchy as the supplier panel: a quiet border, a
// compact status, and one explicit action. No separate dashboard or stock flow.
export default function SupplierCartSyncPanel({ offline }) {
  const status = useSyncExternalStore(subscribeCartSync, getCartSyncStatus, getCartSyncStatus);
  const available = Boolean(window.electronAPI?.supplierCartRead);
  return <section className="rounded-lg border border-fuchsia-400/20 bg-slate-900/35 p-3">
    <div className="flex items-center gap-2"><ShoppingBasket size={16} className="text-fuchsia-300" /><h3 className="text-[11px] font-black text-slate-100">Lista de compras en el celular</h3></div>
    <p className="mt-2 text-[11px] leading-relaxed text-slate-300" role="status">{available ? status.message : 'La conexión del carrito funciona desde la aplicación de escritorio actualizada.'}</p>
    <p className="mt-1 text-[10px] leading-relaxed text-slate-400">Con Casa Alberto conectado, Rebu envía el carrito automáticamente. Los cambios durante una compra quedan para revisión.</p>
    <button type="button" onClick={requestCartSync} disabled={offline || !available || status.state === 'reading'} className="mt-3 flex min-h-[36px] items-center justify-center gap-2 rounded-md border border-slate-600 px-3 py-2 text-[10px] font-black text-slate-200 disabled:opacity-50"><RefreshCw size={13} className={status.state === 'reading' ? 'animate-spin' : ''} />Actualizar lista móvil</button>
    <button type="button" onClick={() => window.electronAPI?.openExternalUrl('https://rebu-compras-movil.coralscout514.chatgpt.site')} disabled={!window.electronAPI?.openExternalUrl} className="mt-2 text-[10px] font-bold text-fuchsia-300 disabled:opacity-50">Abrir Rebu Compras</button>
  </section>;
}
