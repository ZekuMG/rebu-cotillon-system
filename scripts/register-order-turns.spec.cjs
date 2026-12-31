const { test, expect } = require('playwright/test');

const origin = 'http://127.0.0.1:5174';
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const product = 'Agregar Pack Globos Metalizados Dorados';
const dialog = page => page.getByRole('dialog', { name: 'Cerrar caja' });

async function openRegister(page, cash) {
  await button(page, /Caja cerrada/i).click();
  await page.getByPlaceholder('0', { exact: true }).fill(cash);
  await page.locator('input[type=time]').fill('23:59');
  await button(page, /^Abrir caja$/i).click();
  await expect(button(page, /Caja abierta/i)).toBeVisible();
}

async function checkRegister(page, invoiced, payments, cash, count) {
  await button(page, /Caja abierta/i).click();
  const panel = dialog(page);
  for (const [label, amount] of [['Total facturado', invoiced], ['Cobros − gastos', payments], ['Efectivo a contar', cash]]) {
    await expect(panel.getByText(label, { exact: true }).locator('..')).toContainText(amount);
  }
  await expect(panel.getByText(count, { exact: true })).toBeVisible();
  await expect(panel).not.toContainText('−$0');
}

async function saveClose(page) {
  await button(page, 'Procesar cierre').click();
  await button(page, /Sí, generar reporte/i).click();
  await expect(button(page, /Caja cerrada/i)).toBeVisible();
  await button(page, 'Entendido').click();
}

async function checkStock(page, value) {
  await button(page, 'Registrar seña').click();
  await expect(button(page, product)).toContainText(value);
  await button(page, 'Volver').click();
}

async function refund(page) {
  await button(page, 'Más acciones').click();
  await button(page, 'Cancelar reserva').click();
  await button(page, 'Devolver seña').click();
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1360, height: 768 });
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/bot-api/')) return route.fulfill({ json: {} });
    return route.continue();
  });
  await page.goto(origin + '/?demo=1');
  await button(page, 'Logo de Rebu').click({ clickCount: 3, delay: 120 });
  await page.locator('input[type=password]').fill('1234');
  await button(page, 'Ingresar').click();
  await expect(page.getByText('Modo demo local', { exact: true })).toBeVisible();
  await button(page, 'Pedidos').click();
  await button(page, /Productos señados/).click();
  await openRegister(page, '1000');
  await button(page, 'Registrar seña').click();
  await button(page, /Socio Prueba Socio/).click();
  await button(page, product).click();
  await page.getByRole('spinbutton', { name: 'Monto de seña' }).fill('400');
  await button(page.getByRole('dialog', { name: 'Registrar seña' }), 'Registrar seña').click();
  await button(page, 'Entendido').click();
  await checkRegister(page, '$0', '$400', '$1.400', '0 ventas');
  await saveClose(page);
});

test('el saldo mixto del segundo turno genera una sola venta sin repetir la seña', async ({ page }) => {
  await openRegister(page, '2000');
  await checkRegister(page, '$0', '$0', '$2.000', '0 ventas');
  await expect(dialog(page)).toContainText('Sin cobros registrados');
  await button(page, 'Cancelar').click();
  await button(page, 'Cobrar saldo').click();
  await button(page, /Dividir entre dos medios de pago/).click();
  await page.getByRole('spinbutton', { name: 'Importe del primer medio de pago' }).fill('1100');
  await expect(page.getByRole('dialog', { name: 'Cobrar saldo' })).toContainText('$2.000,00');
  await button(page, /Confirmar pago de/).click();
  await button(page, 'Entendido').click();
  await checkRegister(page, '$3.500', '$3.100', '$3.100', '1 venta');
  await expect(dialog(page).getByText('Efectivo', { exact: true }).locator('..')).toContainText('$1.100');
  await expect(dialog(page).getByText('Débito', { exact: true }).locator('..')).toContainText('$2.000');
  await saveClose(page);
});

test('la devolución con caja cerrada se frena antes de reponer el producto', async ({ page }) => {
  await checkStock(page, '49');
  await refund(page);
  await expect(page.getByText(/Abrí la caja antes de cobrar o devolver/)).toBeVisible();
  await button(page, 'Entendido').click();
  await checkStock(page, '49');
  await openRegister(page, '2000');
  await refund(page);
  await button(page, 'Entendido').click();
  await checkStock(page, '50');
  await checkRegister(page, '$0', '$-400', '$1.600', '0 ventas');
  await saveClose(page);
});
