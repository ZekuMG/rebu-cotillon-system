import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import BulkExcelImportView from '../src/components/BulkExcelImportView';
import { recordExcelImportApplication } from '../src/utils/productLifecycle';
import { recoverExcelImportQuantityFromLogs, validateExcelImportStockCorrection } from '../src/utils/excelImportCorrections';
import '../src/index.css';

const fingerprint = new URLSearchParams(location.search).get('fingerprint');
const initialProduct = {
  id: 71, title: 'BOA CONFIRMACION ANTIGUA', barcode: 'BOA-ANTIGUA', category: 'Globos',
  product_type: 'quantity', stock: 5, purchasePrice: 6321, price: 12650,
  supplierLinks: recordExcelImportApplication({}, {
    signature: `excel-v1:${fingerprint}:2`, fileFingerprint: fingerprint, rowNumber: 2,
  }),
};

function Harness() {
  const [product, setProduct] = useState(initialProduct);
  return <main style={{ height: '100vh' }}>
    <output data-testid="saved-stock">{product.stock}</output>
    <BulkExcelImportView inventory={[product]} categories={['Globos']} canEditInventory
      onResolveAppliedQuantity={(_id, signature) => recoverExcelImportQuantityFromLogs(product, signature, [{
        action: 'Alta de Producto', created_at: new Date().toISOString(),
        details: { id: 71, source: 'excel_import', stock: 1 },
      }])}
      onApplyImport={async (rows) => {
        const row = rows[0];
        validateExcelImportStockCorrection(product, row.stockCorrection, row.quantity, 1);
        window.lastCorrection = row;
        const supplierLinks = row.importApplications.reduce((links, application) => (
          recordExcelImportApplication(links, application)
        ), product.supplierLinks);
        const next = { ...product, stock: product.stock + row.quantity, supplierLinks };
        setProduct(next);
        return { appliedRowIds: [row.rowId], undoItems: [{ ...row,
          before: { ...product }, after: { ...next } }] };
      }} />
  </main>;
}

createRoot(document.getElementById('root')).render(<Harness />);
