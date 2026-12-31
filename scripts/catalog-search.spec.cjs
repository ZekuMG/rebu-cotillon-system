const { test, expect } = require('playwright/test');

const url = new URL(`http://127.0.0.1:${process.env.REBU_POS_TEST_PORT || 5174}/?demo=1`);
const views = [
  { name: 'Punto de Venta', search: '.pos-catalog-search input', grid: '.pos-product-grid' },
  { name: 'Inventario', search: '.inventory-filters input', grid: '.inventory-view > div:first-child > .custom-scrollbar > .grid' },
];

// Reemplazamos únicamente la semilla de la demo en la página de prueba.
const fixture = `
  INITIAL_INVENTORY.length = 0;
  for (let index = 0; index < 5000; index++) {
    const category = index % 2 ? 'Velas y Bengalas' : 'Globos';
    INITIAL_INVENTORY.push({
      id: 600000 + index, category, categories: [category], price: 250 + index,
      stock: index === 0 ? 0 : 20, barcode: String(7790000000000 + index),
      title: (index % 2 ? 'Vela dorada ' : 'Globo de látex azul ') + (index + 1),
    });
  }
`;

test.beforeEach(async ({ page }, testInfo) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 1366, height: 768 });
  if (testInfo.title.includes('cierre automático')) {
    await page.clock.install({ time: new Date('2026-12-15T20:50:00-03:00') });
  }
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/*', async route => {
    const request = new URL(route.request().url());
    if (request.origin !== url.origin || request.pathname.startsWith('/bot-api/')) return route.abort();
    if (request.pathname !== '/src/data.js') return route.continue();
    const response = await route.fetch();
    return route.fulfill({ response, body: (await response.text()) + '\n' + fixture });
  });
  await page.goto(url.href, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Logo de Rebu' }).click({ clickCount: 3, delay: 120 });
  await page.locator('input[type="password"]').fill('1234');
  await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
  await expect(page.getByText('Modo demo local', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Punto de Venta', exact: true }).click();
  await page.getByRole('button', { name: 'Abrir Caja', exact: true }).click();
  await page.getByPlaceholder('0', { exact: true }).fill('1000');
  await page.getByRole('button', { name: 'Abrir Caja', exact: true }).last().click();
  await expect(page.locator('.pos-product-grid h3').first()).toContainText(/Globo de látex|Vela dorada/, { timeout: 45000 });
});

test('medición local de búsqueda con 5.000 productos', async ({ page }) => {
  for (const { name, search, grid } of views) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.locator(grid).first()).toBeVisible({ timeout: 45000 });
    const metrics = await page.locator(search).first().evaluate(async (input, selector) => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const samples = { vela: [], g: [], globo: [], '7790000004998': [] };
      for (let i = 0; i < 5; i++) {
        for (const query of ['vela', 'g', 'globo', '7790000004998']) {
          await frame();
          const start = performance.now();
          setValue.call(input, query);
          input.dispatchEvent(new InputEvent('input', { bubbles: true, data: query }));
          await Promise.resolve();
          const results = document.querySelector(selector);
          const title = results?.querySelector('h3')?.textContent;
          if (!title?.startsWith(query === 'vela' ? 'Vela' : 'Globo')) {
            throw Error('Resultados incorrectos para ' + query + ': ' + title);
          }
          // Incluye el cálculo de layout. Los tiempos son orientativos, no son umbrales de CI.
          void results.scrollHeight;
          samples[query].push(performance.now() - start);
        }
      }
      return Object.fromEntries(Object.entries(samples).map(([query, times]) =>
        [query, Number(times.sort((a, b) => a - b)[2].toFixed(1))]));
    }, grid);
    console.log(name, 'mediana de 5 búsquedas (ms)', metrics);
  }
});

test('el catálogo admite tildes, palabras desordenadas, ID y código con filtros y lotes', async ({ page }) => {
  for (const { name, search, grid } of views) {
    await test.step(name, async () => {
      await page.getByRole('button', { name, exact: true }).click();
      const input = page.locator(search).first();
      const catalog = page.locator(grid);
      const titles = catalog.locator('h3');
      await input.fill('globo');
      await expect(titles.first()).toContainText('Globo');
      const initial = await titles.count();
      expect(initial).toBeGreaterThan(0);
      expect(initial).toBeLessThanOrEqual(50);
      await catalog.evaluate(el => { el.parentElement.scrollTop = el.parentElement.scrollHeight; });
      await expect(titles.nth(initial)).toBeAttached();
      await input.fill('vela');
      await expect(titles.first()).toContainText('Vela');
      await expect(titles).toHaveCount(initial);
      await expect(titles.first()).toBeInViewport();

      for (const query of [' AZUL  latex  globo 4999 ', '604998', '7790000004998', 'LÁTEX 604998']) {
        await input.fill(query);
        await expect(titles).toHaveText(['Globo de látex azul 4999']);
      }
      await page.getByTitle(/^Filtrar por categor[ií]a$/).filter({ visible: true }).click();
      await page.getByRole('button', { name: 'Velas y Bengalas', exact: true }).click();
      await expect(titles).toHaveCount(0);
      await expect(input).toHaveValue('LÁTEX 604998');
      if (name === 'Punto de Venta') {
        await page.getByTitle('Limpiar búsqueda', { exact: true }).click();
      } else {
        await input.clear();
      }
      await expect(input).toHaveValue('');
      await expect(titles).toHaveCount(initial);
      expect((await titles.allTextContents()).every(title => title.startsWith('Vela'))).toBe(true);
      await page.getByRole('button', { name: 'Velas y Bengalas', exact: true }).click();
      await page.getByRole('button', { name: 'Todas', exact: true }).click();
      await input.fill('globo');
      await expect(titles.first()).toContainText('Globo');
      if (name === 'Inventario') {
        await page.getByRole('button', { name: 'Agotados', exact: true }).click();
        await expect(titles).toHaveText(['Globo de látex azul 1']);
        await input.fill('vela');
        await expect(titles).toHaveCount(0);
        await page.getByRole('button', { name: 'Solo Agotados', exact: true }).click();
        await expect(titles).toHaveCount(initial);
      }
    });
  }
});

test('al volver de Inventario se conservan las filas cargadas y el desplazamiento del punto de venta', async ({ page }) => {
  const grid = page.locator('.pos-product-grid');
  const titles = grid.locator('h3');
  const initial = await titles.count();
  await grid.evaluate(el => { el.parentElement.scrollTop = el.parentElement.scrollHeight; });
  await expect(titles.nth(initial)).toBeAttached();
  const offset = await grid.evaluate(el => el.parentElement.scrollTop);
  expect(offset).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Inventario', exact: true }).click();
  await expect(page.locator('.inventory-filters')).toBeVisible();
  await page.getByRole('button', { name: 'Punto de Venta', exact: true }).click();
  await expect(grid).toBeVisible();
  await expect(titles.nth(initial)).toBeAttached();
  await expect.poll(() => grid.evaluate(el => el.parentElement.scrollTop)).toBe(offset);
});

test('el escáner agrega una sola unidad y limpia la búsqueda del punto de venta', async ({ page }) => {
  const input = page.locator('.pos-catalog-search input');
  // Emular el intervalo de un lector físico sin depender de la velocidad del equipo de prueba.
  await page.clock.setFixedTime(new Date());
  await input.pressSequentially('7790000004998');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect(page.locator('.pos-cart-item')).toHaveCount(1);
  await expect(page.locator('.pos-cart-item')).toContainText('Globo de látex azul 4999');
  await expect(page.locator('.pos-cart-quantity input')).toHaveValue('1');
});

test('conserva la búsqueda entre carritos y respeta el cierre automático', async ({ page }) => {
  const input = page.locator('.pos-catalog-search input');
  await input.fill('azul 4999');
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('party_pos_demo_snapshot_v1') || '{}').posSearch
  )).toBe('azul 4999');
  await page.getByRole('button', { name: 'Abrir nuevo carrito', exact: true }).click();
  await expect(input).toHaveValue('azul 4999');
  await page.getByRole('button', { name: /^Caja abierta/ }).click();
  const closing = page.getByRole('dialog', { name: 'Cerrar caja' });
  await expect(closing).toContainText('0 ventas');
  await expect(closing).toContainText('Sin cobros registrados');
  await expect(closing.getByText('Efectivo a contar').locator('..')).toContainText('$1.000');
  await closing.getByRole('button', { name: 'Cancelar' }).click();
  await page.clock.fastForward(11 * 60 * 1000);
  await expect(page.getByRole('heading', { name: 'Cierre Automático' })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('heading', { name: 'Caja Cerrada' })).toBeVisible();
});
