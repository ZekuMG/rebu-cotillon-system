import { normalizeStoredProductPurchaseCost } from './finalPurchaseCost.js';

export const canApplyExcelImportRow = ({
  applied = false,
  hasProduct = false,
  hasBlockingErrors = false,
  hasApplicableChanges = false,
} = {}) => (
  !applied
  && hasProduct
  && !hasBlockingErrors
  && hasApplicableChanges
);

export const runExcelImportBatch = async (
  items = [],
  worker,
  { concurrency = 4 } = {},
) => {
  if (!Array.isArray(items) || items.length === 0) {
    return { succeeded: [], failed: [] };
  }
  if (typeof worker !== 'function') {
    throw new TypeError('La operacion del lote debe ser una funcion.');
  }

  const safeConcurrency = Math.max(1, Math.min(Math.trunc(Number(concurrency) || 1), items.length));
  const results = new Array(items.length);
  let nextIndex = 0;

  const runWorker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = {
          status: 'fulfilled',
          item: items[index],
          value: await worker(items[index], index),
        };
      } catch (error) {
        results[index] = {
          status: 'rejected',
          item: items[index],
          error,
        };
      }
    }
  };

  await Promise.all(Array.from({ length: safeConcurrency }, () => runWorker()));

  return {
    succeeded: results
      .filter((result) => result.status === 'fulfilled')
      .map((result) => result.value),
    failed: results
      .filter((result) => result.status === 'rejected')
      .map((result) => ({ item: result.item, error: result.error })),
  };
};

const undoValuesEqual = (left, right) => {
  if (typeof left === 'number' || typeof right === 'number') {
    return Number(left || 0) === Number(right || 0);
  }
  if (left && typeof left === 'object' && right && typeof right === 'object') {
    return JSON.stringify(left) === JSON.stringify(right);
  }
  return (left ?? null) === (right ?? null);
};

const UNDO_FIELD_LABELS = {
  stock: 'stock',
  purchasePrice: 'costo',
  price: 'precio de venta',
  barcode: 'codigo de barras',
  supplierLinks: 'vinculo con Excel',
  isActive: 'estado del producto',
};

export const getExcelImportUndoConflicts = ({ current = {}, before = {}, after = {} } = {}) => (
  Object.keys(UNDO_FIELD_LABELS).filter((field) => (
    !undoValuesEqual(before[field], after[field])
    && !undoValuesEqual(current[field], after[field])
  )).map((field) => UNDO_FIELD_LABELS[field])
);

// Undo only the fields the import actually changed. Restoring an entire product
// also overwrites later sales, price edits and barcode corrections on other PCs.
export const buildExcelImportUndoPayload = ({ before = {}, after = {}, productType = 'quantity' } = {}) => {
  const columns = { supplierLinks: 'supplier_links', isActive: 'is_active' };
  const values = {
    stock: Number(before.stock || 0),
    purchasePrice: normalizeStoredProductPurchaseCost(before.purchasePrice ?? before.cost ?? 0, productType),
    price: Number(before.price || 0),
    barcode: before.barcode || null,
    supplierLinks: before.supplierLinks,
    isActive: before.isActive === undefined ? undefined : before.isActive !== false,
  };
  return Object.fromEntries(Object.keys(UNDO_FIELD_LABELS)
    .filter((field) => !undoValuesEqual(before[field], after[field]) && values[field] !== undefined)
    .map((field) => [columns[field] || field, values[field]]));
};

export const mergeExcelImportProductResult = (
  product = {},
  predictedAfter = {},
  actualAfter = null,
) => ({
  ...product,
  stock: actualAfter?.stock ?? predictedAfter.stock ?? product.stock,
  purchasePrice: actualAfter?.purchasePrice ?? predictedAfter.cost ?? product.purchasePrice,
  price: actualAfter?.price ?? predictedAfter.price ?? product.price,
  barcode: actualAfter?.barcode ?? predictedAfter.barcode ?? product.barcode,
  ...(actualAfter?.supplierLinks
    ? {
        supplierLinks: actualAfter.supplierLinks,
        supplier_links: actualAfter.supplierLinks,
      }
    : {}),
  ...(actualAfter?.isActive !== undefined
    ? {
        isActive: actualAfter.isActive,
        is_active: actualAfter.isActive,
      }
    : {}),
});
