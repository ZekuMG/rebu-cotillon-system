const { test, expect } = require('playwright/test');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');

test.use({ locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' });

// Mount the real panel without App.jsx, a live session or a database connection.
let script, css;
test.beforeAll(async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import './src/index.css';
        import DashboardView from './src/views/DashboardView';

        const transactions = Array.from({ length: 12 }, (_, index) => ({
          id: index + 1, createdAt: new Date(2026, 11, 19 - index, 12).toISOString(),
          payment: 'Efectivo', total: 1000,
          items: [{ title: 'Globos', quantity: 1, price: 1000 }],
        }));
        const inventory = [18, 19, 20, 21].map(day => ({
          id: day, title: 'Confites ' + day, stock: 15, expiration_date: '2026-12-' + day,
        }));
        const root = createRoot(document.querySelector('main'));
        window.renderLongFeeds = () => {
          const sales = Array.from({ length: 71 }, (_, i) => ({
            ...transactions[i === 70 ? 1 : 0], id: i + 1,
          }));
          const products = Array.from({ length: 44 }, (_, i) => ({
            id: i + 1, title: 'Agotado ' + (i + 1), stock: 0,
          }));
          root.render(<DashboardView currentUser={{ role: 'owner' }}
            transactions={sales} inventory={products} dailyLogs={[]} expenses={[]} members={[]}
            onAlertClick={alert => { window.clickedProduct = alert.product.id; }}
            onViewTransaction={sale => { window.clickedSale = sale.id; }} />);
        };
        root.render(
          <DashboardView currentUser={{ role: 'owner' }} transactions={transactions}
            openingBalance={0} dailyLogs={[]} expenses={[]} inventory={inventory}
            members={[{ id: 1, name: 'Ana Pérez', memberNumber: 12, birthDate: '1990-12-19' }]} />
        );
      `,
    },
    bundle: true, write: false, outfile: 'panel.js',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'local-only', setup(builder) {
      builder.onResolve({ filter: /supabase\/client(\.js)?$/ }, () => ({ path: 'mock', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const supabase = {};' }));
    } }],
  });
  script = outputFiles.find(file => file.path.endsWith('.js')).text;
  const styles = outputFiles.find(file => file.path.endsWith('.css')).text;
  css = (await postcss([tailwind()]).process(styles, { from: 'src/index.css' })).css;
});

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-19T18:00:00Z'));
  await page.route('**/*', route => route.request().isNavigationRequest() ? route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="es" data-theme="light"><meta charset="utf-8">
      <main class="app-main-content" style="margin-left:var(--app-sidebar-width);
        margin-top:calc(var(--app-topbar-height) + 32px);height:calc(100vh - var(--app-topbar-height) - 32px)"></main>`,
  }) : route.abort());
  await page.goto('http://dashboard.invalid/');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });
});

test('el menú de fechas cabe en el panel incluso al redimensionar con el menú abierto', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 768 });
  await page.getByRole('button', { name: 'Año', exact: true }).click();
  const trigger = page.getByTitle('Saltar a una fecha');
  await trigger.click();
  const menu = page.locator('.dashboard-activity-date-menu');
  for (const [width, height] of [[1360, 768], [1920, 1080], [1360, 768]]) {
    await page.setViewportSize({ width, height });
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await menu.boundingBox()).y < (await trigger.boundingBox()).y)
      .toBe(width === 1360);
  }
  await menu.getByText('18/12/2026', { exact: true }).click();
  await expect(menu).toBeHidden();
});

test('las alertas, la venta unitaria y el filtro de gastos muestran el estado correcto', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 768 });
  const panel = page.locator('.dashboard-view > .custom-scrollbar');
  await expect(panel).not.toHaveCSS('scrollbar-width', 'none');
  await expect(panel).not.toHaveCSS('scrollbar-color', /^(transparent|rgba\(0, 0, 0, 0\))/);
  await page.getByRole('button', { name: /^Vencimientos$/i }).click();
  for (const [day, label] of [[18, '¡VENCIDO!'], [19, 'Vence hoy'], [20, 'Vence en 1 día'], [21, 'Vence en 2 días']]) {
    await expect(page.getByRole('button', { name: new RegExp('Confites ' + day) }).getByText(label, { exact: true })).toBeVisible();
  }
  await expect(page.getByText('Efectivo • 1 ítem', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Gastos$/i }).click();
  await expect(page.getByText('Sin gastos hoy', { exact: true })).toBeVisible();
});

test('actividad y alertas permiten llegar a la última fila y saltar a una fecha fuera del primer lote', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 768 });
  await page.evaluate(() => window.renderLongFeeds());
  const sales = page.locator('[title*="Ticket #"]');
  const products = page.getByRole('button', { name: /^Agotado \d+\b/ });
  const verifyFeed = async (rows, total) => {
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeLessThan(total);
    while ((await rows.count()) < total) {
      const count = await rows.count();
      await rows.last().evaluate(element => {
        const pane = element.closest('.custom-scrollbar');
        pane.scrollTop = pane.scrollHeight;
      });
      await expect(rows.nth(count)).toBeAttached();
    }
    await expect(rows).toHaveCount(total);
    await rows.last().click();
  };
  await verifyFeed(sales, 70);
  expect(await page.evaluate(() => window.clickedSale)).toBe(70);
  await verifyFeed(products, 44);
  expect(await page.evaluate(() => window.clickedProduct)).toBe(44);
  await page.getByRole('button', { name: 'Año', exact: true }).click();
  // El salto por fecha solo debe desplazar el listado interno de actividad.
  const feed = page.locator('.custom-scrollbar').filter({ has: sales }).last();
  await feed.scrollIntoViewIfNeeded();
  await page.getByTitle('Saltar a una fecha').click();
  await page.locator('.dashboard-activity-date-menu').getByText('18/12/2026', { exact: true }).click();
  await expect(page.locator('[title*="Ticket #71"]')).toBeInViewport();
});
