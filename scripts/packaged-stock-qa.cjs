const { _electron: electron } = require('playwright');
const { expect } = require('playwright/test');
const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const XLSX = require('xlsx');
const { version } = require('../package.json');
const root = path.resolve(__dirname, '..');
const artifacts = path.join(root, '.codex-tmp');
const executablePath = path.join(root, 'release/win-unpacked/Rebu Cotillón System.exe');
const titles = ['PINO/CENTRO DE MESA PAPA NOEL ROJO 14X38cm X 1 UNIDAD NA145 PS',
  'LUZ LLUVIA LED DE METEORITOS BLANCA CALIDA (8 TUBOS INTERCONECTABLES)x1 LN-022'];

(async () => {
  mkdirSync(artifacts, { recursive: true });
  const profile = mkdtempSync(path.join(artifacts, 'stock-profile-'));
  const app = await electron.launch({ executablePath, args: [`--user-data-dir=${profile}`,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'], timeout: 60000 });
  let page;
  try {
    const actual = await app.evaluate(({ app: electronApp, BrowserWindow }) => {
      BrowserWindow.getAllWindows().forEach((window) => {
        window.setContentSize(1366, 900); window.setOpacity(0); window.setSkipTaskbar(true);
        window.setFocusable(false); window.setIgnoreMouseEvents(true); window.showInactive();
      });
      return electronApp.getVersion();
    });
    assert.equal(actual, version);
    page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    const url = page.url().split('?')[0];
    assert.ok(url.includes('app.asar'));
    await page.route(/^https?:\/\//, (route) => route.abort('internetdisconnected'));
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${url}?demo=1`, { waitUntil: 'domcontentloaded' });
    assert.equal(await page.evaluate(() => typeof window.electronAPI?.supplierCartRead), 'function');
    await page.getByRole('button', { name: 'Logo de Rebu' }).click({ clickCount: 3, delay: 120 });
    await page.locator('input[type="password"]').fill('1234');
    await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
    await page.getByText('Modo demo local', { exact: true }).waitFor();
    await page.getByRole('button', { name: /Productos \(Avanzado\)/ }).click();
    await page.getByRole('button', { name: /Importar Excel/ }).click();
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
      { Codigo: '779908805644', Descripcion: titles[0], Categoria: 'Globos', Cantidad: 3, Precio: 3604 },
      { Codigo: '000000054761', Descripcion: titles[1], Categoria: 'Globos', Cantidad: 1, Precio: 9462 },
      { Codigo: 'SIN-CANTIDAD', Descripcion: 'Producto sin cantidad confirmada', Categoria: 'Globos', Cantidad: 0, Precio: 500 },
    ]), 'Compra');
    const file = path.join(artifacts, 'compra-verificacion.xlsx');
    XLSX.writeFile(workbook, file);
    await expect(page.locator('input[type="file"]')).toBeEnabled();
    await page.locator('input[type="file"]').setInputFiles(file);
    await page.getByRole('button', { name: 'Crear 3', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Crear productos nuevos' });
    await expect(dialog.locator('article').filter({ hasText: titles[0] })).toContainText('3 u.');
    await expect(dialog.locator('article').filter({ hasText: titles[1] })).toContainText('1 u.');
    await expect(dialog).toContainText('Completa cantidad y equivalencia');
    await dialog.getByRole('button', { name: 'Crear 2 productos', exact: true }).click();
    await page.getByRole('button', { name: 'Entendido', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    for (const title of titles) {
      const article = page.locator('article').filter({ hasText: title });
      await expect(article.getByText('Aplicado', { exact: true })).toBeVisible();
      await expect(article.getByRole('button', { name: 'Aplicar', exact: true })).toBeDisabled();
    }
    page.once('dialog', (event) => event.accept());
    await expect(page.locator('input[type="file"]')).toBeEnabled();
    await page.locator('input[type="file"]').setInputFiles(file);
    for (const title of titles) {
      await expect(page.locator('article').filter({ hasText: title }).getByText('Aplicado', { exact: true })).toBeVisible();
    }
    await page.getByRole('button', { name: 'Editor masivo', exact: true }).click();
    const rows = page.locator('tr.bulk-editor-product-row');
    await expect(rows.first()).toBeVisible();
    const more = page.getByText('Seguí bajando para cargar más...', { exact: true });
    while (await more.isVisible()) {
      const count = await rows.count();
      await more.scrollIntoViewIfNeeded();
      await expect(rows.nth(count)).toBeAttached();
    }
    const row = rows.filter({ hasText: titles[0] });
    await expect(row.locator('input[type="number"]').last()).toHaveValue('3');
    await expect(rows.filter({ hasText: titles[1] }).locator('input[type="number"]').last()).toHaveValue('1');
    await expect(rows.filter({ hasText: 'Producto sin cantidad confirmada' })).toHaveCount(0);
    await row.locator('input[type="number"]').last().fill('');
    await row.getByTitle('Guardar Cambio', { exact: true }).click();
    await expect(page.getByRole('alertdialog')).toContainText('Dejar el campo vacio no equivale a stock cero');
    await page.getByRole('button', { name: 'Entendido', exact: true }).click();
    await expect(row.locator('input[type="number"]').last()).toHaveValue('');
    await row.getByTitle('Deshacer', { exact: true }).click();
    await expect(row.locator('input[type="number"]').last()).toHaveValue('3');
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(artifacts, `packaged-stock-${version}.png`) });
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ status: 'PACKAGED_STOCK_OK', version, isolatedProfile: true,
      checks: ['cart preload API', 'initial stock 3 and 1', 'zero quantity excluded', 'reimport without duplication',
        'empty stock rejected', 'confirmed stock preserved'], pageErrors: errors.length }));
  } catch (error) {
    if (page) {
      await page.screenshot({ path: path.join(artifacts, 'packaged-stock-failure.png') }).catch(() => {});
      writeFileSync(path.join(artifacts, 'packaged-stock-failure.txt'), await page.locator('body').innerText());
    }
    throw error;
  } finally { await app.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
