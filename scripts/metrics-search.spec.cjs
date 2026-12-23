const { test, expect } = require('playwright/test');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');

test.use({ locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires', viewport: { width: 1366, height: 768 } });

test('Métricas con 5.000 productos y 500 ventas, primera búsqueda inmediata y con pausa', async ({ page }) => {
  test.setTimeout(120000);
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { flushSync } from 'react-dom';
        import './src/index.css';
        import MetricsView from './src/views/MetricsView';

        const names = ['Globo de látex azul', 'Serpentina dorada', 'Gorro de fiesta', 'Vela blanca'];
        const categories = ['Globos', 'Cotillón', 'Sombreros', 'Velas'];
        const root = createRoot(document.querySelector('main'));
        window.prepare = () => {
          flushSync(() => root.render(null));
          const inventory = Array.from({ length: 5000 }, (_, i) => ({
            id: i + 1, title: names[i % 4] + ' ' + (i + 1), category: categories[i % 4],
            barcode: String(7790000000001 + i), price: 2500 + i, stock: 30, purchasePrice: 1200,
          }));
          const today = new Date();
          const transactions = Array.from({ length: 500 }, (_, i) => {
            const items = inventory.slice(i * 2, i * 2 + 2).map(({ id, title, price }) =>
              ({ id, title, price, cost: 1200, qty: 1 }));
            return {
              id: i + 1, status: 'completed', items, total: items[0].price + items[1].price,
              createdAt: new Date(today.getFullYear(), today.getMonth(), today.getDate() - i % 28, 14).toISOString(),
              payment: i % 2 ? 'Efectivo' : 'MercadoPago',
            };
          });
          const props = { inventory, transactions, currentUser: {role: 'owner'},
            orders: [], budgets: [], dailyLogs: [], members: [], expenses: [], pastClosures: [] };
          return () => flushSync(() => root.render(<MetricsView {...props} />));
        };
      `,
    },
    bundle: true, write: false, outfile: 'metrics.js', loader: { '.jpg': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  const script = outputFiles.find(file => file.path.endsWith('.js')).text;
  const styles = outputFiles.find(file => file.path.endsWith('.css')).text;
  const css = (await postcss([tailwind()]).process(styles, { from: 'src/index.css' })).css;
  // Usar el reloj real del navegador para medir también su tiempo de inactividad.
  await page.route('**/*', route => route.request().isNavigationRequest() ? route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="es" data-theme="light"><meta charset="utf-8">
      <body data-active-workspace="metrics">
        <main class="app-main-content" style="margin-left:var(--app-sidebar-width);
          height:calc(100vh - var(--app-topbar-height) - 32px)"></main>`,
  }) : route.abort());
  await page.goto('http://metrics.invalid/');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });

  // Medir desde el evento hasta el resultado correcto con el layout calculado.
  // Remontar con datos nuevos evita reutilizar el índice de la consulta anterior.
  const timings = await page.evaluate(async () => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const section = () => document.querySelector('#metrics-active-section');
    const first = () => section()?.querySelector('tbody td')?.title;
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    async function measure(action, ready, label) {
      const start = performance.now();
      action();
      await Promise.resolve();
      while (!ready()) {
        if (performance.now() - start > 3000) throw Error(label + ' — primera fila encontrada ' + first());
        await frame();
      }
      void section().scrollHeight;
      return performance.now() - start;
    }
    const samples = {
      apertura: [], productos: [], g: [], gl: [], gTrasPausa: [], glTrasPausa: [],
      codigoSinVentas: [], codigoSinVentasTrasPausa: [],
    };
    for (let i = 0; i < 20; i++) {
      const mount = window.prepare();
      await frame();
      samples.apertura.push(await measure(mount, () => document.querySelector('#metrics-story-tab-sales'), 'Resumen'));
      const products = document.querySelector('#metrics-section-tab-products');
      samples.productos.push(await measure(() => products.click(), () => first() === 'Vela blanca 1000', 'Ranking'));
      const input = document.querySelector('[name="metrics-product-search"]');
      const type = value => {
        setValue.call(input, value);
        input.dispatchEvent(new InputEvent('input', { bubbles: true, data: value.at(-1) }));
      };
      const pause = i % 2 === 1;
      if (pause) await new Promise(resolve => setTimeout(resolve, 600));
      input.focus();
      if (i % 4 < 2) {
        samples[pause ? 'codigoSinVentasTrasPausa' : 'codigoSinVentas'].push(
          await measure(() => type('7790000005000'), () => first() === 'Vela blanca 5000', 'código sin ventas'));
        continue;
      }
      samples[pause ? 'gTrasPausa' : 'g'].push(
        await measure(() => type('g'), () => first() === 'Gorro de fiesta 999', 'g'));
      await frame();
      samples[pause ? 'glTrasPausa' : 'gl'].push(
        await measure(() => type('gl'), () => first() === 'Globo de látex azul 997', 'gl'));
    }
    return samples;
  });
  // Los tiempos dependen del equipo. Se exige exactitud en cada muestra, sin umbrales frágiles.
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return Number(((sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2).toFixed(1));
  };
  console.log('Medianas (ms)', Object.fromEntries(Object.entries(timings).map(([k, values]) => [k, median(values)])));
  const input = page.getByRole('searchbox', { name: 'Buscar producto por nombre' });
  const panel = page.locator('.metrics-panel').filter({ has: input });
  const results = panel.locator('tbody tr');
  const scroller = panel.locator('.custom-scrollbar');
  await expect(panel.getByText('60 resultados', { exact: true })).toBeVisible();
  await scroller.scrollIntoViewIfNeeded();
  await expect(results.first()).toBeInViewport();
  const scrollToEnd = async total => {
    for (let count = await results.count(); count < total; count = await results.count()) {
      await scroller.evaluate(element => { element.scrollTop = element.scrollHeight; });
      await expect(results.nth(count)).toBeAttached();
    }
    await expect(results).toHaveCount(total);
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(results.last()).toBeInViewport();
  };
  await scrollToEnd(60);
  await expect(results.last()).toContainText('Globo de látex azul 761');
  await input.fill('4997 latex');
  await expect(results).toHaveCount(1);
  await expect(results.first()).toBeInViewport();
  await expect(results).toContainText('Globo de látex azul 4997');
  await expect(results).toContainText('Sin ventas en el período');
  await input.fill('7790000005000');
  await expect(results).toContainText('Vela blanca 5000');
  await page.locator('#metrics-section-tab-summary').click();
  await page.locator('#metrics-section-tab-products').click();
  await expect(input).toHaveValue('7790000005000');
  await expect(results).toContainText('Vela blanca 5000');
  await input.clear();
  await expect(results.first()).toContainText('Vela blanca 1000');
  await scroller.scrollIntoViewIfNeeded();
  await scrollToEnd(20);
  await expect(results.last()).toContainText('Globo de látex azul 981');
});
