const { test, expect } = require('playwright/test');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');

const email = 'administracion.eventos.corporativos.buenosaires@productoradecelebraciones.example.com';
const member = {
  id: 1, memberNumber: 101, name: 'Carolina Reyes', email, dni: '20000903',
  phone: '11 0000-8703', points: 2500,
};
// A 1 de diciembre hay una compra vencida y 24 vencimientos en los próximos 30 días.
const transactions = Array.from({ length: 25 }, (_, i) => ({
  id: i + 1, client: member, pointsEarned: 100, total: 10000, time: '12:00:00',
  date: i === 0 ? '15/05/2031' : String(i + 1).padStart(2, '0') + '/06/2031',
}));

let script, css;
test.beforeAll(async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import './src/index.css';
        import './src/components/history/historyWorkspace.css';
        import './src/components/forms/compactForms.css';
        import ClientsView from './src/views/ClientsView';
        createRoot(document.querySelector('main')).render(
          <ClientsView currentUser={{ role: 'owner' }} members={${JSON.stringify([member])}}
            transactions={${JSON.stringify(transactions)}} checkExpirations={() => {}} />
        );
      `,
    },
    bundle: true, write: false, outfile: 'clients.js',
    define: {
      'process.env.NODE_ENV': '"production"',
      'import.meta.env': JSON.stringify({
        VITE_SUPABASE_URL: 'https://clients.invalid', VITE_SUPABASE_ANON_KEY: 'fixture',
      }),
    },
  });
  script = outputFiles.find(file => file.path.endsWith('.js')).text;
  const styles = outputFiles.find(file => file.path.endsWith('.css')).text;
  css = (await postcss([tailwind()]).process(styles, { from: 'src/index.css' })).css;
});

for (const [width, height] of [[1360, 768], [1920, 1080]]) {
  for (const theme of ['light', 'dark']) {
    test(`Socios a ${width}×${height} (${theme}) con ficha, teclado y vencimientos`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      // Reproducir las capas de la aplicación para detectar clics interceptados por la barra superior.
      await page.route('**/*', route => route.request().isNavigationRequest() ? route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="es" data-theme="${theme}"><meta charset="utf-8">
          <body data-active-workspace="clients">
            <div class="app-shell flex h-screen overflow-hidden text-sm" data-theme="${theme}">
              <aside class="app-sidebar relative z-40"></aside>
              <div class="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
                <header class="app-topbar"></header>
                <div class="app-workspace-status"></div>
                <main class="app-main-content min-h-0 min-w-0 flex-1"></main>
              </div>
            </div>`,
      }) : route.abort());
      await page.goto('http://clients.invalid/');
      await page.clock.setFixedTime(new Date('2031-12-01T12:00:00Z'));
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: script });

      const toggle = page.getByRole('button', { name: /Ver fechas \(24\)/ });
      const row = page.getByRole('row', { name: /Carolina Reyes/ });
      const history = row.getByTitle('Ver Detalles e Historial');
      await expect(toggle).toBeVisible();
      await expect(row.getByTitle('Email').locator('svg')).toHaveCSS('width', '12px');
      await toggle.focus();
      await page.keyboard.press('Tab');
      await expect(history).toBeFocused();
      await expect.poll(() => history.evaluate(el => el.checkVisibility({ checkOpacity: true }))).toBe(true);
      await page.keyboard.press('Enter');

      const drawer = page.locator('.member-drawer');
      const close = drawer.getByRole('button', { name: 'Cerrar ficha del socio' });
      await expect(drawer).toBeFocused();
      await expect(drawer.getByText(email, { exact: true })).toBeInViewport({ ratio: 1 });
      expect(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await close.click({ trial: true });
      await drawer.getByRole('button', { name: 'Editar información del socio' }).click();
      await expect(drawer.getByRole('button', { name: 'Guardar Cambios' })).toBeInViewport();
      await close.click();
      await expect(drawer).toBeHidden();

      const dates = page.getByTitle(/Clic para ver los socios/);
      await toggle.click();
      await expect(dates).toHaveCount(24);
      await expect(row).toBeInViewport({ ratio: 1 });
      await dates.last().scrollIntoViewIfNeeded();
      await expect(dates.last()).toBeInViewport({ ratio: 1 });
      await expect(row).toBeInViewport({ ratio: 1 });
      await page.getByRole('button', { name: /Ver fechas|Ocultar fechas/ }).click();

      await page.getByTitle('Ver lista de socios con puntos vencidos').click();
      await expect(page.getByRole('dialog')).toContainText('Total vencido');
      await page.getByRole('button', { name: 'Cerrar modal' }).click();
      await page.getByRole('button', { name: 'Auditoría', exact: true }).click();
      await expect(dates).toHaveCount(24);
      await page.getByRole('button', { name: 'Cerrar auditoría' }).click();
    });
  }
}
