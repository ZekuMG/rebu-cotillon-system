import React, { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Download,
  FileText,
  Image as ImageIcon,
  Package,
  Search,
  Square,
  Tags,
} from 'lucide-react';
import { FancyPrice } from './FancyPrice';
import useIncrementalFeed from '../hooks/useIncrementalFeed';
import { getProductImageUrl } from '../utils/productImages';
import { getSearchTerms, normalizeSearchText } from '../utils/searchText';

const WHATSAPP_CATALOG_COLUMNS = [
  'id',
  'sku',
  'nombre',
  'descripcion',
  'precio',
  'moneda',
  'categoria',
  'categorias',
  'disponibilidad',
  'stock',
  'tipo_venta',
  'imagen_url',
];
const CATALOG_VISIBLE_BATCH_SIZE = 120;

const csvEscape = (value) => {
  const text = String(value ?? '');
  if (/[",\n\r;]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
};

const slugifyFilePart = (value) => {
  const slug = normalizeSearchText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'sin-categoria';
};

const getProductCategories = (product = {}) => {
  if (Array.isArray(product.categories) && product.categories.length > 0) {
    return product.categories.map((category) => String(category || '').trim()).filter(Boolean);
  }

  return String(product.category || '')
    .split(',')
    .map((category) => category.trim())
    .filter(Boolean);
};

const getProductSku = (product = {}) =>
  String(product.barcode || product.code || product.sku || product.id || '').trim();

const getCatalogPrice = (product = {}) => {
  const rawPrice = Number(product.price || 0);
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) return 0;
  return product.product_type === 'weight' ? Math.round(rawPrice * 1000) : rawPrice;
};

const isProductActiveForCatalog = (product = {}) => {
  if (product.isDeleted || product.deleted || product.deleted_at) return false;
  if (product.active === false || product.is_active === false) return false;
  if (String(product.status || '').toLowerCase() === 'deleted') return false;
  return true;
};

const buildCatalogDescription = (product = {}, categories = []) => {
  const base = String(product.description || product.details || '').trim();
  const typeText = product.product_type === 'weight' ? 'Venta por peso. Precio publicado por kg.' : 'Venta por unidad.';
  const categoryText = categories.length > 0 ? `Categoria: ${categories[0]}.` : '';
  return [base, typeText, categoryText].filter(Boolean).join(' ');
};

const getCatalogIssues = (product = {}) => {
  const categories = getProductCategories(product);
  const imageUrl = getProductImageUrl(product, { preferOriginal: true });
  const price = getCatalogPrice(product);
  const stock = Number(product.stock || 0);
  const title = String(product.title || '').trim();
  const issues = [];

  if (!title) issues.push('Sin nombre');
  if (title.length > 80) issues.push('Nombre largo');
  if (!imageUrl) issues.push('Sin foto');
  if (price <= 0) issues.push('Sin precio');
  if (categories.length === 0) issues.push('Sin categoria');
  if (stock <= 0) issues.push('Sin stock');

  return issues;
};

const buildCatalogRow = (product = {}) => {
  const categories = getProductCategories(product);
  const primaryCategory = categories[0] || 'Sin categoria';
  const price = getCatalogPrice(product);
  const stock = Number(product.stock || 0);
  const imageUrl = getProductImageUrl(product, { preferOriginal: true });

  return {
    id: product.id,
    sku: getProductSku(product),
    nombre: String(product.title || '').trim(),
    descripcion: buildCatalogDescription(product, categories),
    precio: price,
    moneda: 'ARS',
    categoria: primaryCategory,
    categorias: categories.join(' | '),
    disponibilidad: stock > 0 ? 'in stock' : 'out of stock',
    stock,
    tipo_venta: product.product_type === 'weight' ? 'por kg' : 'por unidad',
    imagen_url: imageUrl,
  };
};

const downloadCsv = (fileName, rows) => {
  const header = WHATSAPP_CATALOG_COLUMNS.join(',');
  const body = rows
    .map((row) => WHATSAPP_CATALOG_COLUMNS.map((column) => csvEscape(row[column])).join(','))
    .join('\n');
  const csv = `${header}\n${body}`;
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

const CatalogProductRow = React.memo(function CatalogProductRow({ product, isSelected, toggleProduct }) {
  return (
    <tr
      className={`h-14 border-b border-slate-100 transition-colors last:border-b-0 ${
        isSelected ? 'bg-emerald-50/60' : 'hover:bg-slate-50'
      }`}
    >
      <td className="p-0 text-center align-middle">
        <button
          type="button"
          onClick={() => toggleProduct(product.id)}
          aria-label={`Seleccionar ${product.title || 'producto sin nombre'}`}
          aria-pressed={isSelected}
          className={`transition-colors ${isSelected ? 'text-emerald-600' : 'text-slate-300 hover:text-slate-500'}`}
        >
          {isSelected ? <CheckSquare size={14} /> : <Square size={14} />}
        </button>
      </td>
      <td className="p-0 align-middle">
        <div className="flex h-14 items-center px-2">
          {product.catalogImageUrl ? (
            <img
              src={product.catalogImageUrl}
              alt={product.title}
              loading="lazy"
              decoding="async"
              fetchpriority="low"
              className="h-10 w-10 rounded-md border border-slate-200 object-cover"
            />
          ) : (
            <span className="flex h-10 w-10 items-center justify-center rounded-md border border-dashed border-slate-200 bg-slate-50 text-slate-300">
              <ImageIcon size={14} />
            </span>
          )}
        </div>
      </td>
      <td className="min-w-0 p-0 align-middle">
        <div className="flex min-h-14 min-w-0 flex-col justify-center gap-0.5 px-2 py-1">
          <p className="line-clamp-2 break-words text-xs font-black leading-tight text-slate-900" title={product.title}>
            {product.title || 'Sin nombre'}
          </p>
          <p className="truncate text-[10px] font-bold text-slate-500" title={String(getProductSku(product) || '')}>
            SKU {getProductSku(product) || '-'} · {product.product_type === 'weight' ? 'Por kg' : 'Por unidad'}
          </p>
        </div>
      </td>
      <td className="p-0 align-middle">
        <div className="px-2">
          <p className="line-clamp-2 break-words text-xs font-black leading-tight text-slate-700" title={product.catalogCategories.join(', ')}>
            {product.catalogPrimaryCategory}
          </p>
        </div>
      </td>
      <td className="p-0 text-right align-middle">
        <div className="px-2 text-xs font-black tabular-nums text-slate-900">
          <FancyPrice amount={product.catalogPrice} />
        </div>
      </td>
      <td className="p-0 text-center align-middle">
        <span className={`break-words text-xs font-black tabular-nums ${
          Number(product.stock || 0) > 0
            ? 'text-emerald-700'
            : 'text-rose-700'
        }`}>
          {Number(product.stock || 0)}{product.product_type === 'weight' ? 'g' : 'u'}
        </span>
      </td>
      <td className="p-0 align-middle">
        <div className="flex items-center gap-1 px-2 py-1 text-[11px] font-bold leading-snug">
          {product.catalogReady ? (
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <CheckCircle2 size={13} />
              Listo
            </span>
          ) : (
            <span className="inline-flex items-start gap-1 text-amber-700">
              <AlertTriangle size={13} className="mt-px shrink-0" />
              {product.catalogIssues.join(' · ')}
            </span>
          )}
        </div>
      </td>
    </tr>
  );
});

export default function WhatsAppCatalogExportView({ inventory = [], categories = [] }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todas');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState([]);

  const catalogProducts = useMemo(() =>
    (inventory || [])
      .filter(isProductActiveForCatalog)
      .map((product) => {
        const productCategories = getProductCategories(product);
        const issues = getCatalogIssues(product);
        return {
          ...product,
          catalogSearchText: normalizeSearchText([
            product.title, product.barcode, product.code, product.sku, productCategories.join(' '),
          ].filter(Boolean).join(' ')),
          catalogCategories: productCategories,
          catalogPrimaryCategory: productCategories[0] || 'Sin categoria',
          catalogIssues: issues,
          catalogReady: issues.length === 0,
          catalogImageUrl: getProductImageUrl(product, { preferOriginal: true }),
          catalogPrice: getCatalogPrice(product),
        };
      }),
  [inventory]);

  const availableCategories = useMemo(() => {
    const values = new Set(categories || []);
    catalogProducts.forEach((product) => {
      product.catalogCategories.forEach((category) => values.add(category));
    });
    return [...values].filter(Boolean).sort((a, b) => String(a).localeCompare(String(b)));
  }, [catalogProducts, categories]);

  const eligibleProducts = useMemo(() => {
    return catalogProducts.filter((product) => {
      const matchesCategory =
        selectedCategory === 'Todas' ||
        product.catalogCategories.includes(selectedCategory) ||
        (selectedCategory === 'Sin categoria' && product.catalogCategories.length === 0);
      if (!matchesCategory) return false;

      if (statusFilter === 'ready' && !product.catalogReady) return false;
      if (statusFilter === 'review' && product.catalogReady) return false;
      if (statusFilter === 'no_photo' && product.catalogImageUrl) return false;
      if (statusFilter === 'no_stock' && Number(product.stock || 0) > 0) return false;

      return true;
    });
  }, [catalogProducts, selectedCategory, statusFilter]);

  const filteredProducts = useMemo(() => {
    const words = getSearchTerms(searchTerm);
    if (!words.length) return eligibleProducts;
    return eligibleProducts.filter((product) => words.every((word) => product.catalogSearchText.includes(word)));
  }, [eligibleProducts, searchTerm]);

  const selectedIdsSet = useMemo(() => new Set(selectedIds.map(String)), [selectedIds]);
  const { visibleItems: visibleProducts, handleScroll, scrollRef } = useIncrementalFeed(filteredProducts, {
    batchSize: CATALOG_VISIBLE_BATCH_SIZE,
    threshold: 180,
    resetKey: `${selectedCategory}|${statusFilter}|${searchTerm}`,
  });

  const selectedProducts = useMemo(
    () => catalogProducts.filter((product) => selectedIdsSet.has(String(product.id))),
    [catalogProducts, selectedIdsSet]
  );

  const catalogStats = useMemo(() => {
    let readyCount = 0;
    let noPhotoCount = 0;
    let noStockCount = 0;

    catalogProducts.forEach((product) => {
      if (product.catalogReady) readyCount += 1;
      if (!product.catalogImageUrl) noPhotoCount += 1;
      if (Number(product.stock || 0) <= 0) noStockCount += 1;
    });

    return {
      readyCount,
      noPhotoCount,
      noStockCount,
      reviewCount: catalogProducts.length - readyCount,
    };
  }, [catalogProducts]);

  const allVisibleSelected =
    visibleProducts.length > 0 &&
    visibleProducts.every((product) => selectedIdsSet.has(String(product.id)));

  const toggleProduct = useCallback((productId) => {
    setSelectedIds((current) => {
      const productKey = String(productId);
      const exists = current.some((id) => String(id) === productKey);
      return exists ? current.filter((id) => String(id) !== productKey) : [...current, productId];
    });
  }, []);

  const toggleVisibleProducts = () => {
    const visibleIds = visibleProducts.map((product) => product.id);
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds.map(String));
      setSelectedIds((current) => current.filter((id) => !visibleSet.has(String(id))));
      return;
    }

    setSelectedIds((current) => {
      const next = new Map(current.map((id) => [String(id), id]));
      visibleIds.forEach((id) => next.set(String(id), id));
      return [...next.values()];
    });
  };

  const selectReadyVisible = () => {
    const readyVisibleIds = visibleProducts
      .filter((product) => product.catalogReady)
      .map((product) => product.id);
    setSelectedIds((current) => {
      const next = new Map(current.map((id) => [String(id), id]));
      readyVisibleIds.forEach((id) => next.set(String(id), id));
      return [...next.values()];
    });
  };

  const handleExportSelected = () => {
    if (selectedProducts.length === 0) return;
    downloadCsv('rebu-whatsapp-catalogo.csv', selectedProducts.map(buildCatalogRow));
  };

  const handleExportByCategory = () => {
    if (selectedProducts.length === 0) return;
    const groups = selectedProducts.reduce((acc, product) => {
      const category = getProductCategories(product)[0] || 'Sin categoria';
      if (!acc[category]) acc[category] = [];
      acc[category].push(buildCatalogRow(product));
      return acc;
    }, {});

    Object.entries(groups).forEach(([category, rows]) => {
      downloadCsv(`rebu-whatsapp-${slugifyFilePart(category)}.csv`, rows);
    });
  };

  const statusOptions = [
    { value: 'all', label: 'Todos', count: catalogProducts.length },
    { value: 'ready', label: 'Listos', count: catalogStats.readyCount },
    { value: 'review', label: 'Revisar', count: catalogStats.reviewCount },
    { value: 'no_photo', label: 'Sin foto', count: catalogStats.noPhotoCount },
    { value: 'no_stock', label: 'Sin stock', count: catalogStats.noStockCount },
  ];

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <aside className="flex w-[300px] shrink-0 flex-col border-r border-slate-200 bg-slate-50/80">
        <div className="h-1 shrink-0 bg-emerald-500" />
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5 custom-scrollbar">
          <section className="rounded-lg border border-slate-200 bg-white p-2.5">
            <h2 className="mb-1.5 text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Filtros</h2>
            <div className="relative mb-2">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
              <input
                type="text"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder="Buscar producto..."
                aria-label="Buscar producto"
                className="w-full rounded-md border border-slate-200 bg-slate-50 py-2 pl-8 pr-3 text-xs font-bold text-slate-800 outline-none transition-all focus:border-emerald-400 focus:bg-white focus:ring-2 focus:ring-emerald-100"
              />
            </div>
            <select
              value={selectedCategory}
              aria-label="Categoría"
              onChange={(event) => setSelectedCategory(event.target.value)}
              className="mb-2 w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-2 text-xs font-bold text-slate-800 outline-none transition-all focus:border-emerald-400 focus:bg-white focus:ring-2 focus:ring-emerald-100"
            >
              <option value="Todas">Todas las categorías</option>
              <option value="Sin categoria">Sin categoría</option>
              {availableCategories.map((category) => (
                <option key={category} value={category}>{category}</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-1.5">
              {statusOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setStatusFilter(option.value)}
                  aria-pressed={statusFilter === option.value}
                  className={`flex min-h-[34px] items-center justify-between gap-1 rounded-md border px-2 text-left text-[11px] font-black transition-colors ${
                    statusFilter === option.value
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-white'
                  }`}
                >
                  <span>{option.label}</span>
                  <span className="tabular-nums">{option.count}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-2.5">
            <p className="mb-1.5 text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Selección</p>
            <button
              type="button"
              onClick={toggleVisibleProducts}
              disabled={filteredProducts.length === 0}
              className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-black text-slate-700 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-45"
            >
              {allVisibleSelected ? <CheckSquare size={14} /> : <Square size={14} />}
              {allVisibleSelected ? 'Quitar visibles' : 'Seleccionar visibles'}
            </button>
            <button
              type="button"
              onClick={selectReadyVisible}
              disabled={visibleProducts.every((product) => !product.catalogReady)}
              className="flex w-full items-center justify-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-black text-emerald-700 transition-colors hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <CheckCircle2 size={14} />
              Sumar listos visibles
            </button>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-2.5">
            <div className="mb-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Exportar</span>
              <span className="text-[11px] font-bold tabular-nums text-slate-700" aria-live="polite">
                {selectedProducts.length} {selectedProducts.length === 1 ? 'seleccionado' : 'seleccionados'}
              </span>
            </div>
            <button
              type="button"
              onClick={handleExportSelected}
              disabled={selectedProducts.length === 0}
              className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3 py-2 text-xs font-black text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Download size={14} />
              CSV general
            </button>
            <button
              type="button"
              onClick={handleExportByCategory}
              disabled={selectedProducts.length === 0}
              className="flex w-full items-center justify-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-black text-emerald-700 transition-colors hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Tags size={14} />
              CSV por categoría
            </button>
          </section>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-3">
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Vista previa</p>
            <p className="truncate text-sm font-black text-slate-900">
              {visibleProducts.length < filteredProducts.length && `Mostrando ${visibleProducts.length} de `}
              {filteredProducts.length} {filteredProducts.length === 1 ? 'producto' : 'productos'}
            </p>
          </div>
          <p className="hidden text-[11px] font-bold text-slate-500 md:block">Exportar el CSV no modifica el inventario.</p>
        </div>

        <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col overflow-auto custom-scrollbar" onScroll={handleScroll}>
          <table className="w-full shrink-0 table-fixed border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-slate-900 text-white">
              <tr className="h-10">
                <th className="w-10 px-2 text-center">
                  <button type="button" onClick={toggleVisibleProducts} aria-label="Alternar selección visible" aria-pressed={allVisibleSelected} disabled={!visibleProducts.length} className="transition-colors hover:text-emerald-200">
                    {allVisibleSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                  </button>
                </th>
                <th className="w-16 px-2 text-[10px] font-black uppercase tracking-wider">Foto</th>
                <th className="px-2 text-[10px] font-black uppercase tracking-wider">Producto</th>
                <th className="w-36 px-2 text-[10px] font-black uppercase tracking-wider">Categoría</th>
                <th className="w-28 px-2 text-right text-[10px] font-black uppercase tracking-wider">Precio</th>
                <th className="w-20 px-2 text-center text-[10px] font-black uppercase tracking-wider">Stock</th>
                <th className="w-32 px-2 text-[10px] font-black uppercase tracking-wider 2xl:w-44">Estado</th>
              </tr>
            </thead>
            <tbody>
              {visibleProducts.map((product) => (
                <CatalogProductRow
                  key={product.id}
                  product={product}
                  isSelected={selectedIdsSet.has(String(product.id))}
                  toggleProduct={toggleProduct}
                />
              ))}
            </tbody>
          </table>

          {filteredProducts.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-slate-400">
              <Package size={28} />
              <p className="text-sm font-black text-slate-600">No hay productos para ese filtro</p>
              <p className="text-xs font-bold">Cambiá la búsqueda, la categoría o el estado.</p>
            </div>
          ) : null}
        </div>
      </main>
    </div>
  );
}
