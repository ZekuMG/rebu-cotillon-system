const { test, expect } = require('playwright/test');
const XLSX = require('xlsx');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const appUrl = process.env.REBU_SMOKE_URL || 'http://127.0.0.1:5174/?demo=1';

test('permite corregir un alta desde Excel y aplica solo la diferencia de stock', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  await page.route('https://*.supabase.co/**', (route) => route.abort());
  const title = 'BOA NAVIDEÑA CORRECCION X12 UNIDADES';
  const workbookPath = testInfo.outputPath('correccion-boa.xlsx');
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
    { Codigo: 'BOA-CORRECCION', Descripcion: title, Categoria: 'Globos', Cantidad: 1, Precio: 6321, Costo: 6321, Venta: 12642 },
  ]), 'Compra');
  XLSX.writeFile(workbook, workbookPath);
  await page.goto(appUrl, { waitUntil: 'domcontentloaded' });
  const access = page.getByRole('button', { name: /Logo de Rebu/i });
  for (let index = 0; index < 3; index++) await access.click();
  await page.locator('input[type="password"]').fill('1234');
  await page.getByRole('button', { name: /^Ingresar$/i }).click();
  await expect(page.getByText('Modo demo local', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Productos \(Avanzado\)/i }).click();
  await page.getByRole('button', { name: /Importar Excel/i }).click();
  await page.locator('input[type="file"]').setInputFiles(workbookPath);
  await page.getByRole('button', { name: 'Crear 1', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Crear producto', exact: true }).click();
  await page.getByRole('button', { name: 'Entendido', exact: true }).click();
  const row = page.locator('article').filter({ hasText: title });
  const apply = row.getByRole('button', { name: 'Aplicar', exact: true });
  await expect(row.getByText('Aplicado', { exact: true })).toBeVisible();
  await expect(apply).toBeDisabled();
  await row.locator('.excel-target-list button').first().click();
  await row.getByTitle('Editar equivalencia de stock', { exact: true }).fill('12');
  const stock = row.locator('.excel-compact-change-blue');
  await expect(stock).toContainText('+11 u.');
  await stock.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await row.getByTitle('Editar Costo', { exact: true }).fill('711');
  await row.getByTitle('Editar Venta', { exact: true }).fill('1430');
  await row.locator('.excel-compact-change-violet').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await row.locator('.excel-compact-change-emerald').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(apply).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath('correccion-lista.png') });
  await apply.click();
  await page.getByRole('button', { name: 'Entendido', exact: true }).click();
  await expect(row.getByText('Aplicado', { exact: true })).toBeVisible();
  await expect(apply).toBeDisabled();
  await expect(stock).toContainText('12 u.');
  // A second price correction must not add another purchase.
  await row.getByTitle('Editar Venta', { exact: true }).fill('1500');
  await expect(stock.getByRole('button', { name: 'Sin cambio', exact: true })).toBeDisabled();
  await row.locator('.excel-compact-change-emerald').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await apply.click();
  await page.getByRole('button', { name: 'Entendido', exact: true }).click();
  // Reducing the same purchase removes its difference; undo restores just that correction.
  await row.getByTitle('Editar equivalencia de stock', { exact: true }).fill('6');
  await expect(stock).toContainText('-6 u.');
  await stock.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await apply.click();
  await page.getByRole('button', { name: 'Entendido', exact: true }).click();
  await expect(stock).toContainText('6 u.');
  await page.getByRole('button', { name: /Deshacer 1/ }).click();
  await page.getByRole('button', { name: 'Deshacer', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Importacion deshecha' }).getByRole('button', { name: 'Entendido' }).click();
  await expect(stock).toContainText('12 u.');
  // Reloading the same purchase remains an applied import.
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('input[type="file"]').setInputFiles(workbookPath);
  await expect(row.getByText('Aplicado', { exact: true })).toBeVisible();
  await expect(apply).toBeDisabled();
  await page.getByRole('button', { name: 'Editor masivo', exact: true }).click();
  // En pantallas bajas el editor monta los últimos productos al desplazarse.
  const rows = page.locator('tr.bulk-editor-product-row');
  await expect(rows.first()).toBeVisible();
  const more = page.getByText('Seguí bajando para cargar más...', { exact: true });
  while (await more.isVisible()) {
    const count = await rows.count();
    await more.scrollIntoViewIfNeeded();
    await expect(rows.nth(count)).toBeAttached();
  }
  const saved = rows.filter({ hasText: title });
  await expect(saved).toBeVisible();
  await expect(saved.locator('input[type="number"]').last()).toHaveValue('12');
  await expect(saved.locator('input[type="number"]').nth(0)).toHaveValue('711');
  await expect(saved.locator('input[type="number"]').nth(1)).toHaveValue('1500');
});

test('recupera cantidades antiguas desde el historial sin agregar controles al importador', async ({ page }, testInfo) => {
  await page.route('https://*.supabase.co/**', (route) => route.abort());
  const workbookPath = testInfo.outputPath('boa-antigua.xlsx');
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
    { Codigo: 'BOA-ANTIGUA', Descripcion: 'BOA CONFIRMACION ANTIGUA', Cantidad: 1, Precio: 6321 },
  ]), 'Compra');
  XLSX.writeFile(workbook, workbookPath);
  const fingerprint = createHash('sha256').update(readFileSync(workbookPath)).digest('hex');
  const origin = new URL(appUrl).origin;
  await page.route('**/excel-corrections-fixture?**', async (route) => {
    const response = await route.fetch({ url: `${origin}/` });
    const html = await response.text();
    await route.fulfill({ response, body: html.replace('/src/main.jsx', '/scripts/excel-import-corrections-harness.jsx') });
  });
  await page.goto(`${origin}/excel-corrections-fixture?fingerprint=${fingerprint}`);
  await page.locator('input[type="file"]').setInputFiles(workbookPath);
  const row = page.locator('article').filter({ hasText: 'BOA CONFIRMACION ANTIGUA' });
  await expect(row.getByText('Aplicado', { exact: true })).toBeVisible();
  await row.locator('.excel-target-list button').first().click();
  await row.getByTitle('Editar equivalencia de stock', { exact: true }).fill('12');
  const stock = row.locator('.excel-compact-change-blue');
  await expect(stock).toContainText('+11 u.');
  await expect(row.getByRole('textbox', { name: 'Cantidad ya ingresada de esta fila' })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('cantidad-recuperada-claro.png') });
  await page.evaluate(() => document.documentElement.dataset.theme = 'dark');
  await page.screenshot({ path: testInfo.outputPath('cantidad-recuperada-oscuro.png') });
  await stock.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await row.getByRole('button', { name: 'Aplicar', exact: true }).click();
  await expect(page.getByTestId('saved-stock')).toHaveText('16');
  expect(await page.evaluate(() => window.lastCorrection.quantity)).toBe(11);
  await expect(row.getByText('Aplicado', { exact: true })).toBeVisible();
});
