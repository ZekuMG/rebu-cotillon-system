const { test, expect } = require('playwright/test');
const appUrl = process.env.REBU_SMOKE_URL || 'http://127.0.0.1:5174/?demo=1';

async function openPos(page) {
  await page.goto(appUrl, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Logo de Rebu' }).click({ clickCount: 3, delay: 120 });
  await page.locator('input[type="password"]').fill('1234');
  await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
  await page.getByText('Modo demo local', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Punto de Venta', exact: true }).click();
  await expect.poll(async () => (
    await page.locator('.pos-cart-panel').isVisible()
    || await page.getByRole('heading', { name: 'Caja Cerrada', exact: true }).isVisible()
  )).toBe(true);
  if (await page.getByRole('heading', { name: 'Caja Cerrada', exact: true }).isVisible()) {
    await page.getByRole('button', { name: 'Abrir Caja', exact: true }).click();
    await page.getByPlaceholder('0', { exact: true }).fill('1000');
    await page.getByRole('button', { name: 'Abrir Caja', exact: true }).last().click();
  }
  await expect(page.getByRole('button', { name: 'Abrir nuevo carrito', exact: true })).toBeVisible();
}

async function expectVisibleTabs(page) {
  await expect.poll(() => page.evaluate(() => {
    const row = document.querySelector('.pos-cart-tabs').getBoundingClientRect();
    const railElement = document.querySelector('.pos-cart-tab-rail');
    const rail = railElement.getBoundingClientRect();
    const active = railElement.querySelector('.is-active').getBoundingClientRect();
    return Array.from(railElement.children).every((tab) => {
      const rect = tab.getBoundingClientRect();
      return rect.top >= row.top && rect.bottom <= row.bottom + 1;
    }) && active.left >= rail.left - 1 && active.right <= rail.right + 1;
  })).toBe(true);
}

test('las pestañas se ven completas con uno, tres y muchos carritos en ambos temas y tamaños', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await openPos(page);
  await expectVisibleTabs(page);
  for (let count = 2; count <= 9; count++) {
    await page.getByRole('button', { name: 'Abrir nuevo carrito', exact: true }).click();
    await expect(page.getByRole('tab', { name: `Carrito ${count}`, exact: true })).toHaveAttribute('aria-selected', 'true');
    await expectVisibleTabs(page);
    if (count === 3) {
      expect(await page.locator('.pos-cart-tab-rail').evaluate((rail) => rail.scrollWidth - rail.clientWidth)).toBeLessThanOrEqual(1);
    }
  }
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(viewport);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
      await expectVisibleTabs(page);
      const add = page.getByRole('button', { name: 'Abrir nuevo carrito', exact: true });
      await expect(add).toBeInViewport();
    }
  }
});

test('cambiar y cerrar pestañas conserva el pedido de cada carrito', async ({ page }) => {
  await openPos(page);
  await page.getByRole('button', { name: /Pack Globos Metalizados Dorados/ }).first().click();
  await page.locator('.pos-cart-quantity input').fill('10');
  const tab = page.locator('.pos-cart-tab');
  const counter = page.locator('.pos-client-cart-meta');
  await expect(counter).toBeVisible();
  await expect(counter).toHaveText('10 ítems');
  await expect(tab).toBeVisible();
  await expect(tab).toHaveText('Carrito 1', { useInnerText: true });
  await expect(page.locator('.pos-cart-tab-count')).toHaveCount(0);
  expect((await tab.boundingBox()).width).toBeLessThanOrEqual(112);

  await page.getByRole('button', { name: 'Abrir nuevo carrito', exact: true }).click();
  await page.getByRole('button', { name: /Set Vasos Neón Fluo/ }).first().click();
  await page.getByRole('button', { name: 'Abrir nuevo carrito', exact: true }).click();
  await page.getByRole('tab', { name: 'Carrito 1', exact: true }).click();
  await expect(page.locator('.pos-cart-item')).toHaveCount(1);
  await expect(page.locator('.pos-cart-item')).toContainText('Pack Globos');
  await expect(counter).toHaveText('10 ítems');
  await page.getByRole('tab', { name: 'Carrito 2', exact: true }).click();
  await expect(page.locator('.pos-cart-item')).toHaveCount(1);
  await expect(page.locator('.pos-cart-item')).toContainText('Set Vasos');
  await page.getByRole('button', { name: 'Cerrar carrito 3', exact: true }).click();
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(page.locator('.pos-cart-item')).toContainText('Set Vasos');
  await expectVisibleTabs(page);
});

test('la grilla respeta el selector y el carrito conserva el desplazamiento y la tilde de la bolsita', async ({ page }) => {
  const url = new URL(appUrl);
  expect(url.searchParams.get('demo')).toBe('1');
  await page.route('**/*', route => new URL(route.request().url()).origin === url.origin
    ? route.continue() : route.abort());
  await page.setViewportSize({ width: 1360, height: 768 });
  await openPos(page);

  const grid = page.locator('.pos-product-grid');
  const firstRowSize = () => grid.evaluate(el =>
    [...el.children].filter(card => card.offsetTop === el.firstElementChild.offsetTop).length);
  const cart = page.locator('.pos-cart-items');
  const bag = page.getByRole('checkbox', { name: /Lleva bolsita/i });
  const check = bag.locator('span[aria-hidden="true"] svg');
  await expect(bag).toBeDisabled();
  await expect(check).toHaveCount(0);

  // Los productos de la demo tienen título. Excluir la opción de artículo libre.
  const products = grid.getByRole('button').filter({ has: page.getByRole('heading') });
  await expect(products.first()).toBeVisible();
  const catalog = await products.all();
  for (const product of catalog.slice(0, 3)) await product.click();
  await expect(cart.locator('.pos-cart-item')).toHaveCount(3);
  await expect(cart.locator('.pos-cart-item').last()).toBeInViewport({ ratio: 1 });
  for (const product of catalog.slice(3)) await product.click();
  await expect(cart.locator('.pos-cart-item')).toHaveCount(await products.count());

  for (const viewport of [{ width: 1360, height: 768 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(viewport);
    await page.getByRole('button', { name: 'Columnas del catálogo' }).click();
    const columns = page.getByRole('slider', { name: 'Cantidad de columnas' });
    await columns.press('End');
    await expect.poll(firstRowSize).toBe(Number(await columns.inputValue()));
    await columns.press('Home');
    await expect.poll(firstRowSize).toBe(4);
    await columns.press('ArrowRight');
    await columns.press('ArrowRight');
    await expect(columns).toHaveValue('6');
    await expect.poll(firstRowSize).toBe(6);
    const bounds = await grid.boundingBox();
    await page.mouse.click(bounds.x + 8, bounds.y + 8);
    await expect(columns).toBeHidden();

    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => {
        document.documentElement.dataset.theme = value;
        document.querySelector('.app-shell').dataset.theme = value;
      }, theme);
      await expect.poll(() => grid.locator('.pos-stock-badge').evaluateAll(badges =>
        badges.length > 0 && badges.every(badge => getComputedStyle(badge).backgroundColor.startsWith('rgb('))
      )).toBe(true);
      await expect(cart).not.toHaveCSS('scrollbar-width', 'none');
      await expect(cart).not.toHaveCSS('scrollbar-color', /^(transparent|rgba\(0, 0, 0, 0\))/);
      await expect.poll(() => cart.evaluate(el => {
        el.scrollTop = el.scrollHeight;
        return el.scrollTop;
      })).toBeGreaterThan(0);
      await expect(page.locator('.pos-charge-button')).toBeInViewport({ ratio: 1 });
      await expect(check).toHaveCount(0);
      await bag.click();
      await expect(bag).toBeChecked();
      await expect(check).toBeVisible();
      await bag.click();
      await expect(bag).not.toBeChecked();
      await expect(check).toHaveCount(0);
    }
  }
});
