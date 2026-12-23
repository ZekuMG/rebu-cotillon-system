import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Barcode, Package, Search } from 'lucide-react';
import useIncrementalFeed from '../../hooks/useIncrementalFeed';
import useProductSearch from '../../hooks/useProductSearch';
import { normalizeSearchText } from '../../utils/searchText';
import { isTestRecord } from '../../utils/helpers';
import { FancyPrice } from '../FancyPrice';

const wholeUnits = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
const kilograms = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });

function formatProductStock(product) {
  const stock = Number(product.stock || 0);
  if (product.product_type !== 'weight') return `${wholeUnits.format(stock)} u`;
  return Math.abs(stock) >= 1000 ? `${kilograms.format(stock / 1000)} kg` : `${wholeUnits.format(stock)} g`;
}

const ProductOption = memo(function ProductOption({ product, onSelect }) {
  return (
    <button type="button" onClick={() => onSelect(product)} className="w-full text-left p-2.5 hover:bg-blue-50 text-sm flex justify-between items-center rounded-lg transition-colors group">
      <span className="font-medium text-slate-700 group-hover:text-blue-700 flex min-w-0 items-center gap-2">
        <Package size={14} className="shrink-0 text-slate-400" />
        <span className="min-w-0 truncate">{product.title}</span>
        <span className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-black text-slate-500 group-hover:border-blue-200 group-hover:bg-blue-50 group-hover:text-blue-600">
          {formatProductStock(product)}
        </span>
      </span>
      <span className="font-bold text-slate-800">
        <FancyPrice amount={product.price} />
      </span>
    </button>
  );
});

function ProductResults({ matches, query, onSelect }) {
  const { visibleItems, handleScroll, scrollRef } = useIncrementalFeed(matches, { batchSize: 20, resetKey: query });
  return (
    <div role="group" aria-label="Resultados de productos" ref={scrollRef} onScroll={handleScroll}
      className="absolute top-full left-0 right-0 mt-1 bg-white border border-slate-200 shadow-xl rounded-xl max-h-48 overflow-y-auto z-20 p-1">
      {visibleItems.map(product => (
        <ProductOption key={product.id} product={product} onSelect={onSelect} />
      ))}
      {matches.length === 0 && (
        <div className="p-3 text-center text-sm text-slate-500">No se encontraron productos.</div>
      )}
    </div>
  );
}

export default function SaleProductSearch({ inventory, onAdd, onTestSearchChange, documentationOpen }) {
  const inputRef = useRef(null);
  const [search, setSearch] = useState('');
  const query = normalizeSearchText(search);
  const isTestSearch = isTestRecord(search);

  // El texto queda en el buscador. Solo el indicador de prueba afecta al resto de la app.
  useEffect(() => {
    if (!isTestSearch) return;
    onTestSearchChange?.(true);
    return () => onTestSearchChange?.(false);
  }, [isTestSearch, onTestSearchChange]);

  const matches = useProductSearch(inventory, query, { includeId: false });

  // El reloj actualiza el modal cada segundo. Conservamos el escaneo en curso
  // y usamos la última versión de la venta al agregar el producto.
  const onAddRef = useRef(onAdd);
  useLayoutEffect(() => {
    onAddRef.current = onAdd;
  }, [onAdd]);

  const selectProduct = useCallback((product) => {
    onAddRef.current(product);
    setSearch('');
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!document.querySelector('[aria-modal="true"]')) inputRef.current?.focus();
    }, 100);
    return () => clearTimeout(timer);
  }, []);

  // El lector también funciona si el foco quedó fuera del buscador.
  useEffect(() => {
    if (documentationOpen) return;
    let buffer = '';
    let lastTime = 0;
    const handleKeyDown = (event) => {
      const target = event.target;
      if (target !== inputRef.current && (target?.matches?.('input, textarea, select') || target?.isContentEditable)) return;
      if (event.key === 'Enter') {
        const scanned = buffer;
        buffer = '';
        if (scanned.length <= 3) return;
        // Un código desconocido tampoco debe activar el botón que tenga el foco.
        event.preventDefault();
        const product = inventory.find(item => String(item.barcode ?? '') === scanned);
        if (product) selectProduct(product);
      } else if (event.key.length === 1) {
        const now = Date.now();
        if (now - lastTime > 50) buffer = '';
        buffer += event.key;
        lastTime = now;
      } else if (event.key === 'Tab' || event.key === 'Backspace' || event.key === 'Escape') {
        buffer = '';
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [inventory, documentationOpen, selectProduct]);

  return (
    <div className="relative mb-2">
      <div className="flex items-center border border-slate-200 rounded-xl px-3 bg-white shadow-sm focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-blue-500 transition-all">
        <Search size={16} className="text-slate-400" />
        <input
          ref={inputRef}
          type="text"
          aria-label="Buscar producto para agregar a la venta"
          placeholder="Buscar por nombre o escanear código de barras..."
          className="w-full p-2 bg-transparent text-xs outline-none text-slate-700"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Barcode size={18} className="text-slate-300" />
      </div>
      {query && <ProductResults query={query} matches={matches} onSelect={selectProduct} />}
    </div>
  );
}
