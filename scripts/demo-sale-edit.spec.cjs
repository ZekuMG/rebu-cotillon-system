const { test, expect } = require('playwright/test');

test.use({ locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' });

test('la demo edita una venta, actualiza las vistas y respeta los datos del modo real', async ({ page }) => {
  test.setTimeout(120000);
  const origin = 'http://127.0.0.1:5174';
  const errors = [];
  const external = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || route.request().method() !== 'GET') {
      external.push([route.request().method(), url.pathname]);
      return route.abort();
    }
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/bot-api/')) return route.fulfill({ json: {} });
    return route.continue();
  });
  // Simular un usuario que ya tiene una caja e historial reales en otro modo.
  const saved = {
    party_pos_snapshot_v1: JSON.stringify({ activePosCartId: 'real', posCarts: [{ id: 'real', cart: [{ id: 42 }] }] }),
    party_cloud_snapshot_transactions_v1: JSON.stringify({ transactions: [{ id: 42, total: 850 }] }),
  };
  await page.addInitScript(values => {
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
  }, saved);
  await page.clock.install({ time: new Date('2026-12-22T15:00:00Z') });
  await page.goto(origin + '/?demo=1');
  const historySnapshot = { transactionsScope: 'full', transactions: [{ id: 42, total: 850 }], savedAt: new Date().toISOString() };
  const accessHistory = async value => page.evaluate(async snapshot => {
    const cache = await import('/src/utils/transactionHistoryCache.js');
    return snapshot ? cache.saveTransactionHistorySnapshot(snapshot) : cache.loadTransactionHistorySnapshot();
  }, value);
  expect(await accessHistory(historySnapshot)).toBe(true);

  const panel = page.locator('main.app-main-content > .block');
  const button = name => page.getByRole('button', { name, exact: true });
  const product = 'Pack Globos Metalizados Dorados';
  await button('Logo de Rebu').click({ clickCount: 3, delay: 120 });
  await page.locator('input[type=password]').fill('1234');
  await button('Ingresar').click();
  await expect(page.getByText('Modo demo local', { exact: true })).toBeVisible();

  await button('Métricas').click();
  const salesCount = panel.locator('#metrics-story-tab-sales');
  await expect(salesCount).toContainText(/\d+ ventas/, { timeout: 45000 });
  const originalCount = Number((await salesCount.innerText()).match(/(\d+) ventas/)[1]);
  await panel.locator('#metrics-section-tab-products').click();
  const metricSearch = panel.locator('[name="metrics-product-search"]');
  await metricSearch.fill('dorados metalizados');
  await expect(panel.locator('tr').filter({ hasText: product })).toHaveCount(1);
  await button('Punto de Venta').click();
  await button('Abrir Caja').click();
  await page.getByPlaceholder('0', { exact: true }).fill('1000');
  await button('Abrir Caja').last().click();
  await panel.getByLabel('Buscar producto en punto de venta').fill('metalizados dorados');
  await panel.getByRole('button', { name: /Pack Globos Metalizados Dorados/ }).first().click();
  await button('Inventario').click();
  await panel.getByLabel('Buscar producto en inventario').fill('metalizados dorados');
  await expect(panel).toContainText('50 u.');
  await button('Punto de Venta').click();
  await expect(panel.locator('.pos-cart-quantity input')).toHaveValue('1');
  await page.getByPlaceholder('Ingresar el total en efectivo').fill('4000');
  await panel.locator('.pos-sale-user-picker summary').click();
  await page.getByRole('radio').first().check();
  await button('COBRAR').click();
  await page.getByRole('dialog', { name: '¿Quién hizo la venta?' }).locator('.pos-sale-user-option').first().click();
  await button('No socio').click();
  await button('Continuar como consumidor final').click();
  await button('COBRAR').click();
  const sale = page.locator('.sale-success-modal');
  await expect(sale).toContainText('$3.500');
  await sale.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(panel.locator('.pos-cart-item')).toHaveCount(0);

  const history = page.getByRole('button', { name: /^Historial \(ventas/ });
  await history.click();
  const row = panel.locator('tr').filter({ hasText: 'demo-sales-' });
  await expect(row).toHaveCount(1, { timeout: 45000 });
  await row.getByTitle('Editar venta').click();
  const search = page.getByLabel('Buscar producto para agregar a la venta');
  await search.fill('numero velas glitter');
  await page.getByRole('group', { name: 'Resultados de productos' }).getByRole('button').click();
  await expect(search).toBeFocused();
  const save = button('Guardar y Aplicar Cambios');
  await expect(save).toBeDisabled();
  await page.getByRole('spinbutton', { name: 'Recibido', exact: true }).fill('5000');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText('Modificación exitosa.', { exact: true })).toBeVisible();
  await button('Entendido').click();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('$4.300');
  await row.getByTitle('Editar venta').click();
  await expect(page.getByRole('spinbutton', { name: 'Recibido', exact: true })).toHaveValue('5000');
  await expect(page.getByText('Cambio', { exact: true }).locator('..')).toContainText('$700');
  await button('Cerrar edición de venta').click();
  await button('Inventario').click();
  const inv = panel.getByLabel('Buscar producto en inventario');
  await inv.fill('metalizados dorados');
  await expect(panel).toContainText('49 u.');
  await inv.fill('numero velas glitter');
  await expect(panel).toContainText('44 u.');
  await button('Control de Caja').click();
  await expect(panel).toContainText('$4.300', { timeout: 45000 });
  await button('Métricas').click();
  await expect(metricSearch).toHaveValue('dorados metalizados');
  await panel.locator('#metrics-section-tab-summary').click();
  await expect(salesCount).toContainText((originalCount + 1) + ' ventas');

  // La edición con socio también debe guardar los puntos localmente.
  await history.click();
  await row.getByTitle('Editar venta').click();
  const member = page.getByTitle('Filtrar por socio', { exact: true }).last();
  await member.click();
  await page.getByTitle('Socio Prueba #1', { exact: true }).click();
  await save.click();
  await expect(page.getByText('Modificación exitosa.', { exact: true })).toBeVisible();
  await button('Entendido').click();
  await expect(row).toContainText('Socio Prueba');
  await row.getByTitle('Editar venta').click();
  await expect(member).toContainText('Socio Prueba');
  await button('Cerrar edición de venta').click();

  expect(await accessHistory()).toEqual(historySnapshot);
  for (const [key, value] of Object.entries(saved)) {
    expect(await page.evaluate(k => localStorage.getItem(k), key)).toBe(value);
  }
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});
