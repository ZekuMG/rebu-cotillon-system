const { test, expect } = require('playwright/test');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwindcss = require('tailwindcss');

// Un listado que atraviesa varios lotes y termina con un lote incompleto.
const total = 91;
let script, css;
test.beforeAll(async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import './src/index.css';
        import Clients from './src/views/ClientsView';
        import Orders from './src/views/OrdersView';
        import Agenda from './src/views/AgendaView';
        import Bulk from './src/views/BulkEditorView';
        const root = createRoot(document.querySelector('main'));
        const members = Array.from({ length: ${total} }, (_, i) => ({
          id: i + 1, name: 'Ficha ' + String(i + 1).padStart(3, '0'), memberNumber: i + 1,
          createdAt: new Date(Date.UTC(2025, 10, 1) - i * 3600000).toISOString(),
        }));
        const props = {
          currentUser: { role: 'owner' }, members, categories: ['Prueba'], offers: [], budgets: [],
          inventory: members.map(m => ({ id: m.id, title: m.name, price: 1000, purchasePrice: 500,
            stock: 20, category: 'Prueba', categories: ['Prueba'], product_type: 'quantity' })),
          orders: members.map(m => ({ id: m.id, memberId: m.id, createdAt: m.createdAt,
            itemsSnapshot: [
              { id: 'actual', product_id: m.id, title: 'Nombre anterior', quantity: 1, unit_price: 500 },
              { id: 'legado', title: '  FICHA 002  ', quantity: 1, unit_price: 500 },
            ],
            status: 'Pendiente', totalAmount: 1000, remainingAmount: 1000 })),
          contacts: members.map(m => ({ ...m, contactType: 'supplier', isActive: true })),
        };
        window.openSection = (name, transactions, inventory = props.inventory) => {
          const View = { clients: Clients, agenda: Agenda, orders: Orders, 'bulk-editor': Bulk }[name];
          document.body.dataset.activeWorkspace = name;
          root.render(<View {...props} transactions={transactions} inventory={inventory} />);
        };
      `,
    },
    bundle: true, write: false, outfile: 'lists.js', loader: { '.jpg': 'dataurl' },
    define: {
      'process.env.NODE_ENV': '"production"',
      'import.meta.env': JSON.stringify({ VITE_SUPABASE_URL: 'https://lists.invalid', VITE_SUPABASE_ANON_KEY: 'fixture' }),
    },
  });
  script = outputFiles.find(file => file.path.endsWith('.js')).text;
  const styles = outputFiles.find(file => file.path.endsWith('.css')).text;
  css = (await postcss([tailwindcss()]).process(styles, { from: 'src/index.css' })).css;
});

for (const [width, height] of [[1366, 768], [1920, 1440]]) {
  test(`Los listados llegan al último registro y reinician el scroll a ${width}×${height}`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width, height });
    await page.route('**/*', route => route.request().isNavigationRequest() ? route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="es" data-theme="light"><meta charset="utf-8"><body>
        <main class="app-main-content" style="margin-left:var(--app-sidebar-width);
          height:calc(100vh - var(--app-topbar-height) - 32px)"></main>`,
    }) : route.abort());
    await page.goto('http://lists.invalid/');
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: script });

    const sections = [
      ['clients', '.clients-view tbody tr', page.getByPlaceholder(/Buscar por Nombre/i)],
      ['agenda', '.agenda-table tbody tr', page.getByLabel('Buscar contactos en la agenda')],
      ['orders', '.order-record-card', page.getByLabel('Buscar pedidos y presupuestos')],
      ['bulk-editor', '.bulk-editor-product-row', page.getByPlaceholder('Buscar producto...', { exact: true })],
    ];
    for (const [section, selector, search] of sections) {
      await test.step(section, async () => {
        await page.evaluate(name => window.openSection(name), section);
        const rows = page.locator(selector);
        await expect(rows.first()).toContainText('Ficha 001');
        const scroll = rows.first().locator('xpath=../..');
        const scroller = section === 'orders' ? scroll : scroll.locator('..');
        await expect.poll(() => scroller.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
        expect(await rows.count()).toBeLessThan(total);
        if (section === 'bulk-editor') await page.locator('thead button').first().click();
        for (let count = await rows.count(); count < total; count = await rows.count()) {
          await scroller.evaluate(el => { el.scrollTop = el.scrollHeight; });
          await expect(rows.nth(count)).toBeAttached();
        }
        await expect(rows).toHaveCount(total);
        await rows.last().scrollIntoViewIfNeeded();
        await expect(rows.last()).toBeInViewport();
        await expect(rows.last()).toContainText('Ficha 091');
        if (section === 'orders') {
          await rows.last().click();
          await expect(rows.last()).toHaveAttribute('aria-pressed', 'true');
          const lines = page.locator('.order-item-row');
          await expect(lines).toHaveText([/Disp\. 20 u\./, /Disp\. 20 u\./]);
          await page.evaluate(() => window.openSection('orders', undefined, [
            { id: 91, title: 'Nombre nuevo', stock: 7 },
            { id: 2, title: 'Ficha 002', stock: 15 },
          ]));
          await expect(lines).toHaveText([/Disp\. 7 u\./, /Disp\. 15 u\./]);
          await expect(rows.last()).toHaveAttribute('aria-pressed', 'true');
        }
        if (section === 'bulk-editor') {
          await expect(rows.last()).toHaveClass(/is-selected/);
          await rows.last().locator('input').nth(1).fill('1250');
        }
        await search.fill('Ficha 001');
        await expect(rows).toHaveCount(1);
        await expect(rows.first()).toContainText('Ficha 001');
        await expect(rows.first()).toBeInViewport();
        if (section === 'clients') {
          await expect(rows.first()).toContainText('No registra compras');
          const showSale = date => page.evaluate(saleDate => window.openSection('clients', [
            { id: 1, client: { id: 1 }, date: saleDate },
          ]), date);
          await showSale('17/01/2026');
          await expect(rows.first()).toContainText('Últ. Compra: 17/01/2026');
          await showSale('25/03/2026');
          await expect(rows.first()).toContainText('Últ. Compra: 25/03/2026');
        }
        if (section === 'orders') await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');
        await search.clear();
        await expect.poll(() => rows.count()).toBeGreaterThan(1);
        await expect(rows.first()).toBeInViewport();
        await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBe(0);
        if (section === 'bulk-editor') {
          await search.fill('Ficha 091');
          await expect(rows.first()).toHaveClass(/is-selected/);
          await expect(rows.first().locator('input').nth(1)).toHaveValue('1250');
          await expect(rows.first().locator('input').nth(2)).toHaveValue('20');
        }
      });
    }
    expect(errors).toEqual([]);
  });
}
