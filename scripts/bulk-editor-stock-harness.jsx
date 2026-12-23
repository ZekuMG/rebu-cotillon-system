import React, { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import BulkEditorView from '../src/views/BulkEditorView';
import '../src/index.css';

const initial = [{ id: 7, title: 'Pino para control de stock', stock: 5, price: 1000, purchasePrice: 500,
  category: 'Navidad', categories: ['Navidad'], product_type: 'quantity', is_active: true },
  { id: 8, title: 'Confites por peso', stock: 12540, price: 4.0125, purchasePrice: 0,
    category: 'Golosinas', categories: ['Golosinas'], product_type: 'weight', is_active: true }];
window.bulkStockFixture = { saved: [], batches: [], mode: 'success' };

function Harness() {
  const [inventory, setInventory] = useState(initial);
  window.bulkStockFixture.change = (changes) => setInventory((previous) => previous.map((product) => product.id === 7 ? { ...product, ...changes } : product));
  const save = async (editedProduct, edits) => {
    window.bulkStockFixture.saved.push({ ...edits });
    if (window.bulkStockFixture.mode === 'failure') return undefined;
    await new Promise((resolve) => { window.bulkStockFixture.finish = resolve; });
    setInventory((previous) => previous.map((product) => product.id === editedProduct.id ? { ...product, price: Number(edits.price) } : product));
    return true;
  };
  const saveBulk = async (items) => {
    window.bulkStockFixture.batches.push(items.map(({ product }) => product.id));
    return false;
  };
  return <BulkEditorView currentUser={{ id: 'fixture', role: 'owner' }} inventory={inventory} categories={['Navidad', 'Golosinas']}
    canEditInventory canCreateInventory onSaveSingle={save} onSaveBulk={saveBulk} />;
}

createRoot(document.getElementById('root')).render(<StrictMode><Harness /></StrictMode>);
