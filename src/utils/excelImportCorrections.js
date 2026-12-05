import { buildExcelImportRowSignature } from './excelImportIdentity.js';
import { calculateExcelImportStockDelta, isSafeExcelImportNumber } from './excelImportNumbers.js';
import { getExcelImportApplications, productHasExcelImportApplication } from './productLifecycle.js';

export const getExcelImportSourceSignature = (row) => buildExcelImportRowSignature({
  fileFingerprint: row?.entry?.fileFingerprint,
  rowNumber: row?.entry?.rowNumber,
});

export const getExcelImportAppliedQuantity = (product, signature) => {
  const application = getExcelImportApplications(product).find((item) => item.signature === signature);
  const quantity = application?.stockQuantity;
  return typeof quantity === 'number' && isSafeExcelImportNumber(quantity, { min: 0 }) ? quantity : null;
};

export const getExcelImportCorrectionQuantity = (row) => {
  const quantity = getExcelImportAppliedQuantity(row.product, getExcelImportSourceSignature(row));
  if (quantity !== null) return quantity;
  const recovered = row.recoveredStockQuantity;
  return typeof recovered === 'number' && isSafeExcelImportNumber(recovered, { min: 0 }) ? recovered : null;
};

// A correction has its own durable identity. Reusing the purchase identity would
// make the write look like a retry of an already confirmed import.
export const beginExcelImportCorrection = (row, stockEdited = false) => {
  if (!row.applied && !row.correctionSignature) return row;
  return {
    ...row,
    applied: false,
    correctionSignature: !row.applied && row.correctionSignature
      ? row.correctionSignature
      : `${getExcelImportSourceSignature(row)}:edit:${globalThis.crypto.randomUUID()}`,
    stockCorrectionEdited: (!row.applied && row.stockCorrectionEdited) || stockEdited,
    recoveredStockQuantity: row.applied ? null : row.recoveredStockQuantity,
  };
};

export const getExcelImportPendingStockDelta = (row) => {
  if (row.applied) return 0;
  const quantity = calculateExcelImportStockDelta(row.entry);
  if (!row.correctionSignature) return quantity;
  const appliedQuantity = getExcelImportCorrectionQuantity(row);
  // Legacy confirmations do not say how many units this purchase contributed.
  // Never infer that quantity from today's stock, which can include later sales.
  return row.stockCorrectionEdited && appliedQuantity !== null ? quantity - appliedQuantity : 0;
};

export const buildExcelImportApplications = (row) => {
  const source = {
    signature: getExcelImportSourceSignature(row),
    fileFingerprint: row.entry.fileFingerprint,
    rowNumber: row.entry.rowNumber,
    code: row.entry.code,
    description: row.entry.description,
  };
  const previousQuantity = getExcelImportCorrectionQuantity(row);
  const stockQuantity = row.approvals.stock ? calculateExcelImportStockDelta(row.entry)
    : row.correctionSignature ? previousQuantity : 0;
  if (stockQuantity !== null) source.stockQuantity = stockQuantity;
  return row.correctionSignature ? [source, { ...source, signature: row.correctionSignature }] : [source];
};

export const validateExcelImportStockCorrection = (product, correction, stockDelta, recoveredQuantity = null) => {
  const storedQuantity = getExcelImportAppliedQuantity(product, correction.signature);
  const appliedQuantity = storedQuantity ?? recoveredQuantity;
  if (!productHasExcelImportApplication(product, correction.signature)
    || appliedQuantity === null || appliedQuantity !== correction.appliedQuantity
    || !isSafeExcelImportNumber(appliedQuantity, { min: 0 })
    || !isSafeExcelImportNumber(correction.targetQuantity, { min: 0 })
    || correction.targetQuantity - appliedQuantity !== stockDelta) {
    throw new Error('La cantidad aplicada de esta fila cambio. Actualiza el Excel y volve a revisar el stock.');
  }
};

// Older confirmations have no quantity. Recover it from the matching audit
// entry, never from the current inventory (which may include later sales).
export const recoverExcelImportQuantityFromLogs = (product, signature, logs = []) => {
  const applications = getExcelImportApplications(product).filter((item) => !item.signature.includes(':edit:'));
  const application = applications.find((item) => item.signature === signature);
  const appliedAt = Date.parse(application?.firstAppliedAt ?? application?.appliedAt);
  if (!Number.isFinite(appliedAt)) return null;
  const matches = [];
  for (const log of logs) {
    const timestamp = Date.parse(log.created_at ?? log.date);
    const distance = Math.abs(timestamp - appliedAt);
    if (!Number.isFinite(distance) || distance > 5 * 60 * 1000) continue;
    let details = log.details;
    if (typeof details === 'string') {
      try { details = JSON.parse(details); } catch { continue; }
    }
    if (!details) continue;
    if (log.action === 'Importacion Excel Productos') {
      const items = (details.items || []).filter((item) => String(item.id) === String(product.id)
        && (!application.code || String(item.importedCode) === String(application.code)));
      if (items.length !== 1 || items[0].consolidatedRows?.length > 1) continue;
      const item = items[0];
      const quantity = item.approvals?.stock
        ? Number(item.after?.stock) - Number(item.before?.stock) : 0;
      if (isSafeExcelImportNumber(quantity, { min: 0 })) matches.push({ quantity, distance, priority: 0 });
    } else if (log.action === 'Alta de Producto' && details.source === 'excel_import'
      && !applications.some((item) => Date.parse(item.firstAppliedAt ?? item.appliedAt) < appliedAt)
      && (!application.code || String(details.barcode) === String(application.code))
      && String(details.id) === String(product.id) && typeof details.stock === 'number'
      && isSafeExcelImportNumber(details.stock, { min: 0 })) {
      matches.push({ quantity: details.stock, distance, priority: 1 });
    }
  }
  matches.sort((a, b) => a.priority - b.priority || a.distance - b.distance);
  // An ambiguous audit trail must not silently choose a different purchase.
  if (matches.length > 1 && matches[0].priority === matches[1].priority) return null;
  return matches[0]?.quantity ?? null;
};
