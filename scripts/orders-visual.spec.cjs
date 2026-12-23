const { test, expect } = require('playwright/test');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');

const inventory = [
  { id: 1104, title: 'Globo globolandia liso 10" multicolor x50', price: 8600, stock: 22 },
  { id: 1475, title: 'CHOCOLATE COBERTURA AGUILA S/AMARGA x1KG 9297', price: 14800, stock: 3 },
  { id: 270, title: 'CHIPS CHOCOLATE BLANCO LODISER x kg', price: 11.75, stock: 2750, product_type: 'weight' },
];
const items = inventory.map(({ id, title, price, product_type = 'quantity' }, index) => ({
  id: 'item-' + id, product_id: id, title, product_type, quantity: [2, 60, 750][index],
  unit_price: product_type === 'weight' ? price * 1000 : price,
}));
const order = {
  id: '0ec7a5f3-17ba-4f04-af72-1018ade05135', created_at: '2026-12-19T19:00:00Z',
  customer_name: 'Ana Pérez', document_title: 'PEDIDO', pickup_date: '2026-12-23',
  items_snapshot: items.map(item => ({ ...item, _rebu_order_stock_policy: 'deferred_until_completion' })),
  total_amount: 914012.5, deposit_amount: 20000, paid_total: 20000, remaining_amount: 894012.5,
  status: 'Señado', payment_method: 'Efectivo',
  payment_breakdown: [{
    id: 'initial', entryType: 'deposit', createdAt: '2026-12-19T19:00:00Z',
    amount: 20000, lines: [{ method: 'Efectivo', amount: 20000, cashReceived: 20000 }],
  }],
};
const unpaid = {
  ...order, id: 'b62f7bc1-17ba-4f04-af72-1018ade05135', created_at: '2026-12-17T19:00:00Z',
  customer_name: 'Carolina Reyes', document_title: 'Mesa dulce', status: 'Pendiente',
  deposit_amount: 0, paid_total: 0, remaining_amount: order.total_amount, payment_breakdown: [],
};
const budget = {
  id: '30bd9e8a-17ba-4f04-af72-1018ade05135', created_at: '2026-12-18T15:00:00Z',
  customer_name: 'Estela Díaz', document_title: 'PRESUPUESTO', items_snapshot: items,
  total_amount: order.total_amount, payment_method: 'Efectivo',
};

let script, css;
test.beforeAll(async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import './src/index.css';
        import OrdersView from './src/views/OrdersView';
        import { mapBudgetRecords, mapOrderRecords } from './src/utils/cloudMappers';
        createRoot(document.querySelector('main')).render(
          <OrdersView currentUser={{ role: 'owner' }} members={[]} categories={[]} offers={[]}
            inventory={${JSON.stringify(inventory)}}
            orders={mapOrderRecords(${JSON.stringify([order, unpaid])})}
            budgets={mapBudgetRecords(${JSON.stringify([budget])})} />
        );
      `,
    },
    bundle: true, write: false, outfile: 'orders.js', loader: { '.jpg': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  script = outputFiles.find(file => file.path.endsWith('.js')).text;
  const styles = outputFiles.find(file => file.path.endsWith('.css')).text;
  css = (await postcss([tailwind()]).process(styles, { from: 'src/index.css' })).css;
});

async function checkFullText(locator) {
  await expect(locator).toBeInViewport({ ratio: 1 });
  // La caja puede entrar completa aunque el texto esté recortado con puntos suspensivos.
  expect(await locator.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = range.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return range.getClientRects().length === 1 && text.width > 0
      && text.left >= box.left - 0.5 && text.right <= box.right + 0.5;
  })).toBe(true);
}

async function checkDialog(page, opener, title, action, checkFields) {
  await opener.click();
  const dialog = page.getByRole('dialog', { name: title });
  const close = dialog.getByRole('button', { name: /cerrar/i });
  const submit = dialog.getByRole('button', { name: action });
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect(submit).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: /^cancelar$/i })).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate(el => [[innerWidth / 2, 1], [1, innerHeight / 2]]
    .every(([x, y]) => el.parentElement.contains(document.elementFromPoint(x, y))))).toBe(true);
  if (checkFields) await checkFields(dialog);
  await page.keyboard.press('Tab');
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await close.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(submit).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
}

for (const [width, height] of [[1360, 768], [1920, 1080]]) {
  for (const theme of ['light', 'dark']) {
    test(`Pedidos a ${width}×${height} (${theme}) con subtotales, estados y cobros`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.route('**/*', route => route.request().isNavigationRequest() ? route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="es" data-theme="${theme}"><meta charset="utf-8">
          <body data-active-workspace="orders">
            <div class="app-shell flex h-screen overflow-hidden text-sm" data-theme="${theme}">
              <aside class="app-sidebar relative z-40"></aside>
              <div class="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
                <header class="app-topbar"></header>
                <div class="app-workspace-status"></div>
                <main class="app-main-content min-h-0 min-w-0 flex-1"></main>
              </div>
            </div>`,
      }) : route.abort());
      await page.goto('http://orders.invalid/');
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: script });

      const cards = page.locator('.order-record-card');
      const current = cards.filter({ hasText: order.customer_name });
      const quote = cards.filter({ hasText: budget.customer_name });
      const pending = cards.filter({ hasText: unpaid.customer_name });
      const summary = page.locator('.order-summary-panel');
      await expect(current).toHaveAttribute('aria-pressed', 'true');
      await expect(current).toContainText(/señado/i);
      await expect(current).toContainText(/stock pendiente/i);
      await expect(current).not.toContainText(/seleccionado|título:/i);
      await expect(quote).toContainText(/presupuesto/i);
      await expect(quote).not.toContainText(/creado|título:/i);
      await expect(pending).toContainText('Mesa dulce');
      await checkFullText(summary.getByText('ID-0EC7A5F3', { exact: true }));
      await expect(summary.getByText(/^efectivo$/i)).toHaveCount(1);

      const ledger = page.locator('.order-items-ledger');
      const totals = ledger.locator('.order-item-total strong');
      await expect(totals).toHaveCount(items.length);
      expect(await ledger.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      for (const total of await totals.all()) await checkFullText(total);

      const pay = page.getByRole('button', { name: /registrar pago/i });
      await checkDialog(page, pay, /registrar pago/i, /aplicar pago/i, async payment => {
        const amount = payment.getByLabel(/monto a registrar/i);
        await expect(amount).toHaveCount(1);
        await expect(amount).toBeFocused();
        await expect(amount).toHaveValue(String(order.remaining_amount));
      });
      await checkDialog(page, summary.getByRole('button', { name: /editar seña inicial/i }),
        /editar seña inicial/i, /guardar corrección/i);

      await quote.click();
      await checkDialog(page, page.getByRole('button', { name: /convertir a pedido/i }),
        /convertir a pedido/i, /crear pedido/i);
      await pending.click();
      await expect(summary).toContainText(/sin pagos registrados/i);
      await expect(summary).not.toContainText(/efectivo/i);
    });
  }
}
