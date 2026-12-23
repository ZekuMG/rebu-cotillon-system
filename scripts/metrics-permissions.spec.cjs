const { test, expect } = require('playwright/test');
const { build } = require('esbuild');
const { readFileSync } = require('node:fs');

test.use({ locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' });

let script;
test.beforeAll(async () => {
  // Probar la caché real de pestañas sin arrancar la sesión ni los servicios de App.
  const app = readFileSync('src/App.jsx', 'utf8');
  const panel = app.slice(app.indexOf('function PersistentTabPanel('), app.indexOf('function TabLoadingFallback('));
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React, { useRef, Suspense, useLayoutEffect } from 'react';
        import { createRoot } from 'react-dom/client';
        import { flushSync } from 'react-dom';
        import MetricsView from './src/views/MetricsView';
        ${panel}
        function TabLoadingFallback() { return null; }
        const inventory = [{ id: 1, title: 'Globo azul', category: 'Fiesta', stock: 9, purchasePrice: 40 }];
        const transactions = [
          ['Ana', 'Socia Luz', 100], ['Ana', 'Socia Mar', 200],
          ['Leo', 'Socia Luz', 300], ['Leo', 'Socia Mar', 400],
          ['Ana', 'Socia Luz', 500, 'Debito'],
        ].map(([user, name, total, payment = 'Efectivo'], i) => ({
          id: i + 1, user, client: { name }, total, payment, createdAt: '2026-03-16T14:00:00Z',
          items: [{ id: 1, title: 'Globo azul', qty: 1, price: total, cost: 40 }],
        }));
        const root = createRoot(document.querySelector('main'));
        function Workspace({ user, active }) {
          // La primera actualización visible ya debe respetar el permiso, antes de los efectos.
          useLayoutEffect(() => {
            window.firstCommit = {
              section: document.querySelector('.metrics-view').dataset.section,
              chips: [...document.querySelectorAll('.metrics-filter-chip')].map(el => el.textContent),
              sales: document.querySelector('#metrics-story-tab-sales')?.textContent,
              insight: document.querySelector('.metrics-takeaway')?.textContent,
            };
          });
          return <PersistentTabPanel tab="metrics" activeTab={active ? 'metrics' : 'pos'}>
            <MetricsView inventory={inventory} transactions={transactions} currentUser={user} isActive={active} />
          </PersistentTabPanel>;
        }
        window.renderMetrics = ({ users = true, clients = true, profit = true, active = true } = {}) => {
          const user = { id: 1, effectivePermissions: {
            'metrics.view': true, 'metrics.export': true, 'metrics.viewUsers': users,
            'metrics.viewClients': clients, 'metrics.viewProfit': profit,
          } };
          flushSync(() => root.render(<Workspace user={user} active={active} />));
          return window.firstCommit;
        };
        window.renderMetrics();
      `,
    },
    bundle: true, write: false, outfile: 'metrics.js', loader: { '.jpg': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  script = outputFiles.find(file => file.path.endsWith('.js')).text;
});

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => route.abort());
  await page.clock.setFixedTime(new Date('2026-03-16T15:00:00Z'));
  await page.setContent('<style>.hidden {display:none}</style><main></main>');
  await page.addScriptTag({ content: script });
});

const render = (page, options) => page.evaluate(next => window.renderMetrics(next), options);
const field = (page, name) => page.locator('[name="metrics-' + name + '"]');
const toggle = page => page.locator('.metrics-filter-toggle').click();
const section = (page, id) => page.locator('#metrics-section-tab-' + id).click();

async function filterSales(page) {
  await page.locator('.metrics-period-select select').selectOption('today');
  await toggle(page);
  await field(page, 'pago').selectOption({ label: 'Efectivo' });
  await field(page, 'usuario').selectOption({ label: 'Ana' });
  await field(page, 'cliente').selectOption({ label: 'Socia Luz' });
  await expect(page.locator('#metrics-story-tab-sales')).toContainText('1 venta');
}

test('Reduce permisos de a uno con filtros abiertos y plegados, y actualiza el CSV', async ({ page }) => {
  await filterSales(page);
  const first = await render(page, { users: false });
  expect(first.sales).toContain('2 ventas');
  await expect(field(page, 'usuario')).toHaveCount(0);
  await expect(field(page, 'cliente').locator('option:checked')).toHaveText('Socia Luz');
  await toggle(page);
  await expect(page.locator('.metrics-filter-chip')).toHaveText(['Pago: Efectivo', 'Cliente: Socia Luz']);
  await section(page, 'clients');
  const restricted = await render(page, { users: false, clients: false });
  expect(restricted.section).toBe('summary');
  expect(restricted.insight).toBeUndefined();
  expect(restricted.sales).toContain('4 ventas');
  expect(restricted.chips).toEqual(['Pago: Efectivo']);
  const download = page.waitForEvent('download');
  await page.getByTitle('Descargar en Excel (CSV)').click();
  const csv = readFileSync(await (await download).path(), 'utf8');
  expect(csv).toContain('Resumen;Ventas;4\n');
  expect(csv).toContain('Resumen;Ingreso bruto;1000\n');
  expect(csv).not.toMatch(/Clientes;|Usuarios;|Socia Luz|Ana/);
  await render(page, {});
  await toggle(page);
  await expect(field(page, 'usuario')).toHaveValue('');
  await expect(field(page, 'cliente')).toHaveValue('');
  await expect(page.locator('.metrics-period-select select')).toHaveValue('today');
  await expect(field(page, 'pago').locator('option:checked')).toHaveText('Efectivo');
});

test('Al retirar solo Socios conserva el usuario, la búsqueda y la sección permitida', async ({ page }) => {
  await filterSales(page);
  await toggle(page);
  await section(page, 'products');
  const search = page.locator('[name="metrics-product-search"]');
  await search.fill('globo');
  const first = await render(page, { clients: false });
  expect(first.chips).toEqual(['Pago: Efectivo', 'Usuario: Ana']);
  expect(first.section).toBe('products');
  await expect(search).toHaveValue('globo');
  await section(page, 'summary');
  await expect(page.locator('#metrics-story-tab-sales')).toContainText('2 ventas');
  await section(page, 'payments');
  const history = page.locator('table').last();
  await expect(history).toContainText('Ana');
  await expect(history).not.toContainText('Socia Luz');
  await render(page, { clients: false, users: false });
  await expect(history).not.toContainText('Ana');
  await expect(history.locator('tbody tr')).toHaveCount(4);
  await page.evaluate(() => {
    window.print = () => { window.printed = document.querySelector('main').innerText; };
  });
  await page.getByTitle('Imprimir o guardar en PDF').click();
  const printed = await page.evaluate(() => window.printed);
  expect(printed).toContain('Efectivo');
  expect(printed).not.toMatch(/Socia Luz|Socia Mar|\bAna\b|\bLeo\b/);
});

test('Al quitar los últimos filtros privados vuelve a calcular la ganancia de todo el período', async ({ page }) => {
  await filterSales(page);
  await field(page, 'pago').selectOption('');
  await toggle(page);
  const profit = page.locator('#metrics-story-tab-profit');
  await expect(profit).toContainText('¿Cuánto dejó?');
  const first = await render(page, { clients: false, users: false });
  expect(first.chips).toEqual([]);
  expect(first.sales).toContain('5 ventas');
  await expect(profit).toContainText('¿Cuánto gané?');
  await expect(page.locator('.metrics-filter-toggle')).toHaveText('Filtrar');
  await render(page, {});
  await expect(page.locator('.metrics-filter-chip')).toHaveCount(0);
});

test('No recupera filtros ni selección privada si se quitan y devuelven permisos estando en otra sección', async ({ page }) => {
  await filterSales(page);
  await toggle(page);
  await section(page, 'users');
  await page.locator('.metrics-pie-legend button').filter({ hasText: 'Ana' }).click();
  await expect(page.locator('#metrics-active-section')).toContainText('Ultimas ventas de Ana');
  await render(page, { active: false });
  await render(page, { active: false, users: false, clients: false });
  await render(page, { active: false });
  const first = await render(page, {});
  expect(first.section).toBe('summary');
  expect(first.chips).toEqual(['Pago: Efectivo']);
  expect(first.sales).toContain('4 ventas');
  await section(page, 'users');
  await expect(page.locator('.metrics-pie-legend button[aria-pressed="true"]')).toHaveCount(0);
});

test('Al revocar Ganancias se cierra el detalle restringido y se conserva el de ventas', async ({ page }) => {
  const detail = page.locator('#metrics-story-detail');
  for (const card of ['money', 'profit']) {
    await page.locator('#metrics-story-tab-' + card).click();
    await expect(detail).toHaveAttribute('aria-labelledby', 'metrics-story-tab-' + card);
    await render(page, { profit: false });
    await expect(detail).toHaveAttribute('aria-labelledby', 'metrics-story-tab-tasks');
    await expect(detail).not.toContainText(/ganancia|mercadería|margen/i);
    await render(page, {});
    await expect(detail).toHaveAttribute('aria-labelledby', 'metrics-story-tab-tasks');
  }
  await page.locator('#metrics-story-tab-sales').click();
  await render(page, { profit: false });
  await expect(detail).toHaveAttribute('aria-labelledby', 'metrics-story-tab-sales');
});
