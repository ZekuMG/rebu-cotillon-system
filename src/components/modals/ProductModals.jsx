// src/components/modals/ProductModals.jsx
// ✅ v6: Duplicar producto desde modal de edición y Vencimiento

import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Upload,
  Trash2,
  Loader2,
  Scale,
  Package,
  PackageX,
  Copy,
  Crop,
  Maximize2,
  Minus,
  Move,
  Plus as PlusIcon,
} from 'lucide-react';
import AsyncActionButton from '../AsyncActionButton';
import CompactFormDialog from '../forms/CompactFormDialog';
import useDialogFocus from '../../hooks/useDialogFocus';

// ♻️ FIX: Importamos formatNumber
import { formatNumber } from '../../utils/helpers';
import { getProductExpirationDateError, normalizeProductExpirationDate } from '../../utils/productExpirationDates';
import usePendingAction from '../../hooks/usePendingAction';
import { hasPermission } from '../../utils/userPermissions';
import {
  buildAdjustedProductImageFile,
  calculateAdjustedImageLayout,
  readImageFileAsDataUrl,
} from '../../utils/productImageEditor';
import { normalizeProductPurchasePrice } from '../../utils/productLifecycle';
import {
  getStoredProductSalePrice,
  getVisibleProductSalePrice,
  normalizeFinalSalePrice,
} from '../../utils/finalSalePrice';
import {
  getStoredProductPurchaseCost,
  getVisibleProductPurchaseCost,
  normalizeFinalPurchaseCost,
} from '../../utils/finalPurchaseCost';

const ProductExpirationField = ({ value, onChange }) => {
  const id = React.useId();
  const error = getProductExpirationDateError(value);
  return (
    <div className="compact-form-field">
      <label htmlFor={id}>Vencimiento (Opcional)</label>
      <input id={id} name="expiration_date" type="date" className="product-expiry-input"
        value={normalizeProductExpirationDate(value)} onChange={(event) => onChange(event.target.value || null)}
        aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} />
      {error && <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-orange-700">
        {error} <button type="button" className="font-bold underline" onClick={() => onChange(null)}>Quitar fecha</button>
      </p>}
    </div>
  );
};

const SalePriceSuggestion = ({ value, onSelect }) => {
  const enteredPrice = Number(value);
  if (value === '' || !Number.isFinite(enteredPrice) || enteredPrice < 0) return null;

  const suggestedPrice = normalizeFinalSalePrice(enteredPrice);
  if (suggestedPrice <= 0 || suggestedPrice === enteredPrice) return null;

  return (
    <button
      type="button"
      onClick={() => onSelect(String(suggestedPrice))}
      className="product-price-suggestion mt-1 text-left text-[11px] font-medium text-slate-500 underline decoration-slate-300 underline-offset-2 transition hover:text-fuchsia-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-fuchsia-500"
    >
      Te recomendamos usar este precio: <span className="font-bold text-slate-700">${formatNumber(suggestedPrice)}</span>
    </button>
  );
};

// ==========================================
// COMPONENTE: Selector multi-categoría
// ==========================================

export const CategoryMultiSelect = ({ allCategories, selectedCategories, onChange, id }) => {
  const generatedId = React.useId();
  const selectId = id || generatedId;
  const safeSelected = Array.isArray(selectedCategories) ? selectedCategories : [];
  const available = allCategories.filter((category) => !safeSelected.includes(category));
  return <div>
    <div className="product-category-control">
      <div className="product-category-chips">
        {safeSelected.map((category) => <span key={category}>{category}
          <button type="button" aria-label={`Quitar categoría ${category}`} onClick={() => onChange(safeSelected.filter((item) => item !== category))}>
            <X size={12} aria-hidden="true" />
          </button>
        </span>)}
      </div>
      <select id={selectId} name="categories" aria-label="Categorías del producto" value="" required={!safeSelected.length}
        disabled={!available.length} aria-describedby={!safeSelected.length ? `${selectId}-hint` : undefined}
        onChange={(event) => { if (event.target.value) onChange([...safeSelected, event.target.value]); }}>
        <option value="" disabled>{available.length ? (safeSelected.length ? '+ Agregar categoría…' : 'Seleccionar categorías…') : 'Todas seleccionadas'}</option>
        {available.map((category) => <option key={category} value={category}>{category}</option>)}
      </select>
    </div>
    {!safeSelected.length && <p id={`${selectId}-hint`} className="compact-form-help">Seleccioná al menos una categoría.</p>}
  </div>;
};

const ProductTypeSelector = ({ value, onChange }) => <fieldset className="compact-form-field">
  <legend>Tipo de Producto</legend>
  <div className="product-type-selector">
    <button type="button" aria-pressed={value === 'quantity'} onClick={() => onChange('quantity')}><Package size={15} aria-hidden="true" /> Cantidad</button>
    <button type="button" className="is-weight" aria-pressed={value === 'weight'} onClick={() => onChange('weight')}><Scale size={15} aria-hidden="true" /> Peso</button>
  </div>
</fieldset>;

const WeightStockInput = ({ stock, stockUnit, onStockChange, onUnitChange }) => {
  const id = React.useId();
  const changeUnit = (nextUnit) => {
    if (nextUnit === stockUnit) return;
    if (stock !== '' && stock !== null && stock !== undefined && Number.isFinite(Number(stock))) {
      const converted = nextUnit === 'kg' ? Number(stock) / 1000 : Math.round(Number(stock) * 1000);
      onStockChange(String(converted));
    }
    onUnitChange(nextUnit);
  };
  return <div className="compact-form-field">
    <label htmlFor={id}>Stock disponible ({stockUnit})</label>
    <div className="product-weight-stock">
      <input id={id} name="stock" required type="number" inputMode="decimal" autoComplete="off" min="0" step={stockUnit === 'kg' ? '0.001' : '1'}
        value={stock} onChange={(event) => onStockChange(event.target.value)} placeholder={stockUnit === 'kg' ? 'Ej.: 1.5' : 'Ej.: 1500'} />
      <div className="product-stock-units" role="group" aria-label="Unidad de stock">
        <button type="button" aria-pressed={stockUnit === 'g'} onClick={() => changeUnit('g')}>g</button>
        <button type="button" aria-pressed={stockUnit === 'kg'} onClick={() => changeUnit('kg')}>kg</button>
      </div>
    </div>
  </div>;
};

// Image adjustment keeps its own dialog above the product form.
const ImageAdjusterModal = ({
  isOpen,
  source,
  fitMode,
  zoom,
  offsetX,
  offsetY,
  onFitModeChange,
  onZoomChange,
  onOffsetXChange,
  onOffsetYChange,
  onReset,
  onCancel,
  onApply,
  isApplying,
}) => {
  const previewRef = useRef(null);
  const dialogRef = useRef(null);
  const busyRef = useRef(isApplying);
  busyRef.current = isApplying;
  useDialogFocus(dialogRef, onCancel, busyRef, isOpen && Boolean(source));
  const dragStateRef = useRef(null);
  const [previewSize, setPreviewSize] = useState(360);
  const [measuredImage, setMeasuredImage] = useState({ source: '', width: 0, height: 0 });

  useEffect(() => {
    if (!isOpen || !previewRef.current || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      setPreviewSize(Math.max(1, entry.contentRect.width));
    });
    observer.observe(previewRef.current);
    return () => observer.disconnect();
  }, [isOpen]);

  if (!isOpen || !source) return null;

  // La medida vale solo si es de ESTA imagen. Antes se limpiaba con un efecto
  // aparte que corria despues del onLoad y borraba la medida recien tomada: con
  // una foto nueva (data: URL, carga instantanea) la vista previa quedaba vacia.
  const imageSize = measuredImage.source === source
    ? { width: measuredImage.width, height: measuredImage.height }
    : { width: 0, height: 0 };
  const measureImage = (node) => {
    if (!node || !node.naturalWidth || !node.naturalHeight) return;
    setMeasuredImage((previous) => (
      previous.source === source
        && previous.width === node.naturalWidth
        && previous.height === node.naturalHeight
        ? previous
        : { source, width: node.naturalWidth, height: node.naturalHeight }
    ));
  };

  const previewLayout = imageSize.width && imageSize.height
    ? calculateAdjustedImageLayout({
        imageWidth: imageSize.width,
        imageHeight: imageSize.height,
        outputSize: previewSize,
        zoom,
        offsetX,
        offsetY,
        fitMode,
      })
    : null;

  const clampOffset = (value, max) => Math.min(Math.max(value, -max), max);
  const handlePointerDown = (event) => {
    if (!previewLayout || isApplying) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragStateRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      offsetX: previewLayout.offsetX,
      offsetY: previewLayout.offsetY,
    };
  };
  const handlePointerMove = (event) => {
    const dragState = dragStateRef.current;
    if (!dragState || dragState.pointerId !== event.pointerId || !previewLayout) return;
    const offsetScale = previewSize / 2;
    onOffsetXChange(clampOffset(
      dragState.offsetX + ((event.clientX - dragState.clientX) / offsetScale) * 100,
      previewLayout.maxOffsetX,
    ));
    onOffsetYChange(clampOffset(
      dragState.offsetY + ((event.clientY - dragState.clientY) / offsetScale) * 100,
      previewLayout.maxOffsetY,
    ));
  };
  const stopDragging = (event) => {
    if (dragStateRef.current?.pointerId === event.pointerId) dragStateRef.current = null;
  };
  const selectFitMode = (nextMode) => {
    onFitModeChange(nextMode);
    onReset();
  };
  const updateZoom = (nextZoom) => onZoomChange(Math.min(3.4, Math.max(1, nextZoom)));

  return (
    <div ref={dialogRef} tabIndex={-1} className="image-adjuster-dialog fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/75 p-4" role="dialog" aria-modal="true" aria-labelledby="image-adjuster-title">
      <div className="image-adjuster-panel w-full max-w-4xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div>
            <h4 id="image-adjuster-title" className="font-bold text-slate-800">Ajustar imagen del producto</h4>
            <p className="text-xs text-slate-500">Elegí si querés conservar la foto completa o llenar la miniatura.</p>
          </div>
          <button type="button" onClick={onCancel} disabled={isApplying} data-dialog-initial-focus aria-label="Cerrar ajuste de imagen" className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-200 hover:text-slate-700 disabled:cursor-wait disabled:opacity-50">
            <X size={18} />
          </button>
        </div>

        <div className="grid gap-0 md:grid-cols-[minmax(0,1fr)_292px]">
          <div className="border-b border-slate-200 bg-slate-100/70 p-5 md:border-b-0 md:border-r">
            <div
              ref={previewRef}
              className={`relative mx-auto aspect-square w-full max-w-[360px] touch-none overflow-hidden rounded-xl border border-slate-300 bg-slate-50 select-none ${isApplying ? 'cursor-wait' : 'cursor-grab active:cursor-grabbing'}`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={stopDragging}
              onPointerCancel={stopDragging}
            >
              {previewLayout && (
                <img
                  src={source}
                  alt="Vista previa del ajuste"
                  draggable="false"
                  ref={measureImage}
                  onLoad={(event) => measureImage(event.currentTarget)}
                  className="pointer-events-none absolute max-w-none select-none"
                  style={{
                    left: previewLayout.x,
                    top: previewLayout.y,
                    width: previewLayout.drawWidth,
                    height: previewLayout.drawHeight,
                  }}
                />
              )}
              {!previewLayout && (
                <img
                  src={source}
                  alt="Preparando vista previa"
                  draggable="false"
                  ref={measureImage}
                  onLoad={(event) => measureImage(event.currentTarget)}
                  className="h-full w-full object-contain opacity-0"
                />
              )}
              <div className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/60" />
              <div className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-md border border-white/60 bg-slate-950/70 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-white">
                <Move size={11} /> Arrastrá para mover
              </div>
            </div>
            <div className="mx-auto mt-3 flex max-w-[360px] items-start justify-between gap-3 text-[11px] text-slate-500">
              <p>El marco cuadrado replica la foto que se guardará en el catálogo.</p>
              <span className="shrink-0 font-semibold text-slate-600">{Math.round(zoom * 100)}%</span>
            </div>
          </div>

          <div className="space-y-5 p-5">
            <div>
              <label className="mb-2 block text-xs font-bold uppercase text-slate-500">Encuadre</label>
              <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => selectFitMode('contain')}
                  className={`flex min-h-16 flex-col items-center justify-center gap-1 rounded-md border px-2 text-xs font-bold transition ${fitMode === 'contain' ? 'border-fuchsia-200 bg-white text-fuchsia-700 shadow-sm' : 'border-transparent text-slate-500 hover:bg-white/70'}`}
                >
                  <Maximize2 size={16} />
                  Foto completa
                </button>
                <button
                  type="button"
                  onClick={() => selectFitMode('cover')}
                  className={`flex min-h-16 flex-col items-center justify-center gap-1 rounded-md border px-2 text-xs font-bold transition ${fitMode === 'cover' ? 'border-fuchsia-200 bg-white text-fuchsia-700 shadow-sm' : 'border-transparent text-slate-500 hover:bg-white/70'}`}
                >
                  <Crop size={16} />
                  Llenar marco
                </button>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
                {fitMode === 'contain'
                  ? 'Conserva todos los bordes de la foto y completa el espacio libre con un fondo claro.'
                  : 'Ocupa todo el cuadrado; podés mover la foto para elegir qué parte queda visible.'}
              </p>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <label className="text-xs font-bold text-slate-500 uppercase">Zoom</label>
                <span className="text-xs font-semibold text-slate-600">{zoom.toFixed(2)}x</span>
              </div>
              <div className="grid grid-cols-[34px_minmax(0,1fr)_34px] items-center gap-2">
                <button type="button" onClick={() => updateZoom(zoom - 0.1)} disabled={zoom <= 1 || isApplying} aria-label="Alejar imagen" className="flex h-8 items-center justify-center rounded-md border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-35">
                  <Minus size={14} />
                </button>
                <input type="range" min="1" max="3.4" step="0.01" value={zoom} onChange={(e) => updateZoom(Number(e.target.value))} disabled={isApplying} aria-label="Zoom de imagen" className="w-full accent-fuchsia-600" />
                <button type="button" onClick={() => updateZoom(zoom + 0.1)} disabled={zoom >= 3.4 || isApplying} aria-label="Acercar imagen" className="flex h-8 items-center justify-center rounded-md border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-35">
                  <PlusIcon size={14} />
                </button>
              </div>
            </div>

            <button type="button" onClick={onReset} disabled={isApplying} className="w-full rounded-lg border border-slate-200 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-wait disabled:opacity-50">
              Centrar y restaurar zoom
            </button>

            <div className="space-y-2 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={onApply}
                disabled={isApplying}
                className={`w-full rounded-lg py-3 font-bold transition ${isApplying ? 'cursor-wait bg-slate-300 text-slate-500' : 'bg-fuchsia-600 text-white hover:bg-fuchsia-700'}`}
              >
                {isApplying ? 'Guardando imagen...' : 'Usar esta imagen'}
              </button>
              <button type="button" onClick={onCancel} disabled={isApplying} className="w-full rounded-lg py-2.5 font-semibold text-slate-500 transition hover:bg-slate-100 disabled:cursor-wait disabled:opacity-50">
                Cancelar
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// COMPONENTE: Sección de Imagen
// ==========================================

const ImageSection = ({ image, onFileUpload, onUrlChange, onDelete, isUploading }) => {
  const fileInputRef = useRef(null);
  const imageId = React.useId();
  const [editorSource, setEditorSource] = useState('');
  const [editorFileName, setEditorFileName] = useState('product-image');
  const [fitMode, setFitMode] = useState('contain');
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [isAdjusting, setIsAdjusting] = useState(false);

  const resetEditor = () => {
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
  };

  const closeEditor = () => {
    setEditorSource('');
    setEditorFileName('product-image');
    setFitMode('contain');
    resetEditor();
    setIsAdjusting(false);
  };

  const handleLocalFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const previewSource = await readImageFileAsDataUrl(file);
      setEditorSource(previewSource);
      setEditorFileName((file.name || 'product-image').replace(/\.[^.]+$/, '') || 'product-image');
      setFitMode('contain');
      resetEditor();
    } catch (error) {
      console.error('Error preparando imagen:', error);
      window.alert('No se pudo preparar la imagen seleccionada.');
    }
  };

  const handleApplyAdjustedImage = async () => {
    if (!editorSource) return;

    try {
      setIsAdjusting(true);
      const adjustedFile = await buildAdjustedProductImageFile(editorSource, {
        zoom,
        offsetX,
        offsetY,
        fitMode,
        fileName: `${editorFileName}.webp`,
      });
      await onFileUpload(adjustedFile);
      closeEditor();
    } catch (error) {
      console.error('Error ajustando imagen:', error);
      window.alert('No se pudo guardar la imagen ajustada.');
    } finally {
      setIsAdjusting(false);
    }
  };

  return (
    <section className="product-image-section" aria-labelledby={`${imageId}-title`}>
      <h4 id={`${imageId}-title`} className="compact-form-field-label">Imagen del producto</h4>
      {isUploading && <p role="status" className="compact-form-help flex items-center gap-2"><Loader2 size={15} aria-hidden="true" className="animate-spin" /> Subiendo imagen…</p>}
      {!isUploading && image && <div className="product-image-preview">
        <img src={image} width={64} height={64} alt="Vista completa del producto" onError={(event) => { event.target.style.display = 'none'; }} />
        <div className="product-image-actions">
          <button type="button" onClick={() => { setEditorSource(image); setEditorFileName('product-image'); setFitMode('contain'); resetEditor(); }}>
            <Crop size={13} aria-hidden="true" /> Ajustar actual
          </button>
          <button type="button" onClick={onDelete} title="Eliminar imagen"><Trash2 size={13} aria-hidden="true" /> Quitar</button>
        </div>
      </div>}
      {!isUploading && <>
        <button type="button" className="product-image-upload" onClick={() => fileInputRef.current?.click()}>
          <Upload size={14} aria-hidden="true" /> {image ? 'Cambiar imagen' : 'Subir imagen'}
        </button>
        <input ref={fileInputRef} type="file" name="imageFile" aria-label="Archivo de imagen del producto" className="hidden" accept="image/jpeg,image/png,image/webp,image/gif" onChange={handleLocalFileChange} />
        <div className="compact-form-field">
          <label htmlFor={`${imageId}-url`}>URL de imagen (opcional)</label>
          <input id={`${imageId}-url`} name="imageUrl" type="text" inputMode="url" autoComplete="off" spellCheck={false} placeholder="O pegá una URL de imagen…" value={image || ''} onChange={onUrlChange} />
        </div>
      </>}
      <ImageAdjusterModal
        isOpen={Boolean(editorSource)}
        source={editorSource}
        fitMode={fitMode}
        zoom={zoom}
        offsetX={offsetX}
        offsetY={offsetY}
        onFitModeChange={setFitMode}
        onZoomChange={setZoom}
        onOffsetXChange={setOffsetX}
        onOffsetYChange={setOffsetY}
        onReset={resetEditor}
        onCancel={closeEditor}
        onApply={handleApplyAdjustedImage}
        isApplying={isAdjusting || isUploading}
      />
    </section>
  );
};

// ==========================================
// MODAL: AGREGAR PRODUCTO
// ==========================================

export const AddProductModal = ({ isOpen, onClose, newItem, setNewItem, categories, onImageUpload, onAdd, inventory, onDuplicateBarcode, isUploadingImage }) => {
  const fieldId = React.useId();
  const [stockUnit, setStockUnit] = useState('g');
  const { isPending, runAction } = usePendingAction();
  if (!isOpen) return null;

  const productType = newItem.product_type || 'quantity';

  const handleTypeChange = (type) => {
    setNewItem({ ...newItem, product_type: type, stock: '', price: '', purchasePrice: '' });
    setStockUnit('g');
  };

  const handleBarcodeChange = (value) => {
    setNewItem({ ...newItem, barcode: value });
    if (value && value.length >= 3) {
      const existing = inventory?.find(p => p.barcode === value);
      if (existing && onDuplicateBarcode) onDuplicateBarcode(existing, value);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    let finalData = { ...newItem };

    if (productType === 'weight') {
      // Convertir stock kg → gramos si corresponde
      if (stockUnit === 'kg') {
        finalData.stock = Math.round(Number(newItem.stock) * 1000);
      }
      // ✅ Convertir precio/costo de $/kg a $/g para almacenamiento interno
      finalData.price = getStoredProductSalePrice(newItem.price, productType);
      finalData.purchasePrice = getStoredProductPurchaseCost(newItem.purchasePrice, productType);
    } else {
      finalData.price = getStoredProductSalePrice(newItem.price, productType);
      finalData.purchasePrice = getStoredProductPurchaseCost(newItem.purchasePrice, productType);
    }

    await runAction('add-product-submit', async () => {
      await onAdd(e, finalData);
    });
  };

  return (
    <CompactFormDialog title="Nuevo Producto" closeLabel="Cerrar producto" onClose={onClose} onSubmit={handleSubmit}
      busy={isUploadingImage || isPending('add-product-submit')} className="product-form-dialog" actions={
        <AsyncActionButton type="submit" pending={isPending('add-product-submit')} disabled={isUploadingImage || isPending('add-product-submit')} loadingLabel="Guardando…">Agregar</AsyncActionButton>
      }>
      <ProductTypeSelector value={productType} onChange={handleTypeChange} />
      {productType === 'weight' && <p className="compact-form-help">Precio y costo se definen por kilo. El stock se guarda en gramos.</p>}
      <div className="compact-form-field">
        <label htmlFor={`${fieldId}-name`}>Nombre *</label>
        <input id={`${fieldId}-name`} name="title" type="text" required data-dialog-initial-focus autoComplete="off" value={newItem.title} onChange={(event) => setNewItem({ ...newItem, title: event.target.value })} />
      </div>
      <div className="compact-form-row">
        <div className="compact-form-field">
          <label htmlFor={`${fieldId}-barcode`}>Código de Barras (opcional)</label>
          <input id={`${fieldId}-barcode`} name="barcode" type="text" autoComplete="off" spellCheck={false} placeholder="Escanear o escribir código…" value={newItem.barcode || ''} onChange={(event) => handleBarcodeChange(event.target.value)} />
        </div>
        <ProductExpirationField value={newItem.expiration_date} onChange={(value) => setNewItem({ ...newItem, expiration_date: value })} />
      </div>
      <div className="compact-form-row">
        <div className="compact-form-field">
          <label htmlFor={`${fieldId}-cost`}>{productType === 'weight' ? 'Costo ($/kg)' : 'Costo ($)'}</label>
          <input id={`${fieldId}-cost`} name="purchasePrice" type="number" inputMode="decimal" autoComplete="off" required step="1" min="0" value={newItem.purchasePrice} onChange={(event) => setNewItem({ ...newItem, purchasePrice: event.target.value })} />
          {productType === 'weight' && newItem.purchasePrice && <p className="compact-form-help">= ${(Number(newItem.purchasePrice) / 1000).toFixed(2)}/g</p>}
        </div>
        <div className="compact-form-field">
          <label htmlFor={`${fieldId}-price`}>{productType === 'weight' ? 'Precio ($/kg)' : 'Precio ($)'}</label>
          <input id={`${fieldId}-price`} name="price" type="number" inputMode="decimal" autoComplete="off" required step="any" min="0" value={newItem.price} onChange={(e) => setNewItem({ ...newItem, price: e.target.value })} />
          <SalePriceSuggestion value={newItem.price} onSelect={(price) => setNewItem({ ...newItem, price })} />
          {productType === 'weight' && newItem.price && <p className="compact-form-help">= ${(Number(newItem.price) / 1000).toFixed(2)}/g</p>}
        </div>
      </div>
      <div className="compact-form-row">
        {productType === 'weight' ? <WeightStockInput stock={newItem.stock} stockUnit={stockUnit} onStockChange={(value) => setNewItem({ ...newItem, stock: value })} onUnitChange={setStockUnit} />
          : <div className="compact-form-field"><label htmlFor={`${fieldId}-stock`}>Stock</label><input id={`${fieldId}-stock`} name="stock" required type="number" autoComplete="off" min="0" value={newItem.stock} onChange={(event) => setNewItem({ ...newItem, stock: event.target.value })} /></div>}
        <div className="compact-form-field">
          <label htmlFor={`${fieldId}-categories`}>Categoría(s)</label>
          <CategoryMultiSelect id={`${fieldId}-categories`} allCategories={categories} selectedCategories={newItem.categories} onChange={(values) => setNewItem({ ...newItem, categories: values })} />
        </div>
      </div>
      <ImageSection image={newItem.image} isUploading={isUploadingImage} onFileUpload={(file) => onImageUpload(file, false)} onUrlChange={(event) => setNewItem({ ...newItem, image: event.target.value, image_thumb: '', imageThumb: '' })} onDelete={() => setNewItem({ ...newItem, image: '', image_thumb: '', imageThumb: '' })} />
    </CompactFormDialog>
  );
};

// ==========================================
// MODAL: EDITAR PRODUCTO
// v6: Agregado boton "Duplicar" segun permiso inventory.create
// ==========================================

export const EditProductModal = ({ product, onClose, setEditingProduct, categories, onImageUpload, editReason, setEditReason, onSave, inventory, onDuplicateBarcode, isUploadingImage, onDuplicate, onDeleteProduct, onRetireDeletedProduct, currentUser }) => {
  const fieldId = React.useId();
  const [stockUnit, setStockUnit] = useState('g');
  const [deletedReason, setDeletedReason] = useState('');
  const { isPending, runAction } = usePendingAction();

  const productType = product?.product_type || 'quantity';
  // ✅ Precio guardado en /g → lo mostramos en /kg
  const displayPrice = product ? getVisibleProductSalePrice(product.price, productType) : 0;
  const normalizedPurchasePrice = product
    ? normalizeProductPurchasePrice(product.purchasePrice, productType)
    : 0;
  const displayCost = product ? getVisibleProductPurchaseCost(normalizedPurchasePrice, productType) : 0;

  // El texto ingresado queda intacto; la decena se ofrece solo si se elige.
  const [priceText, setPriceText] = useState('');
  const [costText, setCostText] = useState('');

  useEffect(() => {
    setPriceText(String(displayPrice));
    setCostText(displayCost ? String(displayCost) : '');
  }, [product?.id, displayPrice, displayCost]);

  if (!product) return null;
  const canDuplicateProduct = hasPermission(currentUser, 'inventory.create');
  const canDeleteProduct = hasPermission(currentUser, 'inventory.delete');
  const isProductActive = product.is_active !== false && product.isActive !== false;

  const commitPrice = (val) => {
    if (val === '') return;
    setEditingProduct({ ...product, price: getStoredProductSalePrice(val, productType) });
  };

  const commitCost = (val) => {
    const visible = normalizeFinalPurchaseCost(val);
    setCostText(visible ? String(visible) : '');
    setEditingProduct({ ...product, purchasePrice: getStoredProductPurchaseCost(visible, productType) });
    return visible;
  };

  const handleBarcodeChange = (value) => {
    setEditingProduct({ ...product, barcode: value });
    if (value && value.length >= 3) {
      const existing = inventory?.find(p => p.barcode === value && p.id !== product.id);
      if (existing && onDuplicateBarcode) onDuplicateBarcode(existing, value);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    await runAction(`edit-product-submit:${product.id}`, async () => {
      // Si apretaste Enter sin salir del campo, el texto todavia no se confirmo.
      const normalizedProduct = {
        ...product,
        price: getStoredProductSalePrice(priceText, productType),
        purchasePrice: normalizeProductPurchasePrice(
          getStoredProductPurchaseCost(normalizeFinalPurchaseCost(costText), productType),
          productType,
        ),
      };
      if (productType === 'weight' && stockUnit === 'kg') {
        await onSave(e, { ...normalizedProduct, stock: Math.round(Number(product.stock) * 1000) });
      } else {
        await onSave(e, normalizedProduct);
      }
    });
  };

  const handleDuplicate = () => {
    if (onDuplicate) onDuplicate(product);
  };

  const toggleProductActive = () => {
    const nextActive = !isProductActive;
    setEditingProduct({ ...product, is_active: nextActive, isActive: nextActive });
  };

  const busy = Boolean(isUploadingImage || isPending(`edit-product-submit:${product.id}`) || isPending(`retire-product:${product.id}`));
  return (
    <CompactFormDialog title="Editar Producto" closeLabel="Cerrar producto" onClose={onClose} onSubmit={handleSubmit} busy={busy}
      className="product-form-dialog" actions={<>
        {canDeleteProduct && onDeleteProduct && <button type="button" className="compact-form-danger" onClick={() => onDeleteProduct(product)} title="Eliminar este producto del catalogo normal"><Trash2 size={14} aria-hidden="true" /> Eliminar</button>}
        {canDuplicateProduct && onDuplicate && <button type="button" className="compact-form-duplicate" onClick={handleDuplicate} title="Duplicar este producto"><Copy size={14} aria-hidden="true" /> Duplicar</button>}
        <AsyncActionButton type="submit" pending={isPending(`edit-product-submit:${product.id}`)} disabled={busy} loadingLabel="Guardando…">Guardar Cambios</AsyncActionButton>
      </>}>
      <div className="product-state-control">
        <div><p>{productType === 'weight' ? 'Producto por peso · precios por kilo' : 'Producto por cantidad · precios por unidad'}</p><small>{isProductActive ? 'Habilitado en inventario y punto de venta.' : 'Deshabilitado del catálogo normal.'}</small></div>
        <button type="button" role="switch" aria-label="Producto habilitado" aria-checked={isProductActive} onClick={toggleProductActive}>{isProductActive ? 'Deshabilitar' : 'Habilitar'}</button>
      </div>
      <div className="compact-form-field"><label htmlFor={`${fieldId}-name`}>Nombre *</label>
        <input id={`${fieldId}-name`} name="title" required type="text" autoComplete="off" data-dialog-initial-focus value={product.title} onChange={(event) => setEditingProduct({ ...product, title: event.target.value })} />
      </div>
      <div className="compact-form-row">
        <div className="compact-form-field"><label htmlFor={`${fieldId}-barcode`}>Código de Barras (opcional)</label>
          <input id={`${fieldId}-barcode`} name="barcode" type="text" autoComplete="off" spellCheck={false} placeholder="Escanear o escribir código…" value={product.barcode || ''} onChange={(event) => handleBarcodeChange(event.target.value)} />
        </div>
        <ProductExpirationField value={product.expiration_date} onChange={(value) => setEditingProduct({ ...product, expiration_date: value })} />
      </div>
      <div className="compact-form-row">
        <div className="compact-form-field"><label htmlFor={`${fieldId}-cost`}>{productType === 'weight' ? 'Costo ($/kg)' : 'Costo ($)'}</label>
          <input id={`${fieldId}-cost`} name="purchasePrice" required type="number" inputMode="decimal" autoComplete="off" step="1" min="0" value={costText} onChange={(event) => setCostText(event.target.value)} onBlur={(e) => commitCost(e.target.value)} />
          {productType === 'weight' && displayCost > 0 && <p className="compact-form-help">= ${(displayCost / 1000).toFixed(2)}/g</p>}
        </div>
        <div className="compact-form-field"><label htmlFor={`${fieldId}-price`}>{productType === 'weight' ? 'Precio ($/kg)' : 'Precio ($)'}</label>
          <input id={`${fieldId}-price`} name="price" required type="number" inputMode="decimal" autoComplete="off" step="any" min="0" value={priceText} onChange={(event) => setPriceText(event.target.value)} onBlur={(e) => commitPrice(e.target.value)} />
          <SalePriceSuggestion value={priceText} onSelect={(value) => { setPriceText(value); commitPrice(value); }} />
          {productType === 'weight' && displayPrice > 0 && <p className="compact-form-help">= ${(displayPrice / 1000).toFixed(2)}/g</p>}
        </div>
      </div>
      <div className="compact-form-row">
        {productType === 'weight' ? <WeightStockInput stock={product.stock} stockUnit={stockUnit} onStockChange={(value) => setEditingProduct({ ...product, stock: value })} onUnitChange={setStockUnit} />
          : <div className="compact-form-field"><label htmlFor={`${fieldId}-stock`}>Stock</label><input id={`${fieldId}-stock`} name="stock" required type="number" autoComplete="off" min="0" value={product.stock} onChange={(event) => setEditingProduct({ ...product, stock: event.target.value })} /></div>}
        <div className="compact-form-field"><label htmlFor={`${fieldId}-categories`}>Categoría(s)</label>
          <CategoryMultiSelect id={`${fieldId}-categories`} allCategories={categories} selectedCategories={product.categories || []} onChange={(values) => setEditingProduct({ ...product, categories: values })} />
        </div>
      </div>
      <ImageSection image={product.image} isUploading={isUploadingImage} onFileUpload={(file) => onImageUpload(file, true)} onUrlChange={(event) => setEditingProduct({ ...product, image: event.target.value, image_thumb: '', imageThumb: '' })} onDelete={() => setEditingProduct({ ...product, image: '', image_thumb: '', imageThumb: '' })} />
      <div className="compact-form-field"><label htmlFor={`${fieldId}-reason`}>Motivo del cambio (opcional)</label>
        <textarea id={`${fieldId}-reason`} name="editReason" rows={2} placeholder="¿Por qué realizás este cambio?…" value={editReason} onChange={(event) => setEditReason(event.target.value)} />
      </div>
          {!isProductActive && onRetireDeletedProduct && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3">
              <div className="mb-2 flex items-start gap-2">
                <PackageX size={16} className="mt-0.5 shrink-0 text-red-600" />
                <div>
                  <p className="text-xs font-black uppercase tracking-wide text-red-700">Eliminar ficha operativa</p>
                  <p className="text-[11px] font-semibold text-red-600/80">Deja solo una referencia como Item Eliminado con motivo. Usalo para productos que no deben volver al catalogo.</p>
                </div>
              </div>
              <label htmlFor={`${fieldId}-deleted-reason`} className="compact-form-field-label">Motivo para eliminar la ficha</label>
              <input
                id={`${fieldId}-deleted-reason`} name="deletedReason" type="text"
                value={deletedReason}
                onChange={(event) => setDeletedReason(event.target.value)}
                placeholder="Razon: discontinuado, error de carga, duplicado..."
                className="mb-2 w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 outline-none transition focus:border-red-300 focus:ring-2 focus:ring-red-100"
              />
              <AsyncActionButton
                onAction={() => runAction(`retire-product:${product.id}`, async () => {
                  await onRetireDeletedProduct(product, deletedReason);
                })}
                pending={isPending(`retire-product:${product.id}`)}
                disabled={!deletedReason.trim() || isPending(`retire-product:${product.id}`)}
                loadingLabel="Eliminando..."
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-red-600 px-3 py-2.5 text-xs font-black text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-red-200"
              >
                <Trash2 size={14} />
                Compactar como Item Eliminado
              </AsyncActionButton>
            </div>
          )}

    </CompactFormDialog>
  );
};

// ==========================================
// MODAL: ELIMINAR PRODUCTO (sin cambios)
// ==========================================

export const DeleteProductModal = ({ product, onClose, reason, setReason, onConfirm }) => {
  const { isPending, runAction } = usePendingAction();
  if (!product) return null;
  return (
    <CompactFormDialog title="Eliminar Producto" closeLabel="Cerrar eliminación de producto" layer={60} onClose={onClose}
      busy={isPending(`delete-product-modal:${product.id}`)} className="compact-form-delete-dialog" onSubmit={(event) => {
        event.preventDefault();
        void runAction(`delete-product-modal:${product.id}`, onConfirm);
      }} actions={<AsyncActionButton type="submit" pending={isPending(`delete-product-modal:${product.id}`)} loadingLabel="Eliminando…">Sí, Eliminar</AsyncActionButton>}>
      <p className="compact-form-help">Vas a eliminar <strong>{product.title}</strong> del inventario.</p>
      <label className="compact-form-field">
        <span className="compact-form-field-label">Motivo (Opcional)</span>
        <input type="text" name="deleteReason" autoComplete="off" data-dialog-initial-focus placeholder="Ej.: producto discontinuado…" value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
    </CompactFormDialog>
  );
};
