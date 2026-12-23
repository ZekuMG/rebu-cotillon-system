import { useMemo } from 'react';
import { indexProducts, searchProducts, sortCatalog } from '../utils/productSearch';
import { getProductActiveState } from '../utils/productLifecycle';

const EMPTY = [];
const byInventory = new WeakMap();
const sharedIndexes = new WeakMap();

// Caja e Inventario comparten la grilla inicial. Una nueva versión del
// inventario obtiene su propio orden e índice, sin retener la versión anterior.
export function getActiveProductsByTitle(inventory) {
  if (!Array.isArray(inventory)) return EMPTY;
  if (!byInventory.has(inventory)) {
    const products = sortCatalog(inventory.filter(getProductActiveState), 'title-asc');
    byInventory.set(inventory, products);
    sharedIndexes.set(products, indexProducts(products));
  }
  return byInventory.get(inventory);
}

export default function useProductSearch(inventory, query, options = {}) {
  const products = inventory ?? EMPTY;
  const { includeId, includeBarcode, includeCode } = options;
  const index = useMemo(
    () => {
      if (includeId !== false && includeBarcode !== false && !includeCode && sharedIndexes.has(products)) {
        return sharedIndexes.get(products);
      }
      return indexProducts(products, { includeId, includeBarcode, includeCode });
    },
    [products, includeId, includeBarcode, includeCode],
  );
  return useMemo(() => searchProducts(products, index, query), [products, index, query]);
}
