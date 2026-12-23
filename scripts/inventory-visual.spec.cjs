const { test, expect } = require('playwright/test');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');

// Montar la vista real con datos locales y controlar cuándo termina la búsqueda.
let script, css;
test.beforeAll(async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React, { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import './src/index.css';
        import InventoryView from './src/views/InventoryView';

        const categories = ['Decoraciones y accesorios para fiestas infantiles', 'Globos'];
        const inventory = Array.from({ length: 42 }, (_, i) => ({
          id: i + 1, title: 'Producto ' + String(i + 1).padStart(2, '0'),
          stock: i === 0 ? 2750 : 20, price: 1500, purchasePrice: 900, barcode: '123456780' + i,
          product_type: i === 0 ? 'weight' : 'unit',
          categories: i === 0 ? categories : [categories[0]], expiration_date: '2031-11-24',
        }));
        function Fixture() {
          const [mode, setMode] = useState('grid');
          return <InventoryView inventory={inventory} categories={categories}
            inventoryCategoryFilter="Todas" currentUser={{ role: 'owner' }}
            inventoryViewMode={mode} setInventoryViewMode={setMode} gridColumns={6}
            onSearchInactiveProducts={() => new Promise((resolve, reject) => {
              window.searchCount = (window.searchCount || 0) + 1;
              window.finishSearch = resolve;
              window.failSearch = reject;
            })} />;
        }
        createRoot(document.querySelector('main')).render(<Fixture />);
      `,
    },
    bundle: true, write: false, outfile: 'inventory.js',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  script = outputFiles.find(file => file.path.endsWith('.js')).text;
  const styles = outputFiles.find(file => file.path.endsWith('.css')).text;
  css = (await postcss([tailwind()]).process(styles, { from: 'src/index.css' })).css;
});

for (const [width, height] of [[1360, 768], [1920, 1080]]) {
  for (const theme of ['light', 'dark']) {
    test(`Inventario con panel abierto, lista e inhabilitados a ${width}×${height} (${theme})`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.route('**/*', route => route.request().isNavigationRequest() ? route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="es" data-theme="${theme}"><meta charset="utf-8">
          <main class="app-main-content" style="margin-left:var(--app-sidebar-width);
            margin-top:calc(var(--app-topbar-height) + 32px);height:calc(100vh - var(--app-topbar-height) - 32px)"></main>`,
      }) : route.abort());
      await page.goto('http://inventory.invalid/');
      await page.clock.setFixedTime(new Date('2031-11-14T18:00:00Z'));
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: script });

      const toolbar = page.locator('.inventory-view > div:first-child > div:first-child');
      const catalog = page.locator('.inventory-view > div:first-child > .custom-scrollbar');
      const panel = page.locator('.rebu-side-panel > div:last-child');
      await catalog.getByRole('heading', { name: 'Producto 01' }).click();
      await expect(panel).toBeVisible();
      for (const area of [catalog, panel]) {
        await expect(area).not.toHaveCSS('scrollbar-width', 'none');
        await expect(area).not.toHaveCSS('scrollbar-color', /^(transparent|rgba\(0, 0, 0, 0\))/);
      }
      expect(await catalog.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
      const grid = catalog.locator(':scope > .grid');
      expect(await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(6);
      await expect(toolbar.getByRole('button', { name: 'Vencimientos', exact: true })).toBeVisible();
      const inactive = toolbar.getByRole('button', { name: 'Inhabilitados', exact: true });
      const size = toolbar.getByTitle('Ajustar tamaño');
      await expect.poll(async () => {
        const box = await inactive.boundingBox();
        return (await size.boundingBox()).x - box.x - box.width;
      }).toBeGreaterThanOrEqual(0);

      const weight = await grid.locator('.inventory-weight').boundingBox();
      const expiry = grid.locator('.inventory-expiration').first();
      await expect(expiry).toContainText('10 días');
      const date = await expiry.boundingBox();
      expect(weight.x + weight.width <= date.x || date.y + date.height <= weight.y).toBe(true);

      await toolbar.getByText('Agotados', { exact: true }).click();
      await toolbar.getByText('Vencimientos', { exact: true }).click();
      const filters = toolbar.locator('.inventory-filters');
      await expect.poll(() => filters.evaluate(el => {
        const tops = Array.from(el.children, child => child.offsetTop);
        return new Set(tops).size === 1 &&
          [...el.querySelectorAll('span.truncate')].every(span => span.scrollWidth <= span.clientWidth);
      })).toBe(true);
      for (const label of ['Solo Agotados', 'Sin Agotados', 'Vencidos y próximos', 'Sin alertas']) {
        await toolbar.getByText(label, { exact: true }).click();
      }

      await toolbar.getByTitle('Vista Lista').click();
      const more = catalog.getByText('+1', { exact: true });
      await expect(more).toBeInViewport({ ratio: 1 });
      await more.click();
      await expect(catalog.getByText('Globos', { exact: true })).toBeInViewport({ ratio: 1 });
      await catalog.evaluate(el => { el.scrollTop = 400; });
      expect(await catalog.evaluate(el => el.scrollTop)).toBeGreaterThan(300);
      await expect(catalog.getByText('Foto', { exact: true })).toBeInViewport({ ratio: 1 });
      const header = await catalog.locator('.sticky').boundingBox();
      expect(Math.abs(header.y - (await catalog.boundingBox()).y)).toBeLessThan(1);

      await inactive.click();
      await page.waitForFunction(() => typeof window.finishSearch === 'function');
      const loading = catalog.getByRole('status');
      const empty = catalog.getByText('Sin inhabilitados', { exact: true });
      await expect(catalog).toHaveAttribute('aria-busy', 'true');
      await expect(loading).toBeVisible();
      await expect(loading).toHaveText('Buscando productos inhabilitados…');
      await expect(empty).toBeHidden();
      const search = toolbar.getByLabel('Buscar producto en inventario');
      await search.fill('sin coincidencias');
      await page.evaluate(() => window.finishSearch([
        { id: 55, title: 'Globo de látex azul', is_active: false, price: 100, stock: 2 },
        { id: 56, title: 'Globo rojo', isActive: false, price: 100, stock: 1 },
      ]));
      await expect(catalog).toHaveAttribute('aria-busy', 'false');
      await expect(loading).toBeHidden();
      await expect(empty).toBeVisible();
      await search.fill('azul LATEX');
      await expect(catalog.getByTitle('Globo de látex azul')).toBeVisible();
      await expect(catalog.getByTitle('Globo rojo')).toHaveCount(0);
      await search.clear();
      await expect(catalog.getByTitle('Globo rojo')).toBeVisible();
      expect(await page.evaluate(() => window.searchCount)).toBe(1);

      await inactive.click();
      await page.evaluate(() => { window.failSearch = null; });
      await inactive.click();
      await page.waitForFunction(() => typeof window.failSearch === 'function');
      await page.evaluate(() => window.failSearch(new Error('Simulación sin conexión')));
      await expect(catalog.getByText('No se pudieron cargar los productos inhabilitados.')).toBeVisible();
      await expect(empty).toBeHidden();
    });
  }
}
