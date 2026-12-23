import { detectPackSize } from './casaAlbertoUnits.js';

// Supplier presentations describe what goes into the shopping basket. A bulto
// x10kg is one ten-kilo presentation, not ten loose units. Keep that distinction
// independent of Rebu's cost divisor / resale-unit conversion.
export function prepareSupplierCartItem(item) {
  const title = String(item.title || '');
  const measured = title.match(/(?:bulto|pack|bols[oó]n|rollo)?\s*x\s*(\d+(?:[.,]\d+)?)\s*(kg|kgs|grs|gr|g|ml|lts|lt|l|mts|mt)\b/i);
  const quantityBeforeMeasure = /(?:bulto|pack|packing|display|bols[oó]n)\s*\d+\s*(?:u|un|unid)?\s*x\s*\d/i.test(title);
  const variants = /x\s*\d+\s*(?:colores|modelos|diseños|medidas|tamaños)\b/i.test(title);
  const pack = detectPackSize(title);
  const known = pack.pack !== null && !['sin-senal', 'sin-titulo'].includes(pack.rule)
    && (!measured || quantityBeforeMeasure) && !variants;
  const presentation = item.presentation || (measured && !quantityBeforeMeasure
    ? `${measured[1]} ${measured[2]}` : known ? `Paquete x${pack.pack}` : '');
  return { ...item, pack_size: known ? pack.pack : null, presentation };
}
