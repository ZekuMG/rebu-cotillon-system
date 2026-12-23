// Isolated lifecycle fixtures: the browser decides when each save resolves.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import ProductDepositModal from '../src/components/ProductDepositModal';
import ProductDepositPaymentModal from '../src/components/ProductDepositPaymentModal';
import { NotificationModal } from '../src/components/modals/NotificationModal';

window.depositHarness = { saves: 0, closes: 0, mode: 'reject', release: null };
function Harness() {
  const [open, setOpen] = useState(null);
  const [amount, setAmount] = useState('200');
  const [stock, setStock] = useState(2);
  const [notice, setNotice] = useState(false);
  window.depositHarness.setStock = setStock;
  const save = async () => {
    const fixture = window.depositHarness;
    fixture.saves++;
    await new Promise((resolve) => { fixture.release = resolve; });
    if (fixture.mode === 'reject') { setNotice(true); throw new Error('No se pudo conectar. Intentá nuevamente.'); }
    if (fixture.mode === 'empty') return null;
    return { id: 'saved' };
  };
  const close = () => { window.depositHarness.closes++; setOpen(null); };
  const payment = (error) => <label>Monto de prueba<input type="number" aria-label="Monto de prueba" value={amount} onChange={(event) => setAmount(event.target.value)} />{error && <span role="alert">{error}</span>}</label>;
  return <><button type="button" onClick={() => setOpen('create')}>Probar alta</button><button type="button" onClick={() => setOpen('payment')}>Probar cobro</button>
    <NotificationModal isOpen={notice} onClose={() => setNotice(false)} type="error" title="No se pudo guardar" message="Intentá nuevamente." />
    {open === 'create' && <ProductDepositModal members={[{ id: 1, name: 'Socio de prueba', memberNumber: '001' }]} inventory={[{ id: 1, title: 'Producto de prueba', price: 1000, stock }]} depositAmount={amount} renderPayment={(_, error) => payment(error)} onSave={save} onClose={close} />}
    {open === 'payment' && <ProductDepositPaymentModal record={{ customerName: 'Socio de prueba', remainingAmount: 1000 }} amount={amount} renderPayment={payment} validatePayment={() => Number(amount) > 0 ? '' : 'Ingresá un monto positivo.'} onSave={async () => { const result = await save(); if (result) close(); return result; }} onClose={close} />}
  </>;
}
createRoot(document.getElementById('root')).render(<Harness />);
