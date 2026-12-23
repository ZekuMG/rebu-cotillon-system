const { test, expect } = require('playwright/test');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');

const inventory = [
  { id: 1, title: 'Globo metalizado feliz cumpleaños multicolor x50', category: 'Cotillón', stock: 0 },
  { id: 2, title: 'Chocolate cobertura semiamargo para repostería 1 kg', category: 'Chocolates y coberturas', stock: 3 },
  { id: 3, title: 'Crema para decorar tortas y cupcakes sabor vainilla', category: 'Repostería', stock: 15, expiration_date: '2026-12-22' },
  { id: 4, title: 'Caramelos surtidos', category: 'Golosinas', stock: 40 },
].map(product => ({ ...product, price: 2500, purchasePrice: 1000 }));
const transactions = [
  [inventory[0], 'Efectivo', 5500],
  [inventory[1], 'MercadoPago', 2100],
  [inventory[2], 'Debito', 1178751.25],
  [inventory[3], 'Credito', 9500],
  [inventory[0], 'Efectivo', 1200, 'voided'],
  [inventory[1], 'Debito', 3300, 'deleted'],
].map(([product, payment, total, status = 'completed'], i) => ({
  id: i + 1, createdAt: `2026-12-${16 + i % 4}T17:00:00Z`, payment, total, status,
  items: [{ id: product.id, title: product.title, qty: 1, price: total, cost: 1000 }],
}));

test.use({
  locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires',
  launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
});

let script, css;
test.beforeAll(async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import './src/index.css';
        import MetricsView from './src/views/MetricsView';
        const root = createRoot(document.querySelector('main'));
        const sales = ${JSON.stringify(transactions)};
        const inventory = ${JSON.stringify(inventory)};
        const owner = { role: 'owner' };
        window.renderMetrics = (active, extraSale = false, revision = 1, user = owner) => root.render(
          <MetricsView currentUser={user} isActive={active} inventory={inventory}
            onRefresh={() => { window.refreshed = revision; }}
            transactions={extraSale ? [...sales, { ...sales[0], id: 50, total: 900000 }] : sales} />
        );
        window.renderMetrics(true);
      `,
    },
    bundle: true, write: false, outfile: 'metrics.js', loader: { '.jpg': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  script = outputFiles.find(file => file.path.endsWith('.js')).text;
  const styles = outputFiles.find(file => file.path.endsWith('.css')).text;
  css = (await postcss([tailwind()]).process(styles, { from: 'src/index.css' })).css;
});

for (const [width, height] of [[1360, 768], [1920, 1080]]) {
  for (const theme of ['light', 'dark']) {
    test(`Métricas a ${width}×${height} (${theme}) con anuladas, importes y stock`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.clock.setFixedTime(new Date('2026-12-19T18:00:00Z'));
      await page.route('**/*', route => route.request().isNavigationRequest() ? route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="es" data-theme="${theme}"><meta charset="utf-8">
          <body data-active-workspace="metrics">
            <div class="app-shell flex h-screen overflow-hidden text-sm" data-theme="${theme}">
              <aside class="app-sidebar relative z-40"></aside>
              <div class="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
                <header class="app-topbar"></header>
                <div class="app-workspace-status"></div>
                <main class="app-main-content min-h-0 min-w-0 flex-1"></main>
              </div>
            </div>`,
      }) : route.abort());
      await page.goto('http://metrics.invalid/');
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: script });

      const nav = page.getByRole('navigation', { name: 'Áreas de análisis' });
      const open = name => nav.getByRole('button', { name, exact: true }).click();
      const sales = page.locator('#metrics-story-tab-sales');
      await expect(sales).toContainText('4 ventas');
      expect(await nav.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true);
      const lastDate = page.locator('.metrics-chart-section').first().locator('.recharts-xAxis text').last();
      await expect(lastDate).toHaveText('19/12');
      expect(await lastDate.evaluate(el => el.getBoundingClientRect().right <= el.ownerSVGElement.getBoundingClientRect().right)).toBe(true);
      const chart = page.locator('.metrics-chart-section').first().locator('svg.recharts-surface').first();
      const initialWidth = Number(await chart.getAttribute('width'));
      const summaryCharts = page.locator('.metrics-analysis-grid .recharts-wrapper > svg.recharts-surface');
      await expect(summaryCharts).toHaveCount(2);
      const originalCharts = await summaryCharts.elementHandles();
      const revenueLine = chart.locator('path.recharts-area-curve').first();
      const originalCurve = await revenueLine.getAttribute('d');
      await page.locator('main').evaluate(element => {
        element.style.display = 'none';
        window.renderMetrics(false, true);
      });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      for (const original of originalCharts) expect(await original.evaluate(svg => svg.isConnected)).toBe(true);
      // Al pasar a una columna el gráfico puede ensancharse aunque se achique la ventana.
      await page.setViewportSize({ width: 1240, height });
      await page.locator('main').evaluate(element => {
        element.style.display = '';
        window.renderMetrics(true, true);
      });
      await expect(sales).toContainText('5 ventas');
      await expect.poll(() => chart.evaluate((svg, original) => {
        const panelWidth = svg.closest('.recharts-wrapper').parentElement.clientWidth;
        const current = Number(svg.getAttribute('width'));
        return current !== original && Math.abs(current - panelWidth) <= 1;
      }, initialWidth)).toBe(true);
      for (const original of originalCharts) {
        expect(await original.evaluate(svg => svg.isConnected && svg.getBoundingClientRect().width > 0)).toBe(true);
        await original.dispose();
      }
      await page.setViewportSize({ width, height });
      await expect(chart).toHaveAttribute('width', String(initialWidth));
      await expect(revenueLine).not.toHaveAttribute('d', originalCurve);
      await page.evaluate(() => window.renderMetrics(true));
      await expect(sales).toContainText('4 ventas');
      await expect(revenueLine).toHaveAttribute('d', originalCurve);
      await expect(lastDate).toHaveText('19/12');

      // La función de recarga puede cambiar sin que cambien los datos visibles.
      await page.evaluate(() => window.renderMetrics(true, false, 2));
      await page.getByTitle('Actualizar los datos').click();
      expect(await page.evaluate(() => window.refreshed)).toBe(2);

      const profit = nav.getByRole('button', { name: 'Ganancias', exact: true });
      const csv = page.getByTitle('Descargar en Excel (CSV)');
      await open('Ganancias');
      await page.evaluate(() => window.renderMetrics(true, false, 3, { effectivePermissions: { 'metrics.view': true } }));
      await expect(profit).toHaveCount(0);
      await expect(csv).toHaveCount(0);
      await expect(sales).toContainText('4 ventas');
      await page.evaluate(() => window.renderMetrics(true));
      await expect(profit).toBeVisible();
      await expect(csv).toBeVisible();

      const toggle = page.getByRole('button', { name: /^Filtrar/ });
      const include = page.getByRole('checkbox', { name: /Incluir anuladas/ });
      const status = page.getByRole('combobox', { name: 'Estado' });
      const chips = page.locator('.metrics-filter-chip');
      await toggle.click();
      await expect(include).not.toBeChecked();
      await status.selectOption('voided');
      await expect(sales).toContainText('1 venta anulada');
      await expect(include).toBeHidden();
      await expect(chips).toHaveCount(0);
      await toggle.click();
      await expect(chips).toHaveCount(1);
      await expect(chips).toContainText('Anuladas');
      await sales.click();
      await expect(page.locator('#metrics-story-detail')).toContainText('ventas anuladas');
      await chips.click();
      await expect(sales).toContainText('4 ventas');
      await toggle.click();
      await include.check();
      await expect(sales).toContainText('6 ventas');
      await status.selectOption('deleted');
      await expect(sales).toContainText('1 venta eliminada');
      await status.selectOption('all');
      await expect(include).not.toBeChecked();
      await toggle.click();

      await open('Productos');
      const productName = page.locator('td').getByText(inventory[0].title, { exact: true });
      await expect(productName).toBeVisible();
      // El redondeo de la altura de la fuente admite un píxel, nunca una línea completa.
      expect(await productName.evaluate(el => el.scrollWidth <= el.clientWidth
        && el.scrollHeight <= el.clientHeight + 1)).toBe(true);

      for (const [section, label] of [
        ['Socios', 'Socios nuevos'], ['Pedidos', 'Saldo pendiente'], ['Caja', 'Actividad de caja'],
        ['Usuarios', 'Usuarios activos'], ['Ganancias', 'Ganancia del negocio'], ['Ventas', 'Ritmo por día de la semana'],
      ]) {
        await open(section);
        await expect(page.locator('#metrics-active-section')).toContainText(label);
      }

      await open('Categorías');
      const amount = page.getByRole('row').filter({ hasText: 'Repostería' }).locator('.fancy-price-main');
      await expect(amount).toHaveText('$1.178.751');
      expect(await amount.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

      await open('Pagos');
      const legend = page.locator('.metrics-pie-legend');
      await expect(legend.getByRole('button')).toHaveCount(4);
      expect(await legend.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);

      await open('Stock');
      for (const title of ['Sin stock', 'Bajo stock', 'Vencimientos']) {
        const panel = page.locator('.metrics-panel').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
        const table = panel.getByRole('table');
        await expect(table.locator('tbody td:last-child')).toHaveText(/\d/);
        // Medir antes de enfocar la celda para que Playwright no desplace la tabla horizontalmente.
        expect(await table.evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth), title).toBe(true);
      }
    });
  }
}
