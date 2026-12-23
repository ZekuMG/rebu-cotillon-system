import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AddProductModal, EditProductModal, DeleteProductModal } from '../src/components/modals/ProductModals';
import ClientsView from '../src/views/ClientsView';
import { BarcodeDuplicateModal } from '../src/components/modals/BarcodeModals';
import { MemberIdentityPanel } from '../src/components/modals/MemberIdentityPanel';

const initialProduct = { id: 40, title: 'Globos metalizados surtidos', barcode: '7790000040', product_type: 'quantity',
  categories: ['Cotillón'], stock: 12, price: 123.45, purchasePrice: 50, expiration_date: '2027-02-28', image: '', is_active: true };
const emptyProduct = () => ({ title: '', barcode: '', product_type: 'quantity', categories: [], stock: '', price: '', purchasePrice: '', expiration_date: null, image: '' });
const initialMembers = [{ id: 10, memberNumber: 124, name: 'Ana Pérez', dni: '30111222', phone: '1123456789', email: 'ana@example.com',
  points: 120, extraInfo: 'Contacto por la tarde', createdAt: '2026-11-24T12:00:00Z' }];
const categories = ['Cotillón', 'Descartables', 'Fiesta'];
const user = { id: 'local-admin', role: 'admin', name: 'Operador de prueba' };

function Harness() {
  const [mode, setMode] = useState('products');
  const [creating, setCreating] = useState(false);
  const [product, setProduct] = useState(null);
  const [newItem, setNewItem] = useState(emptyProduct);
  const [editReason, setEditReason] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [barcodeMatch, setBarcodeMatch] = useState(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [members, setMembers] = useState(initialMembers);
  const [uploading, setUploading] = useState(false);
  const [dark, setDark] = useState(false);
  window.catalogCalls ??= [];
  const save = async (kind, data) => {
    window.catalogCalls.push({ kind, data });
    if (window.holdCatalogSave) await new Promise((resolve) => { window.releaseCatalogSave = resolve; });
    return data;
  };
  const upload = async (file, editing) => {
    setUploading(true);
    await save('image', { type: file.type, size: file.size, name: file.name });
    const image = URL.createObjectURL(file);
    if (editing) setProduct((previous) => ({ ...previous, image }));
    else setNewItem((previous) => ({ ...previous, image }));
    setUploading(false);
    return image;
  };
  return <>
    <nav aria-label="Prueba local" style={{ height: 40, display: 'flex', gap: 16, alignItems: 'center', padding: '0 12px', background: '#102033', color: '#fff', fontSize: 12 }}>
      <button onClick={() => { setMode('products'); setNewItem(emptyProduct()); setCreating(true); }}>Crear producto</button>
      <button onClick={() => { setMode('products'); setProduct({ ...initialProduct }); }}>Editar producto</button>
      <button onClick={() => { setMode('products'); setProduct({ ...initialProduct, product_type: 'weight', price: 1.25, purchasePrice: 0.5, stock: 1000 }); }}>Editar peso</button>
      <button onClick={() => setMode('members')}>Socios</button>
      <button onClick={() => setMode('member-pos')}>Alta desde POS</button>
      <button onClick={() => { document.documentElement.dataset.theme = dark ? 'light' : 'dark'; setDark(!dark); }}>Tema</button>
    </nav>
    <main style={{ height: 'calc(100dvh - 40px)', padding: 12, background: 'var(--rebu-canvas)' }}>
      {mode === 'members' && <ClientsView members={members} transactions={[]} dailyLogs={[]} currentUser={user} checkExpirations={() => {}}
        addMember={async (data) => { await save('member-create', data); const member = { ...data, id: 99, memberNumber: 125, createdAt: '2026-11-24T14:00:00Z' }; setMembers((previous) => [...previous, member]); return member; }}
        updateMember={async (id, data) => { await save('member-update', { id, ...data }); setMembers((previous) => previous.map((member) => member.id === id ? { ...member, ...data } : member)); return { id, ...data }; }}
        deleteMember={() => {}} />}
    </main>
    <MemberIdentityPanel isOpen={mode === 'member-pos'} initialMode="guest" onClose={() => setMode('members')}
      onCreateClient={async (data) => { await save('member-pos-create', data); return { ...data, id: 100, memberNumber: 126 }; }} />
    <AddProductModal isOpen={creating} onClose={() => setCreating(false)} newItem={newItem} setNewItem={setNewItem} categories={categories}
      inventory={[initialProduct]} isUploadingImage={uploading} onImageUpload={upload} onDuplicateBarcode={(match) => { window.catalogCalls.push({ kind: 'barcode', data: match.id }); setBarcodeMatch(match); }}
      onAdd={async (event, data) => { await save('product-create', { ...data, prevented: event.defaultPrevented }); setCreating(false); }} />
    <EditProductModal product={product} setEditingProduct={setProduct} onClose={() => setProduct(null)} categories={categories} inventory={[initialProduct]}
      currentUser={user} editReason={editReason} setEditReason={setEditReason} onImageUpload={upload} isUploadingImage={uploading}
      onSave={async (event, data) => { await save('product-update', { ...data, editReason, prevented: event.defaultPrevented }); setProduct(null); }}
      onDuplicate={(data) => window.catalogCalls.push({ kind: 'duplicate', data: data.id })} onDeleteProduct={setDeleting} />
    <DeleteProductModal product={deleting} reason={deleteReason} setReason={setDeleteReason} onClose={() => setDeleting(null)} onConfirm={async () => { await save('delete', { id: deleting.id, reason: deleteReason }); setDeleting(null); setProduct(null); }} />
    <BarcodeDuplicateModal isOpen={Boolean(barcodeMatch)} existingProduct={barcodeMatch} onKeepExisting={() => setBarcodeMatch(null)} onReplaceBarcode={() => setBarcodeMatch(null)} />
  </>;
}

createRoot(document.getElementById('root')).render(<Harness />);
