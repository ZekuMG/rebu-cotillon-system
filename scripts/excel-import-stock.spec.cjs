const { test, expect } = require('playwright/test');
const XLSX = require('xlsx');

const appUrl = process.env.REBU_SMOKE_URL || 'http://127.0.0.1:5174/?demo=1';
const titles = [
  'PINO/CENTRO DE MESA PAPA NOEL ROJO 14X38cm X 1 UNIDAD NA145 PS',
  'LUZ LLUVIA LED DE METEORITOS BLANCA CALIDA (8 TUBOS INTERCONECTABLES)x1 LN-022',
];

test('Casa Alberto crea con cantidades, bloquea ceros y no suma de nuevo al recargar el Excel', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  // All business writes use the in-memory demo store, never the real database.
  await page.route('https://*.supabase.co/**', (route) => route.abort());
  const workbookPath = testInfo.outputPath('casa-alberto-stock.xlsx');
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
    { Codigo: '779908805644', Descripcion: titles[0], Categoria: 'Globos', Cantidad: 3, Precio: 3604 },
    { Codigo: '000000054761', Descripcion: titles[1], Categoria: 'Globos', Cantidad: 1, Precio: 9462 },
    { Codigo: 'SIN-CANTIDAD', Descripcion: 'Producto sin cantidad confirmada', Categoria: 'Globos', Cantidad: 0, Precio: 500 },
  ]), 'Compra');
  XLSX.writeFile(workbook, workbookPath);

  await page.goto(appUrl, { waitUntil: 'domcontentloaded' });
  const systemAccess = page.getByRole('button', { name: /Logo de Rebu/i });
  for (let index = 0; index < 3; index++) await systemAccess.click();
  await page.locator('input[type="password"]').fill('1234');
  await page.getByRole('button', { name: /^Ingresar$/i }).click();
  await expect(page.getByText('Modo demo local', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Productos \(Avanzado\)/i }).click();
  await page.getByRole('button', { name: /Importar Excel/i }).click();
  await page.locator('input[type="file"]').setInputFiles(workbookPath);
  await page.getByRole('button', { name: 'Crear 3', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Crear productos nuevos' });
  await expect(dialog.locator('article').filter({ hasText: titles[0] })).toContainText('3 u.');
  await expect(dialog.locator('article').filter({ hasText: titles[1] })).toContainText('1 u.');
  await expect(dialog).toContainText('Completa cantidad y equivalencia');
  await page.screenshot({ path: testInfo.outputPath('stock-inicial.png') });
  await dialog.getByRole('button', { name: 'Crear 2 productos', exact: true }).click();
  await page.getByRole('button', { name: 'Entendido', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  for (const title of titles) {
    const row = page.locator('article').filter({ hasText: title });
    await expect(row.getByText('Aplicado', { exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Aplicar', exact: true })).toBeDisabled();
  }
  page.once('dialog', (event) => event.accept());
  await page.locator('input[type="file"]').setInputFiles(workbookPath);
  for (const title of titles) {
    await expect(page.locator('article').filter({ hasText: title }).getByText('Aplicado', { exact: true })).toBeVisible();
  }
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
  for (const [index, title] of titles.entries()) {
    const row = rows.filter({ hasText: title });
    await expect(row).toBeVisible();
    await expect(row.locator('input[type="number"]').last()).toHaveValue(index === 0 ? '3' : '1');
  }
});
