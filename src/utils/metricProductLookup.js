import { normalizeText as normalizeMetricText, UNCATEGORIZED_LABEL } from './salesMetricsCore.js';

const PRODUCT_LOOKUP_LIMIT = 60;
const PRODUCT_LOOKUP_SALE_PRICE_FIELDS = ['price', 'newPrice', 'new_price', 'unitPrice', 'unit_price'];
const PRODUCT_LOOKUP_COST_FIELDS = ['purchasePrice', 'purchase_price', 'cost', 'unitCost', 'unit_cost', 'costPrice', 'cost_price'];
const PRODUCT_LOOKUP_STOCK_FIELDS = ['stock', 'quantity', 'qty'];

const getFirstFiniteProductNumber = (source = {}, fields = []) => {
  for (const field of fields) {
    const rawValue = source?.[field];
    if (rawValue === undefined || rawValue === null || rawValue === '') continue;
    const value = Number(rawValue);
    if (Number.isFinite(value)) return value;
  }
  return null;
};

const getInventoryProductName = (product = {}) =>
  String(product.title || product.name || product.product_title || 'Producto sin nombre').trim();

const getInventoryProductKey = (product = {}) => {
  if (product.id !== undefined && product.id !== null) return String(product.id);
  return normalizeMetricText(getInventoryProductName(product));
};

const getInventoryProductCategories = (product = {}) => {
  const categorySource = Array.isArray(product.categories) && product.categories.length
    ? product.categories
    : Array.isArray(product.category)
      ? product.category
      : String(product.category || '').split(',');
  const categories = categorySource.map((category) => String(category || '').trim()).filter(Boolean);
  return categories.length ? categories : [UNCATEGORIZED_LABEL];
};

const getInventoryProductType = (product = {}) => (
  String(product.product_type || product.productType || '').toLowerCase() === 'weight'
    ? 'weight'
    : 'quantity'
);

export const getProductTypeLabel = (type) => (type === 'weight' ? 'Por peso' : 'Por unidad');

const getInventoryProductSnapshot = (product = {}) => {
  const categories = getInventoryProductCategories(product);
  const type = getInventoryProductType(product);
  return {
    productKey: getInventoryProductKey(product),
    name: getInventoryProductName(product),
    category: categories.join(', '),
    categories,
    type,
    typeLabel: getProductTypeLabel(type),
    salePrice: getFirstFiniteProductNumber(product, PRODUCT_LOOKUP_SALE_PRICE_FIELDS),
    purchasePrice: getFirstFiniteProductNumber(product, PRODUCT_LOOKUP_COST_FIELDS),
    stock: getFirstFiniteProductNumber(product, PRODUCT_LOOKUP_STOCK_FIELDS),
    inventoryProduct: product,
  };
};

const getMetricProductLookupKey = (row = {}) => String(row.productKey || row.key || normalizeMetricText(row.name));

const getProductLookupSearchText = (source = {}, numericOnly = false) => {
  const product = source.inventoryProduct || source;
  // Si hay una sola categoría ya forma parte del texto con su nombre completo.
  const singleCategory = typeof product.category === 'string' && product.category.trim() && !product.category.includes(',');
  const categories = source.categories || (singleCategory && !product.categories?.length
    ? [] : getInventoryProductCategories(product));
  // La mayor parte del inventario solo tiene título, código y categoría.
  // Evitar armar un arreglo de alias vacíos y normalizar Unicode en texto ASCII.
  let text = `${product.title ?? ''} ${product.barcode ?? ''} ${product.category ?? ''}`;
  if (source.name != null && source.name !== product.title) text += ' ' + source.name;
  if (product !== source && product.name != null) text += ' ' + product.name;
  if (product.product_title != null) text += ' ' + product.product_title;
  if (product.barCode != null) text += ' ' + product.barCode;
  if (product.code != null) text += ' ' + product.code;
  if (product.sku != null) text += ' ' + product.sku;
  if (product.internalCode != null) text += ' ' + product.internalCode;
  if (product.internal_code != null) text += ' ' + product.internal_code;
  if (Array.isArray(categories) && categories.length) text += ' ' + categories.join(' ');
  // En Latin-1 quitar tildes y cambiar mayúsculas no altera las secuencias
  // numéricas. Para otros alfabetos y marcas combinadas usamos el índice normal.
  if (numericOnly && !/[\u0100-\uffff]/.test(text)) return text;
  return /[\u0080-\uffff]/.test(text) ? normalizeMetricText(text) : text.trim().toLowerCase();
};

const buildInventoryLookupRow = (product) => {
  const snapshot = getInventoryProductSnapshot(product);
  return {
    ...snapshot,
    key: `inventory:${snapshot.productKey}`,
    qty: 0,
    revenue: 0,
    cost: 0,
    profit: 0,
    costStatus: 'missing',
    lookupOnly: true,
    hasSales: false,
  };
};

const productMatchesInventoryFilters = (product, filters = {}) => (
  (!filters.product || getInventoryProductKey(product) === filters.product) &&
  (!filters.category || getInventoryProductCategories(product).includes(filters.category)) &&
  (filters.productType === 'all' || getInventoryProductType(product) === filters.productType)
);

function getCatalogMaps(inventory, lookups) {
  // En los registros antiguos puede faltar el ID o venir el nombre en otro campo.
  if (lookups && inventory.every(product => product.id != null && product.title)) return lookups;
  const byId = new Map();
  const byTitle = new Map();
  for (const product of inventory) {
    const key = getInventoryProductKey(product);
    const name = normalizeMetricText(getInventoryProductName(product));
    if (key) byId.set(key, product);
    if (name) byTitle.set(name, product);
  }
  return { byId, byTitle };
}

export function createMetricCatalog(inventory, lookups) {
  const maps = getCatalogMaps(inventory, lookups);
  const texts = [];
  const entries = [];

  function findProduct(row) {
    return maps.byId.get(getMetricProductLookupKey(row)) || maps.byTitle.get(normalizeMetricText(row.name));
  }

  function saleText(row) {
    const product = findProduct(row);
    if (!product) return getProductLookupSearchText(row.name ? row : { ...row, name: 'Producto' });
    return getProductLookupSearchText({
      name: row.name || getInventoryProductName(product) || 'Producto',
      inventoryProduct: product,
    });
  }

  function soldRow(row) {
    const inventoryProduct = findProduct(row);
    const snapshot = inventoryProduct ? getInventoryProductSnapshot(inventoryProduct) : {};
    return {
      ...row,
      ...snapshot,
      key: row.key,
      productKey: getMetricProductLookupKey(row),
      name: row.name || snapshot.name || 'Producto',
      type: row.type || snapshot.type || 'quantity',
      typeLabel: snapshot.typeLabel || getProductTypeLabel(row.type),
      lookupOnly: false,
      hasSales: true,
    };
  }

  // Solo las coincidencias necesitan nombre y clave para ordenar y quitar duplicados.
  function entry(i) {
    if (entries[i]) return entries[i];
    const source = inventory[i];
    const name = getInventoryProductName(source);
    entries[i] = {
      source, name, normalizedName: normalizeMetricText(name),
      productKey: getInventoryProductKey(source), revenue: 0,
    };
    return entries[i];
  }

  return {
    soldRow,
    saleText,
    entry,
    length: inventory.length,
    text(i, numericOnly = false) {
      if (texts[i] !== undefined) return texts[i];
      const value = getProductLookupSearchText(inventory[i], numericOnly);
      if (!numericOnly) texts[i] = value;
      return value;
    },
  };
}

const matches = (text, terms) => terms.length === 1
  ? text.includes(terms[0])
  : terms.every(term => text.includes(term));
const byRevenueAndName = (a, b) =>
  ((b.revenue || 0) - (a.revenue || 0)) || String(a.name).localeCompare(String(b.name));

// useMetricsData entrega allProductStats en orden descendente de ingresos.
export function createMetricProductLookup(catalog, sales) {
  const texts = [];
  const sold = [];
  const saleText = i => texts[i] ??= catalog.saleText(sales[i]);
  let cursor = 0;

  function search(terms, filters) {
    const rows = [];
    let cutoff = 0;
    for (let i = 0; i < sales.length; i++) {
      if (cutoff && sales[i].revenue < cutoff) break;
      if (!matches(saleText(i), terms)) continue;
      const entry = sold[i] ??= catalog.soldRow(sales[i]);
      rows.push(entry);
      // Los artículos sin ventas tienen ingreso cero. Con 60 ventas positivas
      // solo faltan los empates del último puesto, que se ordenan por nombre.
      if (rows.length === PRODUCT_LOOKUP_LIMIT && entry.revenue > 0) cutoff = entry.revenue;
    }

    if (!cutoff) {
      // Solo las ventas que coinciden desplazan una fila del inventario.
      const seenKeys = new Set();
      const seenNames = new Set();
      for (const entry of rows) {
        if (entry.productKey) seenKeys.add(entry.productKey);
        const name = normalizeMetricText(entry.name);
        if (name) seenNames.add(name);
      }
      // Al pegar o escanear un código antes de terminar el índice, consultar
      // los campos originales. Los prefijos cortos sí preparan las teclas siguientes.
      const numericCode = terms.length === 1 && /^\d{6,}$/.test(terms[0]);
      for (let i = 0; i < catalog.length; i++) {
        if (!matches(catalog.text(i, numericCode), terms)) continue;
        const entry = catalog.entry(i);
        if (seenKeys.has(entry.productKey) || seenNames.has(entry.normalizedName)) continue;
        if (productMatchesInventoryFilters(entry.source, filters)) rows.push(entry);
      }
    }

    return rows.sort(byRevenueAndName)
      .slice(0, PRODUCT_LOOKUP_LIMIT)
      .map(row => row.hasSales ? row : buildInventoryLookupRow(row.source));
  }

  // Las consultas pueden usar inmediatamente el mismo índice aunque esté a
  // medio preparar. Las entradas que faltan se calculan solo cuando se leen.
  function prepareBatch() {
    const size = sales.length + catalog.length;
    const end = Math.min(cursor + 64, size);
    while (cursor < end) {
      if (cursor < sales.length) saleText(cursor);
      else catalog.text(cursor - sales.length);
      cursor++;
    }
    return cursor < size;
  }

  return { search, prepareBatch };
}

// Después de pintar, ceder el hilo entre tandas para no trabar la navegación.
// Si el navegador no ofrece tiempo libre la búsqueda sigue funcionando a demanda.
export function prepareMetricProductLookup(lookup, host = window) {
  if (!host.requestIdleCallback) return;
  let idleId;
  const run = (deadline) => {
    const end = host.performance.now() + 4;
    while (deadline.timeRemaining() > 1 && host.performance.now() < end) {
      if (!lookup.prepareBatch()) return;
    }
    idleId = host.requestIdleCallback(run);
  };
  const frameId = host.requestAnimationFrame(() => {
    idleId = host.requestIdleCallback(run);
  });
  return () => {
    host.cancelAnimationFrame(frameId);
    if (idleId !== undefined) host.cancelIdleCallback(idleId);
  };
}
