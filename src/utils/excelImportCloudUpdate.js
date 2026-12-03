import { getProductActiveState, getProductSupplierLinks, productHasExcelImportApplication } from './productLifecycle.js';
import { normalizeStoredProductPurchaseCost } from './finalPurchaseCost.js';

const stableJson = (value) => JSON.stringify(value, (_key, item) => (
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item
));

const reviewedValue = (product, column) => {
  if (column === 'supplier_links') return stableJson(getProductSupplierLinks(product));
  if (column === 'purchasePrice') return normalizeStoredProductPurchaseCost(product.purchasePrice ?? product.purchase_price, product.product_type);
  if (column === 'barcode') return product.barcode || null;
  if (column === 'is_active') return getProductActiveState(product);
  return Number(product[column] || 0);
};

const conflictError = () => Object.assign(
  new Error('El producto cambio en la nube despues de revisarlo. Actualiza y volve a confirmar los cambios.'),
  { code: 'REBU_IMPORT_CONFLICT' },
);

// Quantity and import identity must commit in the same PATCH. Conditions on the
// reviewed values prevent a sale or another PC's edit from being overwritten.
export const updateReviewedProduct = async ({ client, product, payload, applications = [], selectColumns = '*', requireImportIdentity = false }) => {
  const signatures = applications.map((application) => String(application.signature || '').trim()).filter(Boolean);
  if (requireImportIdentity && payload.stock !== undefined && signatures.length === 0) {
    throw new Error('Volve a cargar el Excel antes de sumar stock: falta identificar la fila.');
  }
  const wasApplied = (record) => signatures.length > 0
    && signatures.every((signature) => productHasExcelImportApplication(record, signature));
  const matchesRequested = (record) => record && Object.keys(payload).every((column) => (
    reviewedValue(record, column) === reviewedValue({ ...payload, product_type: product.product_type }, column)
  ));
  const readConfirmed = async () => {
    const { data, error } = await client.from('products').select(selectColumns).eq('id', product.id)
      .single().abortSignal(AbortSignal.timeout(15000));
    if (error) throw error;
    return data;
  };
  if (signatures.some((signature) => !productHasExcelImportApplication({ supplier_links: payload.supplier_links }, signature))) {
    throw new Error('La importacion no contiene su confirmacion. No se modifico el producto.');
  }
  const latest = await readConfirmed();
  if (!latest) throw conflictError();
  if (wasApplied(latest)) return latest;
  if (!requireImportIdentity && matchesRequested(latest)) return latest;

  const expected = {
    stock: latest.stock,
    purchasePrice: latest.purchasePrice,
    price: latest.price,
    barcode: latest.barcode || null,
    supplier_links: latest.supplier_links ?? null,
    is_active: latest.is_active,
  };
  let query = client.from('products').update(payload).eq('id', product.id);
  for (const column of Object.keys(expected)) {
    if (!(column in payload)) continue;
    if (reviewedValue(product, column) !== reviewedValue(latest, column)) throw conflictError();
    const value = expected[column];
    query = value === null || value === undefined
      ? query.is(column, null)
      : query.eq(column, typeof value === 'object' ? JSON.stringify(value) : value);
  }
  try {
    const { data, error } = await query.select(selectColumns).single().abortSignal(AbortSignal.timeout(15000));
    if (error) throw error;
    if (!data) throw conflictError();
    return data;
  } catch (error) {
    // Never retry a write whose response was lost. A committed identity proves
    // that both the metadata and stock succeeded, even if a later sale ran.
    const latest = await readConfirmed().catch(() => null);
    if (wasApplied(latest)) return latest;
    if (!requireImportIdentity && matchesRequested(latest)) return latest;
    if (error.code === 'PGRST116') throw conflictError();
    if (!latest && !error.code) {
      throw Object.assign(new Error('No se pudo confirmar el guardado. Actualiza desde la nube antes de volver a guardar.'), {
        code: 'REBU_IMPORT_UNCONFIRMED', cause: error,
      });
    }
    throw error;
  }
};

export const updateExcelImportProduct = (options) => updateReviewedProduct({ ...options, requireImportIdentity: true });
