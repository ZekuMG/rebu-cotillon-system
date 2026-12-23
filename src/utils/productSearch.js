import { getSearchTerms, normalizeSearchText } from './searchText.js';

export function indexProducts(products, { includeId = true, includeBarcode = true, includeCode = false } = {}) {
  return products.map(product => normalizeSearchText([
    product.title,
    includeId ? product.id : null,
    includeBarcode ? product.barcode : null,
    includeCode ? product.code : null,
  ].join(' ')));
}

export function searchProducts(products, index, query) {
  const words = getSearchTerms(query);
  if (!words.length) return products;
  // Los códigos y las palabras sueltas no necesitan recorrer términos por fila.
  if (words.length === 1) {
    const word = words[0];
    return products.filter((_, i) => index[i].includes(word));
  }
  return products.filter((_, i) => words.every(word => index[i].includes(word)));
}

export function matchesProductCategory(product, category) {
  return category === 'Todas' || (Array.isArray(product.categories)
    ? product.categories.includes(category)
    : product.category === category);
}

// Las ofertas necesitan también las categorías vacías, en el orden configurado.
export function groupProductsByCategory(products, categories, include) {
  const groups = new Map((categories || []).map(category => [category, []]));
  for (const product of products || []) {
    if (include && !include(product)) continue;
    const names = Array.isArray(product.categories) ? new Set(product.categories) : [product.category];
    for (const name of names) groups.get(name)?.push(product);
  }
  return Object.fromEntries(groups);
}

export function sortCatalog(products, sortBy) {
  return [...products].sort((a, b) => {
    switch (sortBy) {
      case 'recent':
        return (b.created_at ? new Date(b.created_at).getTime() : 0) - (a.created_at ? new Date(a.created_at).getTime() : 0);
      case 'price-desc':
        return (Number(b.price) || 0) - (Number(a.price) || 0);
      case 'price-asc':
        return (Number(a.price) || 0) - (Number(b.price) || 0);
      case 'stock-desc':
        return (Number(b.stock) || 0) - (Number(a.stock) || 0);
      case 'stock-asc':
        return (Number(a.stock) || 0) - (Number(b.stock) || 0);
      default:
        return (a.title || '').localeCompare(b.title || '');
    }
  });
}
