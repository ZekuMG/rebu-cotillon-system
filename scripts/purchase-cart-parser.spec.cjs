const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { buildCartExtractionScript } = require('../electron-supplier-cart.cjs');
test('supplier cart extraction: Argentine prices, complete rows, duplicates and safe empty state', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const read = async (body) => {
      await page.setContent(`<base href="https://cotilloncasaalberto.com.ar/pedido/carrito.php"><h1>Mi Carrito</h1>${body}`);
      return page.evaluate(buildCartExtractionScript());
    };
    const row = '<tr><td>A123</td><td><a href="detalle.php?idp=456">Producto x12</a></td><td>$ 1.234,50</td><td><input name="cantidad[456]" value="2"></td><td>$ 2.469,00</td></tr>';
    const table = (rows) => `<table><tr><th>Código</th><th>Descripción</th><th>Precio unitario</th><th>Cantidad</th><th>Subtotal</th></tr>${rows}</table>`;
    const result = await read(table(row));
    assert.equal(result.status, 'found'); assert.equal(result.items[0].price, 123450); assert.equal(result.items[0].quantity, 2); assert.equal(result.items[0].id, 'ca:456');
    assert.equal((await read(table(row) + table(row))).items.length, 1);
    assert.equal((await read(table(row + row.replace('value="2"', 'value="3"')))).status, 'unrecognized');
    assert.equal((await read(table(row.replace('$ 1.234,50', 'Sin precio')))).status, 'unrecognized');
    assert.equal((await read('<p>Carrito vacío</p>')).items.length, 0);
    assert.equal((await read('<p hidden>Carrito vacío</p><p>Error del servidor</p>')).status, 'unrecognized');
    assert.equal((await read('<p>Error del servidor</p>')).status, 'unrecognized');
    assert.equal((await read('<input type="password">')).status, 'login_required');
  } finally { await browser.close(); }
});
