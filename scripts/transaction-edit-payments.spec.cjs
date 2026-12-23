const { test, expect } = require('playwright/test');
const { build } = require('esbuild');

test.use({ locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' });

let bundle;
test.beforeAll(async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React, { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { EditTransactionModal } from './src/components/modals/TransactionModals';
        import { getPaymentLineSurcharge, normalizePaymentBreakdown } from './src/utils/paymentBreakdown';

        const inventory = [
          { id: 1, title: 'Guirnalda', product_type: 'quantity', price: 3500, stock: 10 },
          { id: 2, title: 'Vela extra', product_type: 'quantity', price: 800, stock: 10 },
        ];
        const sale = {
          id: 888, date: '24/11/26', time: '11:00:00', items: [{ ...inventory[0], qty: 1 }],
          payment: 'Efectivo', installments: 0, total: 3500, cashReceived: 4000, cashChange: 500,
          // Como en Historial, ya vienen calculados chargedAmount, surcharge y cashChange.
          paymentBreakdown: normalizePaymentBreakdown([{ method: 'Efectivo', amount: 3500, cashReceived: 4000 }]),
        };
        window.creditSurcharge = amount => getPaymentLineSurcharge({ method: 'Credito', amount });
        function Editor() {
          const [transaction, setTransaction] = useState(sale);
          const [reason, setReason] = useState('');
          window.draft = transaction;
          return <EditTransactionModal transaction={transaction} setEditingTransaction={setTransaction}
            inventory={inventory} editReason={reason} setEditReason={setReason}
            onClose={() => {}} onSave={() => { throw Error('Solo previsualización'); }} />;
        }
        createRoot(document.querySelector('main')).render(<Editor />);
      `,
    },
    bundle: true, write: false, define: { 'process.env.NODE_ENV': '"production"' },
  });
  bundle = outputFiles[0].text;
});

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => route.abort());
  await page.setContent('<style>.hidden { display: none }</style><main></main>');
  await page.addScriptTag({ content: bundle });
});

const money = amount => '$' + amount.toLocaleString('es-AR', {
  minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2,
});
const itemRow = (page, title) => page.getByTitle(title, { exact: true }).locator('xpath=../..');
const displayedAmount = (page, label) => page.locator('p').filter({ hasText: new RegExp('^' + label + '$') })
  .locator('..').locator('.fancy-price');

async function checkPreview(page, subtotal, lines) {
  const sum = key => lines.reduce((total, line) => total + line[key], 0);
  const total = sum('chargedAmount');
  if (subtotal === total) await expect(displayedAmount(page, 'Subtotal')).toHaveCount(0);
  else await expect(displayedAmount(page, 'Subtotal')).toHaveText(money(subtotal));
  await expect(displayedAmount(page, 'Total')).toHaveText(money(total));
  for (const [index, line] of lines.entries()) {
    const method = page.getByLabel('Medio de pago ' + (index + 1), { exact: true });
    await expect(method).toHaveValue(line.method);
    if (lines.length > 1 && index === 0) {
      await expect(page.getByLabel('Importe del primer pago')).toHaveValue(String(line.amount));
    } else {
      await expect(method.locator('..').locator('.fancy-price')).toHaveText(money(line.amount));
    }
  }
  await expect(page.locator('p').filter({ hasText: /^Cobra / })).toHaveText(
    lines.filter(line => line.amount !== line.chargedAmount).map(line => 'Cobra ' + money(line.chargedAmount))
  );
  expect(await page.evaluate(() => window.draft)).toMatchObject({
    total, cashReceived: sum('cashReceived'), cashChange: sum('cashChange'), paymentBreakdown: lines,
  });
}

const cash = (amount, cashReceived = amount) => ({
  method: 'Efectivo', amount, chargedAmount: amount, surcharge: 0, cashReceived,
  cashChange: Math.max(cashReceived - amount, 0),
});

test('Modificar venta recalcula total, faltante y vuelto al agregar, cambiar cantidades y quitar', async ({ page }) => {
  const save = page.getByRole('button', { name: 'Guardar y Aplicar Cambios' });
  const received = page.getByLabel('Recibido');
  await checkPreview(page, 3500, [cash(3500, 4000)]);
  await page.getByRole('textbox', { name: 'Buscar producto para agregar a la venta' }).fill('vela');
  await page.getByRole('button', { name: /Vela extra/ }).click();
  await checkPreview(page, 4300, [cash(4300, 4000)]);
  await expect(displayedAmount(page, 'Falta')).toHaveText('$300');
  await expect(save).toBeDisabled();

  await received.fill('5000');
  await checkPreview(page, 4300, [cash(4300, 5000)]);
  await expect(displayedAmount(page, 'Cambio')).toHaveText('$700');
  await expect(save).toBeEnabled();

  const extra = itemRow(page, 'Vela extra');
  await extra.getByRole('spinbutton').fill('2');
  await checkPreview(page, 5100, [cash(5100, 5000)]);
  await expect(displayedAmount(page, 'Falta')).toHaveText('$100');
  await expect(save).toBeDisabled();
  await extra.getByRole('button').click();
  await checkPreview(page, 3500, [cash(3500, 5000)]);
  await expect(displayedAmount(page, 'Cambio')).toHaveText('$1.500');
  await expect(save).toBeEnabled();
});

test('Modificar venta actualiza el recargo sobre la parte a crédito al dividir y reunificar', async ({ page }) => {
  const method = page.getByRole('combobox').first();
  const fee = page.getByText(/Recargo cr[eé]dito/i).locator('.fancy-price');
  const checkCredit = async (subtotal, credit) => {
    const surcharge = await page.evaluate(amount => window.creditSurcharge(amount), credit);
    expect(surcharge).toBeGreaterThan(0);
    const lines = [{
      method: 'Credito', amount: credit, chargedAmount: credit + surcharge, surcharge,
      cashReceived: 0, cashChange: 0,
    }];
    if (subtotal > credit) lines.push(cash(subtotal - credit));
    await checkPreview(page, subtotal, lines);
    await expect(fee).toHaveText(money(surcharge));
  };
  await method.selectOption('Credito');
  await checkCredit(3500, 3500);
  await page.getByRole('button', { name: 'Dividir pago' }).click();
  await checkCredit(3500, 1750);
  await method.locator('..').getByRole('spinbutton').fill('1200');
  await checkCredit(3500, 1200);
  await itemRow(page, 'Guirnalda').getByRole('spinbutton').fill('2');
  await checkCredit(7000, 1200);
  await page.getByRole('button', { name: 'Pasar a un solo pago' }).click();
  await checkCredit(7000, 7000);
  await method.selectOption('Efectivo');
  await checkPreview(page, 7000, [cash(7000)]);
  await expect(fee).toHaveCount(0);
});
