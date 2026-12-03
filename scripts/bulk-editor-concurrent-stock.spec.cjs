const { test, expect } = require('playwright/test');

test('el editor respeta stock vendido y costos recibidos antes y durante un guardado', async ({ page }, testInfo) => {
  test.setTimeout(90000);
  await page.route('**/src/main.jsx*', (route) => route.fulfill({ contentType: 'text/javascript', body: 'import "/scripts/bulk-editor-stock-harness.jsx";' }));
  await page.route('https://*.supabase.co/**', (route) => route.abort());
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
