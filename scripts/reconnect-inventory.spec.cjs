const { test, expect } = require('playwright/test');
const { setTimeout: delay } = require('node:timers/promises');

test('al reconectar se conserva el catálogo completo y el lector usa los códigos vigentes', async ({ page }) => {
  test.setTimeout(100000);
  const now = new Date().toISOString();
  const earlier = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const product = (id, title, barcode) => ({
    id, title, barcode, is_active: true, price: 1000, purchasePrice: 500, stock: 9,
    category: '', product_type: 'quantity', created_at: earlier, updated_at: earlier,
  });
  const unchanged = product(18, 'Piñata arco iris', '0000018');
  const original = product(26, 'Guirnalda azul', '0000026');
  const relabeled = product(31, 'Varita de estrella', '0000031');
  const retired = product(34, 'Sombrero naranja', '0000034');
  const removed = product(44, 'Cortina de papel', '0000044');
  const initial = [unchanged, original, relabeled, retired, removed];
  const edited = { ...original, title: 'Guirnalda verde', barcode: '0090026', price: 1500, updated_at: now };
  // El código también debe reconciliarse si la fecha no permite distinguir el cambio.
  const recoded = { ...relabeled, barcode: '0090031' };
  const added = { ...product(52, 'Bengala dorada', '0000052'), created_at: now, updated_at: now };
  const current = [unchanged, edited, recoded, added];
  const remote = [...current, { ...retired, is_active: false, updated_at: now }];
  const password = 'inventory-fixture';
  const authId = '00000000-0000-4000-8000-000000000456';
  const user = {
    id: '00000000-0000-4000-8000-000000000123', name: 'Caja inventario', displayName: 'Caja inventario',
    role: 'owner', isActive: true, authUserId: authId, authEmail: 'inventory@example.invalid',
  };
  const cloudUser = { ...user, display_name: user.name, is_active: true, auth_user_id: authId, auth_email: user.authEmail };
  const register = { id: 1, is_open: true, opening_balance: 0, opened_at: now, closing_time: '23:59' };
  const encode = (record) => Buffer.from(JSON.stringify(record)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const token = [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({ sub: authId, aud: 'authenticated', role: 'authenticated', iat, exp: iat + 3600 }),
    'fixture',
  ].join('.');
  await page.addInitScript(({ now, user }) => {
    window.fixtureOnline = true;
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => window.fixtureOnline });
    localStorage.setItem('rebu_local_demo_mode', 'false');
    localStorage.setItem('party_shared_users_snapshot_v1', JSON.stringify({
      savedAt: now, authMode: 'supabase', scope: 'active', users: [user],
    }));
  }, { now, user });

  let reconnecting = false;
  let holdClients = false;
  let releaseClients;
  const clientsReady = new Promise((resolve) => { releaseClients = resolve; });
  const cursors = [];
  const details = [];
  const fullReads = [];
  const writes = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const localHost = (url) => ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
  await page.routeWebSocket('**/*', (socket) => {
    if (localHost(socket.url())) return socket.connectToServer();
    socket.onMessage((raw) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(String(raw));
      const response = event === 'phx_join' ? {
        postgres_changes: (payload.config?.postgres_changes || []).map((filter, index) => ({ ...filter, id: index + 1 })),
      } : {};
      socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]));
    });
  });
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (localHost(url)) return route.continue();
    if (url.pathname === '/auth/v1/token') {
      expect(req.postDataJSON().password).toBe(password);
      return route.fulfill({ json: {
        access_token: token, refresh_token: 'fixture-refresh', token_type: 'bearer', expires_in: 3600,
        user: { id: authId, aud: 'authenticated', role: 'authenticated', email: user.authEmail, app_metadata: { provider: 'email' }, user_metadata: {} },
      } });
    }
    if (!url.pathname.includes('/rest/v1/')) return route.abort();
    const endpoint = url.pathname.split('/').pop();
    if (endpoint.startsWith('verify_app_user_login')) return route.fulfill({ json: req.postDataJSON().p_password === password ? [cloudUser] : [] });
    if (endpoint === 'activate_app_user_permissions_after_login') return route.fulfill({ json: null });
    if (/app_users/.test(endpoint)) return route.fulfill({ json: [cloudUser] });
    if (req.headers().authorization !== `Bearer ${token}`) return route.fulfill({ status: 401, json: { message: 'Sin sesión' } });
    if (!['GET', 'HEAD'].includes(req.method()) && endpoint !== 'logs') writes.push(`${req.method()} ${endpoint}`);
    if (endpoint === 'clients' && holdClients) await clientsReady;
    if (endpoint === 'products') {
      const query = url.searchParams;
      const id = query.get('id');
      const fields = query.get('select').split(',').sort().join(',');
      const offset = Number(query.get('offset') || 0);
      let rows = reconnecting ? remote : initial;
      if (query.get('is_active') === 'eq.true') rows = rows.filter((row) => row.is_active);
      if (fields === 'id') return route.fulfill({ json: [{ id: unchanged.id }] });
      if (fields === 'barcode,id,updated_at') {
        expect(query.get('order')).toBe('id.desc');
        cursors.push(id);
        expect((req.headers().prefer || '').includes('count=exact')).toBe(!id);
        if (id?.startsWith('lt.')) rows = rows.filter((row) => row.id < Number(id.slice(3)));
        // Supabase puede devolver menos filas que el límite pedido.
        const index = [...rows].sort((a, b) => b.id - a.id).slice(0, 2)
          .map(({ id, updated_at, barcode }) => ({ id, updated_at, barcode }));
        return route.fulfill({ json: index, headers: {
          'content-range': '0-1/' + rows.length,
          'access-control-expose-headers': 'Content-Range',
        } });
      }
      if (id?.startsWith('in.(')) {
        const ids = id.slice(4, -1).split(',').map((value) => Number(value.replaceAll('"', '')));
        rows = rows.filter((row) => ids.includes(row.id));
        const firstDetailRead = details.length === 0;
        details.push(...rows.slice(offset).map((row) => row.id));
        // Supera el antiguo límite de 10 s. La copia anterior sigue disponible.
        if (firstDetailRead) await delay(11000);
        return route.fulfill({ json: rows.slice(offset) });
      }
      if (reconnecting) fullReads.push(url.search);
      return route.fulfill({ json: rows.slice(offset, offset + 2) });
    }
    const rows = endpoint === 'register_state' ? [register] : [];
    return route.fulfill({ json: (req.headers().accept || '').includes('vnd.pgrst.object') ? rows[0] || null : rows });
  });

  await page.goto(process.env.REBU_RECONNECT_URL || 'http://127.0.0.1:5174/?demo=0', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: user.name }).click();
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: /^Ingresar$/i }).click();
  await page.getByRole('button', { name: 'Punto de Venta', exact: true }).click();
  const catalog = page.locator('.pos-catalog');
  const search = catalog.getByRole('textbox', { name: 'Buscar producto en punto de venta' });
  const cart = page.locator('.pos-cart-panel');
  const offline = page.getByText('Sin conexión · acciones pendientes en esta PC', { exact: true });
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem('party_cloud_snapshot_core_v2')));
  await expect(catalog).toContainText(removed.title, { timeout: 30000 });
  const before = await snapshot();
  expect(before.inventory).toHaveLength(initial.length);
  await page.evaluate(() => {
    window.fixtureOnline = false;
    window.dispatchEvent(new Event('offline'));
  });
  await expect(offline).toBeVisible();
  reconnecting = true;
  await page.evaluate(() => {
    window.fixtureOnline = true;
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('online'));
  });
  await expect.poll(() => details.length, { timeout: 15000 }).toBeGreaterThan(0);
  await search.fill(original.barcode);
  await expect(catalog).toContainText(original.title);
  expect((await snapshot()).inventory).toEqual(before.inventory);
  await expect(offline).toBeHidden({ timeout: 30000 });
  await expect(catalog).toContainText('No se encontraron productos en el inventario');
  const after = await snapshot();
  expect(after.inventoryScope).toBe('full');
  expect(after.inventory.map(({ id }) => id).sort((a, b) => a - b)).toEqual(current.map(({ id }) => id));
  expect(after.inventory.find(({ id }) => id === edited.id)).toMatchObject(edited);

  // Emite la ráfaga del lector en un solo turno para que el retardo de Playwright
  // entre teclas no supere el umbral de 50 ms que separa dos lecturas.
  const scan = (barcode) => search.evaluate((input, code) => {
    for (const key of [...code, 'Enter']) input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  }, barcode);
  for (const item of current) {
    await search.fill(item.title);
    await expect(catalog).toContainText(item.title);
    await search.fill(item.barcode);
    await expect(catalog).toContainText(item.title);
    await search.fill('');
    await scan(item.barcode);
    const success = page.getByRole('alertdialog', { name: 'Producto Escaneado' });
    await expect(success).toContainText(item.title);
    await success.getByRole('button', { name: 'Entendido' }).click();
    await expect(cart).toContainText(item.title);
  }
  for (const item of [original, retired, removed]) {
    await search.fill(item.title);
    await expect(catalog).toContainText('No se encontraron productos en el inventario');
    await search.fill('');
    await scan(item.barcode);
    const missing = page.getByRole('dialog', { name: 'Producto No Encontrado' });
    await expect(missing).toContainText(item.barcode);
    await missing.getByRole('button', { name: 'Cerrar Ventana' }).click();
    await expect(cart).not.toContainText(item.title);
  }
  expect(cursors).toEqual([null, 'lt.31', 'lt.18']);
  expect(details.sort((a, b) => a - b)).toEqual([edited.id, recoded.id, added.id]);
  expect(fullReads).toEqual([]);
  const incidents = () => page.evaluate(() => JSON.parse(localStorage.getItem('rebu_diag_errors_v1') || '[]'));
  const success = (await incidents()).findLast((entry) => entry.scope === 'cloud:reconnected');
  expect(success.productSyncMode).toBe('incremental');
  expect(success.sourceTimings.find((item) => item.source === 'productos:cambios').elapsedMs).toBeGreaterThan(10000);

  // A single stuck table must leave the last complete catalog intact, even
  // when a new product has already arrived from another request.
  holdClients = true;
  remote.push(product(70, 'Artículo de carga parcial', '0000070'));
  await page.evaluate(() => {
    window.fixtureOnline = false;
    window.dispatchEvent(new Event('offline'));
    window.fixtureOnline = true;
    window.dispatchEvent(new Event('online'));
  });
  const timeout = async () => (await incidents()).findLast((entry) => entry.code === 'REBU_TIMEOUT');
  try {
    await expect.poll(timeout, { timeout: 42000 }).toBeTruthy();
    const failure = await timeout();
    expect(failure.timeoutMs).toBe(30000);
    expect(failure.sourceTimings.filter(({ status }) => status === 'aborted').map(({ source }) => source)).toEqual(['clientes']);
    expect(failure.sourceTimings.find(({ source }) => source === 'productos').status).toBe('ok');
    await expect(offline).toBeVisible();
    expect((await snapshot()).inventory).toEqual(after.inventory);
  } finally {
    holdClients = false;
    releaseClients();
  }
  await page.getByRole('button', { name: 'Reconectar', exact: true }).click();
  await expect(offline).toBeHidden();
  await page.getByRole('button', { name: 'Entendido', exact: true }).click();
  await search.fill('0000070');
  await expect(catalog).toContainText('Artículo de carga parcial');
  await expect(cart).toContainText(unchanged.title);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});
