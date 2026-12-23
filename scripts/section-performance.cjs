// node scripts/section-performance.cjs build <nombre>
// node scripts/section-performance.cjs run <nombre> [repeticiones]
// node scripts/section-performance.cjs compare <nombre> 5 <base>
// node scripts/section-performance.cjs metrics <nombre> 5 <base>
// node scripts/section-performance.cjs returns <nombre> 5 <base>
// node scripts/section-performance.cjs counter <nombre> 7 <base>
// node scripts/section-performance.cjs long-metrics <nombre> 7 <base>
// node scripts/section-performance.cjs metrics-filters <nombre> 7 <base>
// node scripts/section-performance.cjs verify <nombre> 1
// Compila la app con un conjunto de datos demo aislado y conserva el build para repetir la comparación.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const [, , action, name = 'actual', rounds = '5', base = 'before'] = process.argv;
if (![name, base].every(value => /^[a-zA-Z0-9_-]+$/.test(value))) throw new Error('Nombre de medición inválido');
const sampleFiles = {
  metrics: 'first-search.json', returns: 'returns.json', counter: 'counter.json',
  'long-metrics': 'long-metrics.json', 'metrics-filters': 'metrics-filters.json',
};
const paired = Object.hasOwn(sampleFiles, action);
if ((!paired && !['build', 'run', 'compare', 'verify'].includes(action)) || !Number.isInteger(+rounds) || +rounds < 1) {
  throw new Error('Usar build, run, compare, metrics, returns, counter, long-metrics, metrics-filters o verify, con un número positivo de repeticiones');
}
const dir = path.resolve('output/sections', name);

async function buildFixture() {
  const { build } = await import('vite');
  await build({
    build: { outDir: dir, emptyOutDir: false, copyPublicDir: false },
    plugins: [{
      name: 'section-local-fixture',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('/src/App.jsx')) return;
        const start = code.indexOf('const applyLocalDemoSnapshot =');
        const end = code.indexOf('setOfflineSnapshotAt(savedAt)', start);
        assert(start > 0 && end > start);
        const seed = code.slice(start, end)
          .replace('const store = getLocalDemoStore();', 'const store = window.sectionFixture;')
          .replace('Array.isArray(INITIAL_TRANSACTIONS) ? INITIAL_TRANSACTIONS : []', 'store.sales')
          .replace('setAgendaContacts([])', 'setAgendaContacts(store.contacts)')
          .replace('setDailyLogs([])', 'setDailyLogs(store.logs)')
          .replace('setHistoryLogs([])', 'setHistoryLogs(store.logs)')
          .replace('setExpenses([])', 'setExpenses(store.expenses)')
          .replace('setPastClosures([])', 'setPastClosures(store.closures)')
          .replace('setBudgets([])', 'setBudgets(store.budgets)')
          .replace('setOrders([])', 'setOrders(store.orders)');
        return (code.slice(0, start) + seed + code.slice(end))
          .replace('setCurrentUser(verifiedUser);', 'performance.mark("session-ready"); setCurrentUser(verifiedUser);');
      },
    }],
  });
}

function setupData() {
  const rows = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
  const categories = rows(25, i => ({ name: 'Familia ' + i }));
  const today = new Date();
  const dated = days => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days, 12);
    const two = n => String(n).padStart(2, '0');
    return { createdAt: d.toISOString(), date: two(d.getDate()) + '/' + two(d.getMonth() + 1) + '/' + (d.getFullYear() % 100), time: '12:00:00' };
  };
  const products = rows(5000, i => ({
    id: 1 + i, title: ['Vela', 'Globo de látex', 'Bolsa', 'Serpentina'][i % 4] + ' ' + i,
    stock: i % 28, price: 1100 + i, purchase_price: 550, category: categories[i % 25].name,
    barcode: String(7790000000000 + i), product_type: 'quantity', created_at: dated(i % 200).createdAt,
  }));
  const clients = rows(2000, i => ({ id: 1 + i, name: 'Socio ' + (i + 1), member_number: i + 100,
    phone: '11600' + (10000 + i), points: i % 550, is_active: true, created_at: dated(i * 47 % 365).createdAt }));
  const contacts = rows(500, i => ({ id: i + 1, name: 'Comercio ' + i, contactType: 'supplier', isActive: true, phone: '1162012' + (100 + i) }));
  const sales = rows(3000, i => {
    const product = products[i * 7 % products.length];
    const stamp = dated(Math.floor(i / 30));
    return {
      ...stamp, id: 3000 - i, user: 'Caja', total: product.price, payment: i % 2 ? 'Efectivo' : 'Debito',
      client: clients[i % clients.length], status: 'completed',
      items: [{ id: product.id, title: product.title, price: product.price, qty: 1, cost: 550, product_type: 'quantity' }],
    };
  });
  const logs = sales.map(({ id, date, time, createdAt, total }, i) => ({
    id, date, timestamp: time, createdAt, user: 'Caja',
    action: i % 10 ? 'Venta Realizada' : 'Sesion Iniciada',
    details: i % 10 ? { transactionId: id, total } : { sessionId: 's-' + i, startedAt: createdAt },
  }));
  const expenses = rows(350, i => ({ id: i + 1, ...dated(Math.floor(i / 4)), user: 'Caja',
    description: 'Compra ' + i, amount: i + 50, category: 'Varios', paymentMethod: 'Efectivo' }));
  const closures = rows(365, i => ({ id: 365 - i, ...dated(i), totalSales: 50000, user: 'Caja', type: 'Manual' }));
  const order = i => ({ id: i + 1, ...dated(i % 100), customerName: clients[i].name,
    memberId: i + 1, totalAmount: 5000, paidTotal: 1000, remainingAmount: 4000, items: sales[i].items, status: 'Pendiente' });
  window.sectionFixture = {
    categories, products, clients, contacts, sales, logs, expenses, closures, orders: rows(300, order),
    budgets: rows(300, order), offers: [], rewards: [],
    register_state: [{ id: 1, is_open: true, opening_balance: 1000, closing_time: '23:59', opened_at: today.toISOString() }],
  };
}

const tabs = [
  ['dashboard', 'Control de Caja'], ['inventory', 'Inventario'], ['pos', 'Punto de Venta'],
  ['clients', 'Socios'], ['agenda', 'Agenda'], ['orders', 'Pedidos'], ['metrics', 'Métricas'],
  ['bulk-editor', 'Productos (Avanzado)'], ['ai-images', 'Estudio de imágenes IA'],
  ['history', 'Historial (ventas, gastos y cierres de caja)'], ['reports', 'Cierres de caja'],
  ['settings', 'Ajustes', true], ['ticket-test', 'Prueba de tickets', true],
  ['user-management', 'Gestión de usuarios', true], ['extras', 'Gestion de Extras', true],
  ['logs', 'Registro de Acciones', true], ['sessions', 'Gestor de Sesiones', true],
  ['whatsapp', 'WhatsApp'],
];

async function checkNavigation(page, countOverview) {
  const panel = page.locator('main.app-main-content > .block');
  const reachLast = async (container, selector, size) => {
    const rows = container.locator(selector);
    for (let count = await rows.count(); count < size; count = await rows.count()) {
      await container.evaluate(el => { el.scrollTop = el.scrollHeight; });
      await rows.nth(count).waitFor({ state: 'attached', timeout: 3000 });
    }
    assert.equal(await rows.count(), size);
  };
  await reachLast(panel.locator('.wa-rows'), '.wa-row', 60);
  const reads = countOverview();
  assert(reads > 0);
  await page.getByTitle('Menú de usuario', { exact: true }).click();
  await page.getByRole('button', { name: 'Gestion de Extras', exact: true }).click();
  await panel.getByText('Familia 0', { exact: true }).first().waitFor();
  const lists = panel.locator('div.overflow-y-auto').filter({ has: page.locator(':scope > .grid') });
  const categoryList = lists.filter({ hasText: 'productos vinculados' }).last();
  const productList = lists.filter({ has: page.getByTitle('Quitar de la categoria') }).last();
  await reachLast(categoryList, ':scope > .grid > div', 25);
  await reachLast(productList, 'button[title="Quitar de la categoria"]', 200);
  const viewport = page.viewportSize();
  const minWidths = () => page.evaluate(() =>
    ['body', '#root', '.app-shell'].map(selector => getComputedStyle(document.querySelector(selector)).minWidth));
  const pos = page.getByRole('button', { name: 'Punto de Venta', exact: true });
  await pos.click();
  await page.setViewportSize({ ...viewport, width: 780 });
  assert.deepEqual(await minWidths(), ['720px', '720px', '720px']);
  const input = panel.getByLabel('Buscar producto en punto de venta');
  await input.fill('7790000000001');
  await panel.getByText('Globo de látex 1', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Inventario', exact: true }).click();
  assert.deepEqual(await minWidths(), ['1024px', '1024px', '1024px']);
  await page.setViewportSize(viewport);
  await panel.getByLabel('Buscar producto en inventario').fill('7790000000002');
  await panel.getByText('Bolsa 2', { exact: true }).first().waitFor();
  await pos.click();
  assert.equal(await input.inputValue(), '7790000000001');
  const metrics = page.getByRole('button', { name: 'Métricas', exact: true });
  await metrics.click();
  const expenses = panel.getByRole('group', { name: 'Series visibles' }).getByRole('button', { name: 'Gastos' });
  const original = await expenses.getAttribute('aria-pressed');
  await expenses.click();
  const toggled = await expenses.getAttribute('aria-pressed');
  assert.notEqual(toggled, original);
  const chart = panel.locator('.metrics-analysis-grid .recharts-wrapper > svg.recharts-surface').first();
  const width = await chart.getAttribute('width');
  await pos.click();
  assert(await page.locator('#metrics-section-tab-products').evaluate(button => {
    button.focus();
    return document.activeElement !== button && !button.closest('.metrics-view').contains(
      document.elementFromPoint(innerWidth / 2, innerHeight / 2));
  }));
  await page.setViewportSize({ ...viewport, width: 1240 });
  await metrics.click();
  await page.waitForFunction(original => {
    const svg = document.querySelector('.metrics-analysis-grid .recharts-wrapper > svg.recharts-surface');
    const container = svg?.closest('.recharts-wrapper').parentElement;
    return container && svg.getAttribute('width') !== original
      && Math.abs(svg.getBoundingClientRect().width - container.clientWidth) <= 1;
  }, width, { timeout: 4000 });
  await page.setViewportSize(viewport);
  await page.waitForFunction(original => {
    const svg = document.querySelector('.metrics-analysis-grid .recharts-wrapper > svg.recharts-surface');
    return svg?.getAttribute('width') === original;
  }, width, { timeout: 4000 });
  assert.equal(await expenses.getAttribute('aria-pressed'), toggled);
  await expenses.click();
  await panel.locator('#metrics-section-tab-products').click();
  const search = panel.locator('[name="metrics-product-search"]');
  await search.fill('7790000004999');
  const result = panel.locator('tbody td[title="Serpentina 4999"]').first();
  await result.waitFor();
  await page.getByRole('button', { name: /^Historial \(ventas/ }).click();
  await metrics.click();
  assert.equal(await search.inputValue(), '7790000004999');
  await result.waitFor();
  await panel.locator('#metrics-section-tab-summary').click();
  // El intervalo de la bandeja es de 10 s. La insignia lateral consulta otro recurso.
  await page.waitForTimeout(10200);
  assert.equal(countOverview(), reads);
  const overview = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/overview'), { timeout: 5000 });
  await page.getByRole('button', { name: 'WhatsApp', exact: true }).click();
  await panel.locator('.wa-row').first().waitFor();
  await overview;
}

// Medir una primera búsqueda real apenas se ve el resumen, sin dar tiempo
// extra a la preparación del índice ni perder el costo de montar Productos.
async function measureFirstSearch(page) {
  return page.evaluate(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const wait = async ready => {
      const start = performance.now();
      await Promise.resolve();
      while (!ready()) {
        if (performance.now() - start > 6000) throw Error('Métricas no mostró el resultado esperado: ' + ready);
        await frame();
      }
      void document.querySelector('#metrics-active-section').scrollHeight;
      return performance.now();
    };
    const tab = Array.from(document.querySelectorAll('.app-sidebar-button-control'))
      .find(button => button.getAttribute('aria-label') === 'Métricas');
    await frame();
    const start = performance.now();
    tab.click();
    const summary = await wait(() => document.querySelector('#metrics-story-tab-sales'));
    const click = performance.now();
    document.querySelector('#metrics-section-tab-products').click();
    const first = () => document.querySelector('#metrics-active-section tbody td')?.title;
    const ranking = await wait(() => first() === 'Bolsa 4998');
    const input = document.querySelector('[name="metrics-product-search"]');
    input.focus();
    const code = '7790000004999';
    const typing = performance.now();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, code);
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: code }));
    const found = await wait(() => first() === 'Serpentina 4999');
    return {
      summary: summary - start, products: ranking - click,
      search: found - typing, total: found - start,
    };
  });
}

// Comprobar el regreso con los dos gráficos listos y también el costo de salir
// enseguida a otra vista. Un panel vacío no cuenta como una apertura.
async function measureReturns(page) {
  return page.evaluate(async ({ labels, route }) => {
    const times = {};
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const visit = async (key, sample) => {
      const button = Array.from(document.querySelectorAll('.app-sidebar-button-control'))
        .find(item => item.getAttribute('aria-label') === labels[key]);
      if (!button) throw Error('No aparece ' + key);
      await frame();
      const start = performance.now();
      button.click();
      const ready = () => {
        const panel = document.querySelector('main.app-main-content > .block');
        if (!panel?.offsetHeight || document.body.dataset.activeWorkspace !== key) return false;
        if (sample === 'products') {
          return panel.querySelector('[name="metrics-product-search"]')?.value === '7790000004999'
            && panel.querySelector('tbody td[title="Serpentina 4999"]')?.offsetHeight;
        }
        if (key === 'metrics') {
          const charts = panel.querySelectorAll('.metrics-analysis-grid .recharts-wrapper > svg.recharts-surface');
          return charts.length === 2 && Array.from(charts).every(svg =>
            svg.getBoundingClientRect().width > 0 && svg.querySelector('.recharts-xAxis text'));
        }
        return panel.firstElementChild && panel.textContent.trim() !== 'Cargando modulo';
      };
      await Promise.resolve();
      while (!ready()) {
        if (performance.now() - start > 6000) throw Error('Sin contenido al abrir ' + key);
        await frame();
      }
      if (sample) times[sample] = performance.now() - start;
      await frame();
      await frame();
      void document.querySelector('main.app-main-content > .block').scrollHeight;
      const elapsed = performance.now() - start;
      if (sample) times[sample + 'Frames'] = elapsed;
      await new Promise(resolve => setTimeout(resolve, 80));
      return elapsed;
    };
    if (route === 'metrics-filters') {
      await visit('metrics');
      document.querySelector('.metrics-filter-toggle').click();
      await frame();
      const status = document.querySelector('#metrics-filter-panel select[name="metrics-estado"]');
      status.value = 'completed';
      status.dispatchEvent(new Event('change', { bubbles: true }));
      await frame();
      const checkFilters = () => {
        const panel = document.querySelector('main.app-main-content > .block #metrics-filter-panel');
        if (panel?.querySelector('[name="metrics-estado"]')?.value !== 'completed'
          || panel.querySelector('[name="metrics-producto"]').options.length !== 5001) {
          throw Error('No se conservaron el filtro y los 5.000 productos');
        }
      };
      checkFilters();
      // Primero se montan tres pantallas nuevas y después se reutiliza una.
      await visit('inventory');
      await visit('pos');
      await visit('orders');
      await visit('metrics', 'fromOrders');
      checkFilters();
      await visit('pos', 'pos');
      await visit('metrics', 'fromPos');
      checkFilters();
      return times;
    }
    if (route === 'long-metrics') {
      await visit('metrics', 'fromOrders');
      await visit('inventory', 'inventory');
      await visit('metrics', 'fromInventory');
      await visit('pos', 'pos');
      await visit('metrics', 'fromPos');
      document.querySelector('#metrics-section-tab-products').click();
      await frame();
      const input = document.querySelector('[name="metrics-product-search"]');
      const code = '7790000004999';
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, code);
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: code }));
      const start = performance.now();
      while (!document.querySelector('#metrics-active-section tbody td[title="Serpentina 4999"]')) {
        if (performance.now() - start > 6000) throw Error('No se encontró el producto');
        await frame();
      }
      await visit('history', 'history');
      await visit('metrics', 'products');
      return times;
    }
    const first = await visit('metrics');
    const editor = await visit('bulk-editor');
    await visit('ai-images');
    const history = await visit('history');
    const fromHistory = await visit('metrics');
    const inventory = await visit('inventory');
    const fromInventory = await visit('metrics');
    const pos = await visit('pos');
    const fromPos = await visit('metrics');
    const backToHistory = await visit('history');
    return { first, editor, history, fromHistory, inventory, fromInventory, pos, fromPos, backToHistory };
  }, { labels: Object.fromEntries(tabs), route: action });
}

// Registrar también el tiempo desde Ingresar para detectar si una mejora
// después de autenticar traslada la espera al propio inicio de sesión.
async function measureCounter(page) {
  return page.evaluate(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const wait = async (ready, label) => {
      const start = performance.now();
      await Promise.resolve();
      while (!ready()) {
        if (performance.now() - start > 6500) throw Error('Sin resultado en ' + label);
        await frame();
      }
      void document.querySelector('main.app-main-content > .block').scrollHeight;
      return performance.now();
    };
    const open = async (label, ready) => {
      const button = [...document.querySelectorAll('.app-sidebar-button-control')]
        .find(item => item.getAttribute('aria-label') === label);
      await frame();
      const start = performance.now();
      button.click();
      await wait(ready, label);
      await frame();
      await frame();
      return performance.now() - start;
    };
    const search = async (input, value, ready) => {
      input.focus();
      const start = performance.now();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }));
      return (await wait(ready, value)) - start;
    };
    const cashReady = () => document.querySelector('.dashboard-view [title*="Ticket #"]')?.offsetHeight;
    await wait(cashReady, 'Caja');
    await frame();
    await frame();
    const end = performance.now();
    const login = end - performance.getEntriesByName('login-click').at(-1).startTime;
    const cash = end - performance.getEntriesByName('session-ready').at(-1).startTime;
    const editor = await open('Productos (Avanzado)', () => document.querySelector('.bulk-editor-product-row input')?.offsetHeight);
    const editorCode = await search(document.querySelector('.bulk-editor-view input[aria-label="Buscar producto"]'),
      '7790000004999', () => document.querySelectorAll('.bulk-editor-product-row').length === 1 &&
      document.querySelector('.bulk-editor-product-row button[aria-label="Seleccionar Serpentina 4999"]'));
    const cashBack = await open('Control de Caja', cashReady);
    const editorBack = await open('Productos (Avanzado)', () =>
      document.querySelector('.bulk-editor-product-row button[aria-label="Seleccionar Serpentina 4999"]')?.offsetHeight);
    return { login, cash, editor, editorCode, cashBack, editorBack };
  });
}

async function measure(browser, files) {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 768 }, locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires',
  });
  const errors = [];
  let overviewReads = 0;
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
  await page.addInitScript(setupData);
  await page.routeWebSocket('**/*', () => {});
  const conversations = Array.from({ length: 60 }, (_, i) => ({
    phone: String(5491100008001 + i), contact_name: 'Contacto ' + i, status: 'human',
    latest_message: { id: i + 1, direction: 'inbound', content: 'Consulta sobre un producto', created_at: new Date().toISOString() },
  }));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (/\/rest\/v1\/(logs|rpc\/search_logs(_summary)?)$/.test(url.pathname)) {
      const session = url.searchParams.get('action')?.startsWith('in.');
      const json = Array.from({ length: 50 }, (_, i) => ({
        id: 250 - i, user: 'Caja', created_at: new Date(Date.now() - i * 60000).toISOString(),
        action: session ? 'Sesion Iniciada' : 'Venta Realizada',
        details: session ? { sessionId: 'demo-' + i, userName: 'Caja', deviceName: 'Puesto local ' + i } : { transactionId: 250 - i },
      }));
      return route.fulfill({ json, headers: { 'access-control-allow-origin': '*' } });
    }
    if (url.origin !== 'http://127.0.0.1:5174') return route.abort('internetdisconnected');
    if (url.pathname.endsWith('/overview')) overviewReads++;
    if (url.pathname.startsWith('/bot-api/')) return route.fulfill({
      json: url.pathname.endsWith('/overview')
        ? { mode: 'copilot', runtime: { whatsapp_connection_state: 'open' }, conversations }
        : { state: 'open', data: [] },
    });
    const file = files.get(url.pathname);
    return file ? route.fulfill(file) : route.fulfill({ status: 404 });
  });
  await page.goto('http://127.0.0.1:5174/?demo=1');
  await page.getByRole('button', { name: 'Logo de Rebu' }).click({ clickCount: 3, delay: 110 });
  await page.locator('input[type=password]').fill('1234');
  const login = page.getByRole('button', { name: 'Ingresar', exact: true });
  if (action === 'counter') {
    await login.evaluate(button => button.addEventListener('click', () => performance.mark('login-click'), { once: true }));
  }
  await login.click();
  await page.locator('.app-shell').waitFor();
  const longRoute = action === 'long-metrics';
  const data = action === 'metrics' ? await measureFirstSearch(page)
    : ['returns', 'metrics-filters'].includes(action) ? await measureReturns(page)
    : action === 'counter' ? await measureCounter(page)
    : await page.evaluate(async ({ tabs, longRoute }) => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const results = [];
    for (const pass of ['first', 'back']) {
      for (const [key, label, menu] of tabs) {
        // Volver a medir con el resto de las pantallas ya montadas, desde Pedidos.
        if (longRoute && pass === 'back' && key === 'metrics') return results;
        let start;
        if (key === 'dashboard' && pass === 'first') {
          start = performance.getEntriesByName('session-ready').at(-1).startTime;
        } else {
          if (menu) {
            document.querySelector('button[title="Menú de usuario"]').click();
            await frame();
          }
          const selector = menu ? '.app-user-menu button' : key === 'reports' ? '.app-history-switch button' : '.app-sidebar-button-control';
          const button = Array.from(document.querySelectorAll(selector)).find(button =>
            (button.getAttribute('aria-label') || button.textContent).trim() === label);
          if (!button) throw Error('No aparece ' + key + ' en ' + document.querySelector('.app-sidebar')?.innerText);
          await frame();
          start = performance.now();
          button.click();
        }
        const mounted = () => {
          const panel = document.querySelector('main.app-main-content > .block');
          if (!panel || panel.textContent.trim() === 'Cargando modulo') return false;
          if (key === 'logs' && !panel?.innerText.includes('50 registros en esta página')) return false;
          if (key === 'sessions' && !panel?.innerText.includes('Puesto local')) return false;
          if (key === 'whatsapp' && !panel?.querySelector('.wa-row')) return false;
          return document.body.dataset.activeWorkspace === key && panel.offsetHeight && panel.firstElementChild && panel;
        };
        await Promise.resolve();
        while (!mounted()) {
          if (performance.now() - start > 8000) throw Error(key + ' sin contenido ' + document.body.innerText.slice(0, 500));
          await frame();
        }
        // Incluir el cálculo de layout. El segundo cuadro permite completar los efectos de montaje.
        const panel = mounted();
        void panel.scrollHeight;
        const ms = performance.now() - start;
        await frame();
        await frame();
        void panel.scrollHeight;
        results.push({ key, pass, ms, frames: performance.now() - start,
          nodes: panel.getElementsByTagName('*').length, text: panel.innerText.slice(0, 80) });
        await new Promise(resolve => setTimeout(resolve, 80));
      }
    }
    return results;
  }, { tabs: longRoute ? tabs.filter(([key]) => !['ai-images', 'whatsapp'].includes(key)) : tabs, longRoute });
  const samples = longRoute ? await measureReturns(page) : data;
  if (action === 'verify') await checkNavigation(page, () => overviewReads);
  assert.deepEqual(errors, []);
  await page.close();
  return samples;
}

function readBuild(dir) {
  const files = new Map([['/', { body: fs.readFileSync(path.join(dir, 'index.html')), contentType: 'text/html; charset=utf-8' }]]);
  for (const file of fs.readdirSync(path.join(dir, 'assets'))) {
    files.set('/assets/' + file, { body: fs.readFileSync(path.join(dir, 'assets', file)),
      contentType: file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'image/jpeg' });
  }
  return { dir, files, data: [] };
}

async function run() {
  const builds = [readBuild(dir)];
  if (paired || action === 'compare') builds.unshift(readBuild(path.resolve('output/sections', base)));
  const browser = await chromium.launch();
  try {
    for (let i = 0; i < Number(rounds); i++) {
      for (const build of i % 2 ? [...builds].reverse() : builds) {
        build.data.push(await measure(browser, build.files));
        if (action !== 'verify') {
          const file = paired ? sampleFiles[action] : 'times.json';
          fs.writeFileSync(path.join(build.dir, file), JSON.stringify(build.data, null, 2));
        }
      }
      console.log('Completado', i + 1);
    }
  } finally { await browser.close(); }
  for (const build of builds) printTimes(build);
}

function printTimes({ dir, data }) {
  console.log(path.basename(dir));
  if (paired) {
    console.table(Object.fromEntries(Object.keys(data[0]).map(key => {
      const values = data.map(sample => sample[key]).sort((a, b) => a - b);
      return [key, ((values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2).toFixed(1)];
    })));
    return;
  }
  console.table(tabs.map(([key]) => {
    const median = (pass, field = 'ms') => {
      const values = data.map(row => row.find(r => r.key === key && r.pass === pass)[field]).sort((a, b) => a - b);
      return Math.round((values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2);
    };
    return { key, first: median('first'), back: median('back'), firstFrames: median('first','frames'),
      backFrames: median('back', 'frames'), nodes: median('first','nodes') };
  }));
}

(action === 'build' ? buildFixture() : run()).catch(error => { console.error(error); process.exitCode = 1; });
