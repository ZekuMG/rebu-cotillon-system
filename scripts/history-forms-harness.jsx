import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import HistoryView from '../src/views/HistoryView';
import ReportsHistoryView from '../src/views/ReportsHistoryView';
import { ExpenseModal } from '../src/components/modals/ExpenseModal';
import { EditTransactionModal } from '../src/components/modals/TransactionModals';
import SaleDocumentationDialog from '../src/components/history/SaleDocumentationDialog';

const user = { id: 'operator', name: 'Caja principal', role: 'admin' };
const products = Array.from({ length: 5000 }, (_, index) => ({
  id: index + 2,
  title: `${index % 2 ? 'Vela dorada' : 'Globo de látex azul'} ${index + 1}`,
  barcode: String(7790000000000 + index),
  price: 250,
  stock: 15,
}));
const transactions = Array.from({ length: 54 }, (_, index) => ({
  id: 5400 + index, date: '24/11/2026', timestamp: '10:24:00',
  createdAt: '2026-11-24T13:24:00Z', total: 12500 + index * 100,
  payment: 'Efectivo', user: user.name, userId: user.id, userRole: 'admin',
  status: 'completed', items: [{ id: 1, title: 'Globos metalizados surtidos', qty: 2, price: 6250 }],
  client: index % 2 ? { name: 'María del Carmen Rodríguez Fernández', memberNumber: 124 } : null,
}));
const expenses = Array.from({ length: 54 }, (_, index) => ({
  id: 8400 + index, expense_date: '2026-11-24', created_at: '2026-11-24T14:30:00Z',
  amount: 1500 + index * 10, category: 'Gastos Operativos', paymentMethod: 'Efectivo',
  description: index ? `Reposición de insumos ${index}` : 'Pago de servicios y reposición de artículos del mostrador',
  user: user.name, userRole: 'admin',
}));
expenses.push({ ...expenses[0], id: 8500, description: 'Test de gastos excluido' });
const closures = [{
  id: 321, date: '2026-11-24', openTime: '09:00', closeTime: '13:00',
  totalSales: 125000, netProfit: 43000, user: user.name, type: 'Manual',
  newClientsCount: 3, itemsSold: [], newClients: [], paymentTotals: {},
}, {
  id: 320, date: '2026-11-23', openTime: '09:00', closeTime: '18:00',
  totalSales: 245000, netProfit: 87000, user: 'Sistema', type: 'Automático',
  newClientsCount: 2, itemsSold: [], newClients: [], paymentTotals: {},
}];

// The build replaces the client with a local object. Only a download returns file bytes.
const documents = new Map();
const pagedCloud = location.search === '?pages';
const cloudPage = location.search === '?cloud' || pagedCloud;
window.fixturePageCalls = 0;
window.fixturePageRequests = [];
window.fixturePageTotal = 35500;
const salesRows = transactions.slice(pagedCloud ? 0 : -2).reverse().map(tx => ({
  id: tx.id, created_at: tx.createdAt, total: tx.total, payment_method: tx.payment,
  user_name: tx.user, user_role: tx.userRole, user_id: tx.userId, status: tx.status,
  sale_items: [{ product_id: 1, product_title: tx.items[0].title, quantity: 2, unit_price: 6250 }],
}));
window.fixtureFrom = table => {
  const query = {
    select: () => query, in: () => query, order: () => query, limit: () => query,
    data: table === 'sales' ? salesRows : [],
  };
  return query;
};
window.fixtureDocumentSaves = [];
async function documentationRpc(action, params) {
  if (action === 'sales_history_orphan_log_ids') return { data: [] };
  if (action === 'sales_history_page') {
    window.fixturePageCalls++;
    if (pagedCloud) {
      window.fixturePageRequests.push([params.p_offset, params.p_ascending, params.p_tokens]);
      const matching = salesRows.filter(row => !params.p_tokens || params.p_tokens.includes(String(row.id)));
      if (params.p_ascending) matching.reverse();
      return { data: {
        sale_ids: matching.slice(params.p_offset, params.p_offset + params.p_limit).map(row => row.id),
        total_count: matching.length, match_count: matching.length,
        total_amount: matching.reduce((sum, row) => sum + row.total, 0),
      } };
    }
    return { data: {
      sale_ids: salesRows.map(row => row.id), total_count: 2, match_count: 2, total_amount: window.fixturePageTotal,
    } };
  }
  if (action === 'sale_documentation_ids') {
    return { data: params.p_sale_ids.filter((id) => {
      const record = documents.get(Number(id));
      return record?.note || record?.files.length;
    }) };
  }
  const id = Number(params.p_sale_id);
  const record = documents.get(id) || { revision: 0, note: '', files: [] };
  if (action === 'get_sale_documentation') {
    if (window.fixtureDocumentLoadError) return { error: { code: 'PGRST202' } };
    const files = record.files.map(({ id, name, size }) => ({ id, name, size }));
    return { data: { ...record, files, editable: !window.fixtureReadOnly } };
  }
  if (action === 'download_sale_attachment') {
    return { data: record.files.find((file) => file.id === params.p_file_id)?.content };
  }
  if (action !== 'save_sale_documentation') throw new Error(`Unexpected fixture RPC: ${action}`);
  window.fixtureDocumentSaves.push(params);
  if (window.fixtureHoldDocuments) await new Promise((resolve) => { window.fixtureReleaseDocuments = resolve; });
  if (params.p_revision !== record.revision || window.fixtureConflict) {
    return { error: { code: '40001', message: 'La documentación cambió.' } };
  }
  const files = record.files.filter((file) => !params.p_remove_ids.includes(file.id));
  for (const { name, content } of params.p_files) {
    files.push({ id: crypto.randomUUID(), name, content, size: atob(content).length });
  }
  const revision = record.revision + 1;
  documents.set(id, { revision, note: params.p_note, files });
  return { data: revision };
}
window.fixtureRpc = (action, params) => {
  const request = documentationRpc(action, params);
  request.abortSignal = () => request;
  return request;
};

function Harness() {
  const [view, setView] = useState('history');
  const [hidden, setHidden] = useState(false);
  const [localSales, setLocalSales] = useState(transactions);
  const [reports, setReports] = useState(closures);
  window.fixtureSetHidden = setHidden;
  window.fixtureTrimCache = () => setLocalSales(previous => previous.slice(1));
  window.fixtureSetReports = setReports;
  const [expense, setExpense] = useState(null);
  const [editing, setEditing] = useState(null);
  const [testSearch, setTestSearch] = useState(false);
  const [reason, setReason] = useState('');
  const [documentationTx, setDocumentationTx] = useState(null);
  const [offline, setOffline] = useState(false);
  window.fixtureSetOffline = setOffline;
  const [revision, setRevision] = useState(0);
  const [dark, setDark] = useState(false);
  window.fixtureSaveCalls ??= [];
  return <>
    <nav aria-label="Prueba local" style={{ height: 40, display: 'flex', gap: 16, alignItems: 'center', padding: '0 12px', background: '#102033', color: '#fff', fontSize: 12 }}>
      <button onClick={() => setView('history')}>Historiales</button>
      <button onClick={() => setView('reports')}>Cierres</button>
      <button onClick={() => { document.documentElement.dataset.theme = dark ? 'light' : 'dark'; setDark(!dark); }}>Tema</button>
    </nav>
    <main hidden={hidden} style={{ height: 'calc(100dvh - 40px)', padding: 12, background: 'var(--rebu-canvas)' }}>
      {view === 'history' ? <HistoryView
        transactions={localSales} expenses={expenses} inventory={[]} members={[]} dailyLogs={[]}
        currentUser={user} userCatalog={[user]} enableCloudFeed={cloudPage && !offline} isActive={cloudPage && !hidden}
        onSoftReload={cloudPage ? async () => {} : undefined}
        onEditTransaction={setEditing} onOpenSaleDocumentation={setDocumentationTx} documentationRevision={revision}
        onOpenExpenseModal={() => setExpense({})} onViewExpense={setExpense}
      /> : <ReportsHistoryView pastClosures={reports} members={[]} />}
    </main>
    {editing && <EditTransactionModal transaction={editing} setEditingTransaction={setEditing}
      inventory={products} onTestSearchChange={setTestSearch}
      editReason={reason} setEditReason={setReason} onClose={() => setEditing(null)}
      onOpenSaleDocumentation={setDocumentationTx} documentationOpen={Boolean(documentationTx)}
      onSave={() => { throw new Error('Documentation must not modify the financial transaction'); }} />}
    {testSearch && <span>Compra de prueba</span>}
    {documentationTx && <SaleDocumentationDialog transaction={documentationTx} currentUser={user}
      offline={offline} ensureSession={async () => true} onClose={() => setDocumentationTx(null)}
      onSaved={() => setRevision((value) => value + 1)} />}
    <ExpenseModal isOpen={expense !== null} onClose={() => setExpense(null)} initialExpense={expense}
      mode={expense?.id ? 'edit' : 'create'} onSave={async (record) => {
        window.fixtureSaveCalls.push(record);
        if (window.fixtureHoldSave) await new Promise((resolve) => { window.fixtureReleaseSave = resolve; });
        return record;
      }} />
  </>;
}

createRoot(document.getElementById('root')).render(<Harness />);
