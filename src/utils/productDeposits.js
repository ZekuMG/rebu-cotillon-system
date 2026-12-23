import { buildBudgetSnapshot, calculateBudgetTotal, getBudgetItemsValidationError } from './budgetHelpers.js';
import { isOrderStockReserved } from './orderStockPolicy.js';

const KIND_FIELD = '_rebu_record_kind';
const DEPOSIT_KIND = 'product_deposit';
export const PRODUCT_DEPOSIT_STOCK_POLICY = 'reserved_on_deposit';

const getItems = (record) => {
  const items = Array.isArray(record) ? record : record?.itemsSnapshot || record?.items_snapshot;
  return Array.isArray(items) ? items : [];
};

export const isProductDeposit = (record) =>
  getItems(record).some((item) => item?.[KIND_FIELD] === DEPOSIT_KIND);

// Keep the discriminator in the immutable snapshot, just like the existing
// order stock policy. It survives cloud/cache round trips without a new table.
export const markProductDepositItems = (items = []) => items.map((item) => ({
  ...item,
  [KIND_FIELD]: DEPOSIT_KIND,
  _rebu_order_stock_policy: PRODUCT_DEPOSIT_STOCK_POLICY,
}));

export const buildProductDepositSnapshot = (items) => markProductDepositItems(buildBudgetSnapshot(items));

export const getProductDepositStage = (record = {}) => {
  if (record.status === 'Cancelado') return { id: 'cancelled', label: 'Cancelado', tone: 'muted' };
  if (record.status === 'Retirado') return { id: 'collected', label: 'Retirado', tone: 'info' };
  const remaining = record.remainingAmount ?? Math.max(Number(record.totalAmount || 0) - Number(record.paidTotal || 0), 0);
  if (Number(remaining) > 0) return { id: 'pending', label: 'Falta pagar', tone: 'warning' };
  return { id: 'ready', label: 'Listo para retirar', tone: 'success' };
};

export const getProductDepositAvailability = (productId, inventory = [], initialRecord = null) => {
  const product = inventory.find((entry) => String(entry.id) === String(productId));
  if (!product) return null;
  const alreadyReserved = isOrderStockReserved(initialRecord)
    ? getItems(initialRecord).reduce((sum, item) => String(item.product_id ?? item.productId) === String(productId)
      ? sum + Number(item.quantity ?? item.qty ?? 0) : sum, 0)
    : 0;
  return Math.max(0, Number(product.stock || 0) + alreadyReserved);
};

export const getProductDepositStockErrors = (items = [], inventory = [], initialRecord = null) => {
  const required = new Map();
  items.forEach((item) => required.set(String(item.productId), (required.get(String(item.productId)) || 0) + Number(item.qty || 0)));
  return Object.fromEntries(items.flatMap((item) => {
    const available = getProductDepositAvailability(item.productId, inventory, initialRecord);
    if (available === null) return [[item.id, 'El producto ya no está disponible. Quitalo o elegí otro.']];
    if (required.get(String(item.productId)) > available) {
      return [[item.id, `Podés apartar hasta ${available} ${item.product_type === 'weight' ? 'g' : 'unidades'}. Revisá la cantidad.`]];
    }
    return [];
  }));
};

export const getProductDepositValidationError = ({ memberId, items = [], depositAmount, paidTotal = 0, isEditing = false }) => {
  if (!memberId) return 'Seleccioná el socio que deja la seña.';
  if (!items.length) return 'Agregá al menos un producto.';
  const itemError = getBudgetItemsValidationError(items);
  if (itemError) return itemError;
  if (items.some((item) => !item.productId || item.isTemporary || item.isCombo || item.isDiscount)) {
    return 'Seleccioná productos del inventario para poder apartarlos.';
  }
  if (items.some((item) => item.product_type !== 'weight' && !Number.isInteger(Number(item.qty)))) {
    return 'Los productos por unidad deben tener cantidades enteras.';
  }
  const total = Math.round(calculateBudgetTotal(items) * 100) / 100;
  if (total <= 0) return 'Los productos deben tener un precio de venta mayor a cero.';
  if (isEditing) return total < Number(paidTotal) ? 'El total no puede ser menor que lo ya abonado.' : '';
  const amount = Number(depositAmount);
  if (!Number.isFinite(amount) || amount <= 0) return 'Ingresá una seña mayor a cero.';
  if (amount > total) return 'La seña no puede superar el total de los productos.';
  return '';
};
