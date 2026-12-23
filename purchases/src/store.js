const NAME = 'rebu-compras-v1';
let connection;
async function database() {
  if (!connection) connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('cache');
      request.result.createObjectStore('outbox', { keyPath: 'key' });
    };
    request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); connection = null; }; resolve(request.result); };
    request.onerror = () => { connection = null; reject(new Error('No pudimos abrir el almacenamiento del celular.')); };
    request.onblocked = () => { connection = null; reject(new Error('Cerrá las otras pestañas de Rebu Compras y volvé a intentar.')); };
  });
  return connection;
}
async function transact(store, mode, callback) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = callback(tx.objectStore(store));
    let value;
    request.onsuccess = () => { value = request.result; };
    tx.oncomplete = () => resolve(value);
    tx.onerror = tx.onabort = () => reject(new Error('No se pudo guardar en el celular. Liberá espacio antes de continuar.'));
  });
}
// Some WebKit environments reject IndexedDB Blob values before the transaction
// commits. Store their bytes directly, and keep the Blob API at the boundaries.
async function encodeBinary(value) {
  return value instanceof Blob ? { rebu_blob_v1: true, type: value.type, bytes: await value.arrayBuffer() } : value;
}
function decodeBinary(value) {
  return value?.rebu_blob_v1 && value.bytes instanceof ArrayBuffer ? new Blob([value.bytes], { type: value.type }) : value;
}
export const readCache = async (uid, key) => decodeBinary(await transact('cache', 'readonly', (s) => s.get(`${uid}:${key}`)));
export const writeCache = async (uid, key, value) => {
  const encoded = await encodeBinary(value);
  return transact('cache', 'readwrite', (s) => s.put(encoded, `${uid}:${key}`));
};
export async function enqueue(uid, operation, replaceId = null) {
  const encoded = { ...operation, photo: await encodeBinary(operation.photo) };
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['cache', 'outbox'], 'readwrite');
    const outbox = tx.objectStore('outbox');
    const cache = tx.objectStore('cache');
    const key = `${uid}:${operation.id}`;
    const previous = outbox.get(key);
    previous.onsuccess = () => {
      if (previous.result?.sequence) outbox.put({ ...encoded, uid, key, sequence: previous.result.sequence });
      else {
        const counter = cache.get(`${uid}:sequence`);
        counter.onsuccess = () => {
          const sequence = (counter.result || 0) + 1;
          cache.put(sequence, `${uid}:sequence`);
          outbox.put({ ...encoded, uid, key, sequence });
        };
      }
      // Both changes belong to this transaction: a failed write cannot delete
      // the original recovery record or leave a replacement without its data.
      if (replaceId && replaceId !== operation.id) outbox.delete(`${uid}:${replaceId}`);
    };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(new Error('No se pudo guardar el cambio en el celular. Liberá espacio antes de continuar.'));
  });
}
export const removeOperation = (uid, id) => transact('outbox', 'readwrite', (s) => s.delete(`${uid}:${id}`));
export async function listOperations(uid) {
  const all = await transact('outbox', 'readonly', (s) => s.getAll());
  return all.filter((op) => op.uid === uid).sort((a, b) => a.sequence - b.sequence || a.created_at - b.created_at)
    .map((op) => ({ ...op, photo: decodeBinary(op.photo) }));
}
