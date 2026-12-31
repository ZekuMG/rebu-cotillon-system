import { OFFLINE_ACTION_CATALOG, getOfflineActionSummary } from './offlineActionCatalog.js';
import { createOfflineActionQueue, isOfflineActionOpen, OFFLINE_ACTIONS_KEY } from './offlineActionQueue.js';
import { createPosCheckoutJournal, POS_CHECKOUT_JOURNAL_KEY } from './posCheckoutRecovery.js';

// File layout v1: magic, 16-byte salt, 12-byte IV, ciphertext with authentication tag.
// No login data, profile snapshots or other localStorage keys enter the file.
const encoder = new TextEncoder();
const magic = encoder.encode('REBU-PENDIENTES-1\n');
const headerSize = magic.length + 16 + 12;
export const MAX_OFFLINE_BACKUP_BYTES = 32 * 1024 * 1024;
export const MIN_BACKUP_PASSWORD = 12;
const badFile = 'El archivo no es un respaldo válido de pendientes de Rebu.';
const text = value => typeof value === 'string' && value.trim().length > 0;
const identity = value => text(value) || (Number.isSafeInteger(value) && value > 0);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const validDate = value => text(value) && Number.isFinite(Date.parse(value));
const sensitiveKey = /^(?:__proto__|prototype|constructor|password|password_hash|access_token|refresh_token|authorization|api_key|service_role_key)$/i;

function checkData(key, value) {
  if (sensitiveKey.test(key) || (typeof value === 'number' && !Number.isFinite(value))) throw new Error(badFile);
  return value;
}

function validateEntries(entries) {
  if (!Array.isArray(entries) || !entries.length) throw new Error(badFile);
  const ids = new Set();
  const carts = new Set();
  const keys = new Set();
  for (const entry of entries) {
    if (!text(entry?.id) || ids.has(entry.id) || !text(entry.type) || !Object.hasOwn(OFFLINE_ACTION_CATALOG, entry.type)
      || !['pending', 'review', 'conflict'].includes(entry.status) || !Array.isArray(entry.args)
      || !Array.isArray(entry.targets) || !validDate(entry.createdAt) || !text(entry.actor?.userName)
      || !identity(entry.actor.userId) || entry.saleId || entry.appliedAt
      || (entry.error != null && typeof entry.error !== 'string')) throw new Error(badFile);
    ids.add(entry.id);
    if (entry.type !== 'offlineSale') continue;
    const attempt = entry.args[0];
    const request = attempt?.request;
    const sale = request?.salePayload;
    const items = attempt?.logDetails?.items;
    if (!text(attempt?.cartId) || Object.hasOwn(Object.prototype, attempt.cartId)
      || entry.args.length !== 1 || attempt.saleId || attempt.status !== 'pending' || !validDate(attempt.createdAt)
      || !text(request?.operationKey) || !request.operationKey.startsWith(`pos-${attempt.cartId}-`)
      || carts.has(attempt.cartId) || keys.has(request.operationKey)
      || attempt.logDetails?.sessionUser?.userId !== entry.actor.userId
      || !identity(attempt.actor?.userId) || !record(sale) || !Number.isFinite(sale.total) || sale.total < 0
      || [sale.user_id, sale.pos_user_id].some(id => id != null && id !== attempt.actor.userId)
      || (sale.client_id != null && !identity(sale.client_id))
      || (attempt.couponUpdate != null && (!sale.client_id || String(attempt.couponUpdate.clientId) !== String(sale.client_id)))
      || !Array.isArray(request.itemsPayload) || !request.itemsPayload.length
      || !Array.isArray(items) || items.length !== request.itemsPayload.length
      || !items.every((item, index) => {
        const line = request.itemsPayload[index];
        return text(item?.title) && item.title === line?.product_title
          && Number.isFinite(line.quantity) && line.quantity > 0 && (item.quantity ?? item.qty ?? 1) === line.quantity
          && item.price === line.price;
      })
      || !record(request.stockDeltaByProduct) || !Object.values(request.stockDeltaByProduct).every(Number.isFinite)
      || !Array.isArray(request.clientPointUpdates) || !Array.isArray(attempt.logDetails.couponCodes)
      || request.clientPointUpdates.some(update => !sale.client_id || String(update?.client_id) !== String(sale.client_id))
      || entry.targets.length || entry.dedupeKey !== `offline-sale:${attempt.cartId}`) throw new Error(badFile);
    keys.add(request.operationKey);
    carts.add(attempt.cartId);
  }
}

async function getCipher(header, { password, ownerId, project }) {
  if (!text(ownerId) || !text(project)) throw new Error('Ingresá como propietario para gestionar respaldos.');
  if (!text(password) || password.trim().length < MIN_BACKUP_PASSWORD) throw new Error('Usá una clave de al menos 12 caracteres.');
  if (!globalThis.crypto?.subtle) throw new Error('Este equipo no admite respaldos cifrados.');
  const secret = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({
    name: 'PBKDF2', salt: header.subarray(magic.length, magic.length + 16), iterations: 600000, hash: 'SHA-256',
  }, secret, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const additionalData = encoder.encode(JSON.stringify(['rebu-offline-v1', project, ownerId]));
  return { key, params: { name: 'AES-GCM', iv: header.subarray(magic.length + 16), additionalData } };
}

export async function encryptOfflineBackup(entries, credentials) {
  const open = entries.filter(isOfflineActionOpen);
  if (!open.length) throw new Error('No hay pendientes para respaldar.');
  if (open.some(entry => entry.status === 'applying')) throw new Error('Esperá a que termine la confirmación en curso.');
  validateEntries(open);
  const payload = encoder.encode(JSON.stringify({ createdAt: new Date().toISOString(), entries: open }, checkData));
  if (payload.length + headerSize + 16 > MAX_OFFLINE_BACKUP_BYTES) throw new Error('El respaldo supera los 32 MB.');
  const header = crypto.getRandomValues(new Uint8Array(headerSize));
  header.set(magic);
  const { key, params } = await getCipher(header, credentials);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(params, key, payload));
  const bytes = new Uint8Array(headerSize + ciphertext.length);
  bytes.set(header);
  bytes.set(ciphertext, headerSize);
  return bytes;
}

export async function decryptOfflineBackup(bytes, credentials) {
  if (!(bytes instanceof Uint8Array) || bytes.length <= headerSize + 16 || bytes.length > MAX_OFFLINE_BACKUP_BYTES
    || !magic.every((value, i) => bytes[i] === value)) throw new Error(badFile);
  const { key, params } = await getCipher(bytes.subarray(0, headerSize), credentials);
  let decoded;
  try {
    decoded = await crypto.subtle.decrypt(params, key, bytes.subarray(headerSize));
  } catch {
    throw new Error('No se pudo abrir la copia. Revisá la clave, el archivo y la cuenta que lo creó.');
  }
  try {
    const data = JSON.parse(new TextDecoder().decode(decoded), checkData);
    if (!validDate(data?.createdAt)) throw new Error(badFile);
    validateEntries(data.entries);
    return data;
  } catch {
    throw new Error(badFile);
  }
}

// Called inside the journal's existing Web Lock. The preview and commit may
// be minutes apart. Any intervening change in either journal invalidates it.
export function previewOfflineRestore(storage, data) {
  validateEntries(data.entries);
  const original = storage.getItem(OFFLINE_ACTIONS_KEY);
  const originalPos = storage.getItem(POS_CHECKOUT_JOURNAL_KEY);
  const local = createOfflineActionQueue({ storage }).read();
  const checkouts = Object.values(createPosCheckoutJournal({ storage }).read());
  const localSales = local.filter(entry => entry.type === 'offlineSale');
  const knownSales = [...checkouts, ...localSales.map(entry => entry.args[0])];
  const knownIds = new Set(local.map(entry => entry.id));
  const knownKeys = new Set(knownSales.map(sale => sale.request.operationKey));
  const knownCarts = new Set(knownSales.map(sale => sale.cartId));
  const pendingMembers = new Set(localSales.filter(isOfflineActionOpen)
    .map(entry => entry.args[0].request.salePayload.client_id).filter(id => id != null).map(String));
  const additions = [];
  for (const entry of data.entries) {
    if (knownIds.has(entry.id)) continue;
    const sale = entry.type === 'offlineSale' ? entry.args[0] : null;
    if (sale) {
      if (knownKeys.has(sale.request.operationKey)) continue;
      if (knownCarts.has(sale.cartId)) throw new Error('Hay otro cobro con el mismo carrito. Conservá la copia y revisá el cobro en esta PC.');
      const member = sale.request.salePayload.client_id;
      if (member != null && pendingMembers.has(String(member))) {
        throw new Error('Hay otras ventas pendientes del mismo socio. Resolvelas primero para conservar el orden de puntos y cupones.');
      }
    }
    // A backup can predate a successful confirmation on another PC. Only a
    // sale can be verified safely with its original server operation key.
    additions.push({
      ...entry,
      label: OFFLINE_ACTION_CATALOG[entry.type].label,
      summary: getOfflineActionSummary(entry.type, entry.args),
      status: entry.status === 'conflict' ? 'conflict' : 'review',
      restoredFrom: data.createdAt,
    });
  }
  return {
    original, originalPos, additions, createdAt: data.createdAt,
    skipped: data.entries.length - additions.length,
    sales: additions.filter(entry => entry.type === 'offlineSale' && entry.status !== 'conflict').length,
  };
}

export function commitOfflineRestore(storage, preview) {
  if (storage.getItem(OFFLINE_ACTIONS_KEY) !== preview.original || storage.getItem(POS_CHECKOUT_JOURNAL_KEY) !== preview.originalPos) {
    throw new Error('La bandeja cambió mientras revisabas la copia. Volvé a abrir el respaldo.');
  }
  if (!preview.additions.length) return 0;
  const local = createOfflineActionQueue({ storage }).read();
  const raw = JSON.stringify({ version: 1, entries: [...local, ...preview.additions] });
  try {
    // A single setItem is atomic on quota failure. Do not patch entries in a
    // loop or touch the separate POS journal, even for verified sales.
    storage.setItem(OFFLINE_ACTIONS_KEY, raw);
    if (storage.getItem(OFFLINE_ACTIONS_KEY) !== raw) throw new Error();
  } catch {
    throw new Error('No se pudo guardar el respaldo en esta PC. Conservá el archivo y revisá el espacio disponible.');
  }
  return preview.additions.length;
}
