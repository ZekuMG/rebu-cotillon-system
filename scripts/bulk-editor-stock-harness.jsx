import React, { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import BulkEditorView from '../src/views/BulkEditorView';
import '../src/index.css';

const initial = [{ id: 7, title: 'Pino para control de stock', stock: 5, price: 1000, purchasePrice: 500,
  category: 'Navidad', categories: ['Navidad'], product_type: 'quantity', is_active: true }];
window.bulkStockFixture = { saved: [], mode: 'success' };

function Harness() {
  const [inventory, setInventory] = useState(initial);
  window.bulkStockFixture.change = (changes) => setInventory((previous) => previous.map((product) => ({ ...product, ...changes })));
  const save = async (_product, edits) => {
    window.bulkStockFixture.saved.push({ ...edits });
    if (window.bulkStockFixture.mode === 'failure') return undefined;
    await new Promise((resolve) => { window.bulkStockFixture.finish = resolve; });
    setInventory((previous) => previous.map((product) => ({ ...product, price: Number(edits.price) })));
    return true;
  };
  return <BulkEditorView currentUser={{ id: 'fixture', role: 'owner' }} inventory={inventory} categories={['Navidad']}
    canEditInventory canCreateInventory onSaveSingle={save} onSaveBulk={async () => undefined} />;
}

createRoot(document.getElementById('root')).render(<StrictMode><Harness /></StrictMode>);
