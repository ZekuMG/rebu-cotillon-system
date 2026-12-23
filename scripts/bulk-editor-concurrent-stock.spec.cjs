const { test, expect } = require('playwright/test');

test.beforeEach(async ({ page }) => {
  test.setTimeout(90000);
  await page.route('**/src/main.jsx*', (route) => route.fulfill({ contentType: 'text/javascript', body: 'import "/scripts/bulk-editor-stock-harness.jsx";' }));
  await page.route('https://*.supabase.co/**', (route) => route.abort());
});

test('el editor respeta stock vendido y costos recibidos antes y durante un guardado', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1:5174/?demo=1', { waitUntil: 'domcontentloaded' });
  const row = page.locator('tr').filter({ hasText: 'Pino para control de stock' });
  const fields = row.locator('input[type="number"]');
  await expect(fields).toHaveCount(3);
  await fields.nth(1).fill('1200');
  await page.evaluate(() => window.bulkStockFixture.change({ stock: 4, purchasePrice: 600 }));
  await expect(fields.nth(0)).toHaveValue('600');
  await expect(fields.nth(1)).toHaveValue('1200');
  await expect(fields.nth(2)).toHaveValue('4');
  await row.getByTitle('Guardar Cambio', { exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.bulkStockFixture.saved.length)).toBe(1);
  expect(await page.evaluate(() => window.bulkStockFixture.saved[0])).toMatchObject({ price: '1200', purchasePrice: 600, stock: 4 });
  await page.evaluate(() => { window.bulkStockFixture.change({ stock: 3 }); window.bulkStockFixture.finish(); });
  await expect(fields.nth(2)).toHaveValue('3');
  await expect(row.getByTitle('Guardar Cambio', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('stock-concurrente-conservado.png') });

  await fields.nth(1).fill('1300');
  await page.evaluate(() => { window.bulkStockFixture.mode = 'failure'; });
  await row.getByTitle('Guardar Cambio', { exact: true }).click();
  await expect(row.getByTitle('Guardar Cambio', { exact: true })).toBeEnabled();
  await row.locator('td').first().getByRole('button').click();
  await page.getByRole('button', { name: 'Guardar cambios (1)', exact: true }).click();
  await expect(row).toHaveClass(/is-selected/);
  await expect(fields.nth(2)).toHaveValue('3');
  expect(errors).toEqual([]);
});

test('el contador y el lote enviado respetan las ediciones, la selección y el filtro', async ({ page }) => {
  await page.goto('http://127.0.0.1:5174/?demo=1', { waitUntil: 'domcontentloaded' });
  const selectPine = page.getByRole('button', { name: 'Seleccionar Pino para control de stock' });
  const save = page.getByRole('button', { name: /^Guardar cambios/ });
  await expect(page.getByLabel('Precio por kilo de Confites por peso')).toHaveValue('4012.5');
  await expect(save).toBeDisabled();
  await selectPine.click();
  await expect(save).toBeDisabled();
  await page.getByLabel('Precio de Pino para control de stock').fill('1200');
  await page.getByLabel('Costo por kilo de Confites por peso').fill('1250');
  await expect(page.getByText('Nuevo', { exact: true })).toBeVisible();
  await expect(save).toHaveText('Guardar cambios (1)');
  await expect(page.getByText('1 cambio fuera de la selección')).toBeVisible();
  await save.click();
  await selectPine.click();
  await expect(save).toHaveText('Guardar cambios (2)');
  await save.click();
  await page.getByLabel('Filtrar por categoría').selectOption('Golosinas');
  await expect(page.getByText('1 cambio fuera del filtro')).toBeVisible();
  await expect(save).toHaveText('Guardar cambios (1)');
  await save.click();
  expect(await page.evaluate(() => window.bulkStockFixture.batches)).toEqual([[7], [7, 8], [8]]);
});

test('buscar por código y seleccionar agotados conserva el alcance de las fotos', async ({ page }) => {
  await page.goto('http://127.0.0.1:5174/?demo=1', { waitUntil: 'domcontentloaded' });
  const search = page.getByLabel('Buscar producto', { exact: true });
  const photos = page.getByRole('button', { name: 'Buscar fotos' });
  await expect(photos).toContainText('(2)');
  await expect(page.locator('#bulk-photo-scope')).toHaveText('Todos los productos sin foto.');
  await page.evaluate(() => window.bulkStockFixture.change({ barcode: '7790123456789', stock: 0 }));
  const select = page.getByRole('button', { name: 'Seleccionar agotados' });
  await expect(select).toBeEnabled();
  await search.fill('7790123456789');
  await expect(page.locator('.bulk-editor-product-row')).toHaveCount(1);
  await select.click();
  await expect(photos).toContainText('(1)');
  await expect(page.locator('#bulk-photo-scope')).toHaveText('Solo los productos marcados sin foto.');
  await search.clear();
  await expect(page.getByLabel('Seleccionar Pino para control de stock')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Seleccionar Confites por peso')).toHaveAttribute('aria-pressed', 'false');
});

test('el aviso del proveedor y su ficha reflejan el precio manual y su restauración', async ({ page }) => {
  await page.goto('http://127.0.0.1:5174/?demo=1', { waitUntil: 'domcontentloaded' });
  const tab = page.getByRole('button', { name: /^Casa Alberto/ });
  await expect(tab).toBeVisible();
  await page.evaluate(() => window.bulkStockFixture.change({
    supplier_links: { casa_alberto: {
      casaAlbertoId: '7', foundTitle: 'Pino para control de stock',
      price_tracking: { lastSupplierPrice: 500, acknowledgedSupplierPrice: 400 },
    } },
  }));
  await expect(tab).toContainText('1');
  await tab.click();
  const card = page.locator('article.supplier-price-virtual-item');
  await expect(card).toContainText('Con cambio');
  await card.getByLabel('Precio proveedor', { exact: true }).fill('400');
  await expect(card).toContainText('Revisado');
  await expect(tab).not.toContainText('1');
  await card.getByRole('button', { name: 'Restaurar', exact: true }).click();
  await expect(card).toContainText('Con cambio');
  await expect(tab).toContainText('1');
});
