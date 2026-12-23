const { test, expect } = require('playwright/test');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');

const supplier = {
  id: 1, contactType: 'supplier', name: 'AlmacenMayoristaDeArticulosParaFiestasYReposteria',
  email: 'administracion.eventos.corporativos@distribucionmayoristadelcentro.example.com',
  taxId: '30-00004010-0', address: 'Av. Rivadavia 1450, CABA', contactPerson: 'Lucía Torres',
};
const wholesaler = { id: 2, contactType: 'wholesaler', name: 'Bazar del Sur' };
const contacts = [
  supplier, wholesaler,
  ...Array.from({ length: 24 }, (_, i) => ({
    id: i + 3, contactType: 'supplier', name: 'Papelera ' + (i + 1), phone: '11 0000-' + (4200 + i),
  })),
].map(contact => ({ ...contact, isActive: true, createdAt: '2026-12-16T12:00:00Z' }));

let script, css;
test.beforeAll(async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import './src/index.css';
        import AgendaView from './src/views/AgendaView';
        createRoot(document.querySelector('main')).render(
          <AgendaView currentUser={{ role: 'owner' }} contacts={${JSON.stringify(contacts)}} />
        );
      `,
    },
    bundle: true, write: false, outfile: 'agenda.js',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  script = outputFiles.find(file => file.path.endsWith('.js')).text;
  const styles = outputFiles.find(file => file.path.endsWith('.css')).text;
  css = (await postcss([tailwind()]).process(styles, { from: 'src/index.css' })).css;
});

async function checkForm(page, opener, name) {
  await opener.click();
  const dialog = page.getByRole('dialog');
  const company = dialog.getByRole('textbox', { name: /nombre.*empresa/i });
  const close = dialog.getByRole('button', { name: /cerrar/i });
  await expect(company).toBeFocused();
  await expect(company).toHaveValue(name);
  await expect(close).toBeInViewport({ ratio: 1 });
  // La barra superior y la navegación lateral deben quedar detrás del fondo del diálogo.
  expect(await dialog.evaluate(el => [[innerWidth / 2, 1], [1, innerHeight / 2]]
    .every(([x, y]) => el.parentElement.contains(document.elementFromPoint(x, y))))).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: /crear contacto|guardar cambios/i })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
}

for (const [width, height] of [[1360, 768], [1920, 1080]]) {
  for (const theme of ['light', 'dark']) {
    test(`Agenda a ${width}×${height} (${theme}) con ficha, filtros y teclado`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      // Incluir las barras de la aplicación para reproducir el espacio disponible en caja.
      await page.route('**/*', route => route.request().isNavigationRequest() ? route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="es" data-theme="${theme}"><meta charset="utf-8">
          <body data-active-workspace="agenda">
            <div class="app-shell flex h-screen overflow-hidden text-sm" data-theme="${theme}">
              <aside class="app-sidebar relative z-40"></aside>
              <div class="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
                <header class="app-topbar"></header>
                <div class="app-workspace-status"></div>
                <main class="app-main-content min-h-0 min-w-0 flex-1"></main>
              </div>
            </div>`,
      }) : route.abort());
      await page.goto('http://agenda.invalid/');
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: script });

      const view = page.locator('.agenda-view');
      const table = view.getByRole('table');
      const panel = view.locator('aside');
      const first = table.locator('tbody tr').first();
      const company = first.locator('td').nth(1).getByRole('button');
      const edit = panel.getByRole('button', { name: /editar/i });
      await expect(company).toContainText(supplier.name);
      await expect(panel).toBeInViewport({ ratio: 1 });
      await expect(first).toBeInViewport({ ratio: 1 });
      expect(await table.evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth)).toBe(true);
      await expect(first.getByRole('button', { name: /editar/i })).toBeInViewport({ ratio: 1 });
      const taxId = table.getByText(supplier.taxId, { exact: true });
      expect(await taxId.evaluate(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return el.scrollWidth <= el.clientWidth && range.getClientRects().length === 1;
      })).toBe(true);
      await company.press('Enter');
      await expect(panel).toContainText(supplier.name);
      await expect(edit).toBeInViewport({ ratio: 1 });
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await checkForm(page, edit, supplier.name);
      await checkForm(page, view.getByRole('button', { name: 'Nuevo contacto' }), '');

      // Cada filtro debe descartar la ficha si ya no pertenece al conjunto visible.
      await view.locator('section select').first().selectOption({ label: 'Mayorista' });
      await expect(table).not.toContainText(supplier.name);
      await expect(panel).not.toContainText(supplier.name);
      await table.getByText(wholesaler.name, { exact: true }).click();
      await expect(panel).toContainText(wholesaler.name);
      const search = view.getByPlaceholder(/buscar/i);
      await search.fill('SinCoincidencias');
      await expect(table).not.toContainText(wholesaler.name);
      await expect(panel).not.toContainText(wholesaler.name);
      await expect(edit).toBeHidden();

      await search.clear();
      await view.locator('section select').first().selectOption({ label: 'Todos' });
      await expect(company).toContainText(supplier.name);
      // Llegar a la ficha por scroll aunque todavía no se haya montado su lote.
      const target = table.getByText(contacts.at(-1).name, { exact: true });
      await expect.poll(async () => {
        await table.evaluate(el => { el.parentElement.scrollTop = el.parentElement.scrollHeight; });
        return target.count();
      }).toBe(1);
      await target.scrollIntoViewIfNeeded();
      await expect(company).not.toBeInViewport();
      const header = table.getByRole('columnheader', { name: /canal principal/i });
      await expect(header).toBeInViewport({ ratio: 1 });
      expect(await header.evaluate(el => {
        const scroller = el.closest('table').parentElement;
        return Math.abs(el.getBoundingClientRect().top - scroller.getBoundingClientRect().top) < 2
          && getComputedStyle(el.parentElement).backgroundColor !== 'rgba(0, 0, 0, 0)';
      })).toBe(true);
    });
  }
}
