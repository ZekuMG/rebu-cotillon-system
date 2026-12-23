import { createClient } from '@supabase/supabase-js';
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const configured = Boolean(url && key);
export const AUTH_KEY = 'rebu-compras-auth-v1';
async function boundedFetch(input, init = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeout = setTimeout(abort, 20000);
  init.signal?.addEventListener('abort', abort, { once: true });
  if (init.signal?.aborted) controller.abort();
  try { return await fetch(input, { ...init, signal: controller.signal }); }
  finally { clearTimeout(timeout); init.signal?.removeEventListener('abort', abort); }
}
export const client = configured ? createClient(url, key, {
  auth: { storageKey: AUTH_KEY, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  global: { fetch: boundedFetch, headers: { 'x-client-info': 'rebu-compras-pwa' } },
}) : null;
let pendingLogout;
export async function rpc(name, args = {}) {
  if (!client) throw new Error('Falta configurar la conexión de Rebu Compras.');
  const { data, error } = await client.rpc(name, args);
  if (error) throw error;
  return data;
}
export async function users() {
  const { data, error } = await client.from('app_users_public').select('id,display_name').eq('is_active', true).order('display_name');
  if (error) throw error;
  return data || [];
}
export async function login(userId, password) {
  if (pendingLogout) await pendingLogout;
  const result = await rpc('verify_app_user_login_auth_bridge', { p_user_id: userId, p_password: password });
  const actor = Array.isArray(result) ? result[0] : result;
  if (!actor?.auth_email) throw new Error('Revisá tu usuario y contraseña de Rebu.');
  const { data, error } = await client.auth.signInWithPassword({ email: actor.auth_email, password });
  if (error || !data.session) throw new Error('No se pudo ingresar. Revisá tu contraseña.');
  try { const profile = await rpc('rebu_purchase_profile'); return { uid: data.user.id, profile }; }
  catch (error) { await client.auth.signOut({ scope: 'local' }); throw error; }
}
export const loadState = () => rpc('rebu_purchase_state');
export const loadProfile = () => rpc('rebu_purchase_profile');
export const history = (id = null, before = null) => rpc('rebu_purchase_history', { p_id: id, p_before: before });
export async function send(operation) {
  if (operation.photo) {
    const { error } = await client.storage.from('rebu-purchase-photos').upload(operation.payload.item.photo_path, operation.photo, { contentType: 'image/jpeg', upsert: false });
    if (error && !['409', 'Duplicate'].includes(String(error.statusCode)) && error.error !== 'Duplicate') throw error;
  }
  return rpc('rebu_purchase_act', { p_operation_id: operation.id, p_board_id: operation.board_id, p_action: operation.action, p_payload: operation.payload });
}
export function logout() {
  if (pendingLogout) return pendingLogout;
  localStorage.removeItem('rebu-compras-last-user');
  // Remove the persisted credential immediately, including when remote sign-out stalls.
  localStorage.removeItem(AUTH_KEY);
  pendingLogout = client.auth.signOut({ scope: 'local' }).finally(() => { pendingLogout = null; });
  return pendingLogout;
}
export const authError = (error) => error?.code === '42501' || /^PGRST30[123]$/.test(error?.code || '') || error?.status === 401;
export const networkError = (error) => /fetch|network|abort|timeout|load failed/i.test(error?.message || '');
export const conflictError = (error) => ['PT409', '40001', 'P0002', '42501'].includes(error?.code) || /^22/.test(error?.code || '');
export function message(error) {
  if (error?.code === 'PGRST202') return 'La conexión de compras todavía no está habilitada en Rebu.';
  if (networkError(error)) return 'No pudimos conectar. Tus cambios guardados se enviarán cuando vuelva Internet.';
  return error?.message || 'No se pudo completar la operación.';
}
