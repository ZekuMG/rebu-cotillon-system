import { mergeCloudRecordsById } from './cloudLoadControl.js';
import { getProductActiveState } from './productLifecycle.js';
import { extractSchemaMissingColumn, getSchemaMissingColumnName } from './supabaseSchemaFallback.js';

// Stay below the URL length limit for PostgREST's id=in.(...) filter.
const DETAIL_BATCH_SIZE = 80;
const byTitle = new Intl.Collator('es', { sensitivity: 'base' });
const byId = (rows) => new Map(rows.map((row) => [String(row.id), row]));
const hasDistinctIds = (rows) => Array.isArray(rows)
  && rows.every((row) => row?.id != null && String(row.id) !== '')
  && byId(rows).size === rows.length;
const isComplete = ({ data, count }) => hasDistinctIds(data)
  && (!Number.isInteger(count) || data.length === count);

// Compare the original strings. Date.parse alone would discard the microseconds
// from PostgreSQL. Barcode strings must also retain their leading zeroes.
const matchesIndex = (row, indexRow) => row && getProductActiveState(row)
  && row.updated_at === indexRow.updated_at
  && String(row.barcode ?? '') === String(indexRow.barcode ?? '');

export const loadProductCatalog = async ({
  inventory, fetchIndex, fetchChanged, fetchFull, signal,
}) => {
  const full = async () => {
    signal?.throwIfAborted();
    const result = await fetchFull();
    if (!result.error && !isComplete(result)) {
      return { data: null, syncMode: 'full', error: new Error('La lista de productos está incompleta o contiene identificadores repetidos.') };
    }
    return { ...result, syncMode: 'full' };
  };
  if (!inventory?.length || !hasDistinctIds(inventory)) return full();

  // An updated_at cutoff cannot detect physical deletes, rows hidden by an
  // active-only policy or a hole in the local cache. Check all *keys* instead.
  const index = await fetchIndex();
  if (index.error) {
    if (getSchemaMissingColumnName(extractSchemaMissingColumn(index.error)) === 'is_active') return full();
    return { ...index, syncMode: 'incremental' };
  }
  if (!index.data?.length || !isComplete(index)
    || index.data.some((row) => !Number.isFinite(Date.parse(row.updated_at)) || !Object.hasOwn(row, 'barcode'))) {
    return full();
  }

  const local = byId(inventory);
  const active = byId(index.data);
  const changed = index.data.filter((row) => {
    const product = local.get(String(row.id));
    return !matchesIndex(product, row) || !product.title || product.price == null || product.stock == null;
  });
  if (changed.length === index.data.length) return full();

  const data = [];
  for (let start = 0; start < changed.length; start += DETAIL_BATCH_SIZE) {
    signal?.throwIfAborted();
    const ids = changed.slice(start, start + DETAIL_BATCH_SIZE).map((row) => row.id);
    const result = await fetchChanged(ids);
    if (result.error) return { ...result, syncMode: 'incremental' };
    // Never publish a truncated batch or apply a version that changed after
    // reading the index. Rebuild from the authoritative list instead.
    if (!hasDistinctIds(result.data) || result.data.length !== ids.length) return full();
    const batch = byId(result.data);
    if (ids.some((id) => !matchesIndex(batch.get(String(id)), active.get(String(id))))) return full();
    data.push(...result.data);
  }
  return { data, activeIds: new Set(active.keys()), error: null, syncMode: 'incremental' };
};

export const reconcileProductCatalog = (inventory, products, activeIds) =>
  mergeCloudRecordsById(activeIds ? inventory : [], products, {
    keepRecord: (product) => getProductActiveState(product) && (!activeIds || activeIds.has(String(product.id))),
    compareRecords: (left, right) =>
      byTitle.compare(left.title || '', right.title || '')
      || String(left.id).localeCompare(String(right.id)),
  });
