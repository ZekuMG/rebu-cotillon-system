import { supabase } from './supabase/client.js';
import { prepareSupplierCartItem } from './utils/supplierCartPresentation.js';
let status = { state: 'idle', message: 'Compras móvil: esperando una sesión de Rebu.' };
const subscribers = new Set();
const notify = (next) => { status = next; subscribers.forEach((fn) => fn()); };
export const subscribeCartSync = (fn) => { subscribers.add(fn); return () => subscribers.delete(fn); };
export const getCartSyncStatus = () => status;
let installed = false;
let userId = null;
let generation = 0;
let working = false;
let nextDue = 0;
let seenRequest = null;

async function rpc(name, args, signal) {
  const { data, error } = await supabase.rpc(name, args).abortSignal(signal);
  if (error) throw error;
  return data;
}
async function synchronize(force = false) {
  if (!userId || working || !navigator.onLine || !window.electronAPI?.supplierCartRead) return;
  const token = generation;
  const actorId = userId;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 65000);
  working = true;
  try {
    const state = await rpc('rebu_purchase_state', {}, controller.signal);
    if (generation !== token) return;
    if (!state.profile.can_import) { notify({ state: 'idle', message: 'Compras móvil: esta sesión no tiene permiso para conectar el carrito.' }); return; }
    const freshRequest = state.board.refresh_requested_at && state.board.refresh_requested_at !== seenRequest;
    if (!force && !freshRequest && Date.now() < nextDue) return;
    nextDue = Date.now() + 30000;
    notify({ state: 'reading', message: 'Compras móvil: leyendo el carrito de Casa Alberto…' });
    const result = await window.electronAPI.supplierCartRead();
    if (generation !== token || userId !== actorId) return;
    if (result.status !== 'found' || !result.verified_cart) {
      notify({ state: result.status, message: result.message || 'Compras móvil: no se reconoció el carrito. Se conserva la lista anterior.' });
      return;
    }
    const items = result.items.map(prepareSupplierCartItem);
    const operationId = crypto.randomUUID();
    await rpc('rebu_purchase_act', { p_operation_id: operationId, p_board_id: state.board.id, p_action: 'source_snapshot',
      p_payload: { actor_auth_id: actorId, items, verified_cart: true, captured_at: result.captured_at } }, controller.signal);
    if (generation !== token) return;
    seenRequest = state.board.refresh_requested_at;
    notify({ state: 'connected', message: `Compras móvil: ${items.length} productos sincronizados.`, updatedAt: Date.now() });
  } catch (error) {
    if (generation !== token) return;
    notify({ state: 'error', message: error?.code === 'PGRST202' ? 'Compras móvil: falta habilitar la conexión en la base.' : 'Compras móvil: sin conexión. La última lista se conserva.' });
  } finally { clearTimeout(timeout); working = false; }
}
export function requestCartSync() { nextDue = 0; return synchronize(true); }
export function installSupplierCartSync() {
  if (installed || !window.electronAPI?.supplierCartRead) return;
  installed = true;
  const configure = (session) => {
    const next = session?.user?.id || null;
    if (next !== userId) { generation++; userId = next; nextDue = 0; seenRequest = null; }
    if (!next) { notify({ state: 'idle', message: 'Compras móvil: ingresá a Rebu para conectar el carrito.' }); return; }
    synchronize(true);
  };
  supabase.auth.onAuthStateChange((_event, session) => { setTimeout(() => configure(session), 0); });
  supabase.auth.getSession().then(({ data }) => configure(data.session));
  setInterval(() => synchronize(false), 5000);
  window.addEventListener('online', () => { nextDue = 0; synchronize(true); });
}
