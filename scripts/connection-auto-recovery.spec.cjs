const { test, expect } = require('playwright/test');

test('una falla REST transitoria se recupera sola con internet y Realtime sanos', async ({ page }) => {
  test.setTimeout(90000);
  const userId = '00000000-0000-4000-8000-000000000123';
  const authId = '00000000-0000-4000-8000-000000000456';
  const password = 'auto-recovery-fixture';
  const now = new Date().toISOString();
  const user = { id: userId, name: 'Usuario recuperación', displayName: 'Usuario recuperación', role: 'owner', isActive: true, authUserId: authId, authEmail: 'recovery@example.invalid' };
  const cloudUser = { ...user, display_name: user.name, is_active: true, auth_user_id: authId, auth_email: user.authEmail };
  const register = { id: 1, is_open: true, opening_balance: 0, closing_time: '23:59' };
  const local = {
    rebu_local_demo_mode: 'false',
    party_shared_users_snapshot_v1: { savedAt: now, authMode: 'supabase', scope: 'active', users: [user] },
    party_cloud_snapshot_core_v2: { savedAt: now, inventoryScope: 'full', inventory: [], categories: [], rewards: [], members: [], offers: [], registerState: register },
    party_cloud_snapshot_transactions_v1: { savedAt: now, transactionsScope: 'full', transactions: [] },
    party_cloud_snapshot_dashboard_v2: { savedAt: now, dashboardScope: 'full', dailyLogs: [], expenses: [], pastClosures: [] },
    party_pos_snapshot_v1: { savedAt: now, activePosCartId: 'retained-cart', posCarts: [{
      id: 'retained-cart', cart: [{ id: 'custom_retained', title: 'Pedido conservado', quantity: 1, price: 3500, product_type: 'quantity', isCustom: true }],
      selectedClient: { id: 'guest', name: 'Consumidor final' }, checkoutDraft: {
        hasPosBag: true, isSplitPaymentMode: true, activeSplitLineIndex: 1,
        paymentLines: [{ id: 'split_primary', method: 'Efectivo', amount: 1000, installments: 1, cashReceived: '' }, { id: 'split_secondary', method: 'MercadoPago', amount: 2550, installments: 1, cashReceived: '' }],
      },
    }] },
  };
  await page.addInitScript((values) => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    window.__recoveryEvents = { online: 0, visibility: 0 };
    window.addEventListener('online', () => { window.__recoveryEvents.online++; });
    document.addEventListener('visibilitychange', () => { window.__recoveryEvents.visibility++; });
  }, local);

  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: authId, aud: 'authenticated', role: 'authenticated', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 })}.fixture`;
  let signIns = 0;
  let channelJoins = 0;
  let heartbeatReplies = 0;
  let failClients = false;
  let failedClientReads = 0;
  let recoveredClientReads = 0;
  const businessWrites = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  // Keep the application channel and its heartbeats healthy throughout the REST
  // outage, so recovery cannot be attributed to a socket reconnection event.
  await page.routeWebSocket('**/*', (socket) => {
    if (['localhost', '127.0.0.1'].includes(new URL(socket.url()).hostname)) {
      socket.connectToServer();
      return;
    }
    socket.onMessage((raw) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(String(raw));
      if (event === 'phx_join') {
        channelJoins++;
        const filters = payload.config?.postgres_changes || [];
        socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', {
          status: 'ok', response: { postgres_changes: filters.map((filter, index) => ({ ...filter, id: index + 1 })) },
        }]));
      } else if (event === 'heartbeat' || event === 'phx_leave') {
        if (event === 'heartbeat') heartbeatReplies++;
        socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} }]));
      }
    });
  });
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (['localhost', '127.0.0.1'].includes(url.hostname)) return route.continue();
    if (url.pathname === '/auth/v1/token') {
      expect(req.postDataJSON().password).toBe(password);
      signIns++;
      return route.fulfill({ json: { access_token: token, refresh_token: 'fixture-refresh', token_type: 'bearer', expires_in: 3600, user: { id: authId, aud: 'authenticated', role: 'authenticated', email: user.authEmail, app_metadata: { provider: 'email' }, user_metadata: {} } } });
    }
    if (!url.pathname.includes('/rest/v1/')) return route.abort();
    const endpoint = url.pathname.split('/').pop();
    if (endpoint.startsWith('verify_app_user_login')) return route.fulfill({ json: req.postDataJSON().p_password === password ? [cloudUser] : [] });
    if (endpoint === 'activate_app_user_permissions_after_login') return route.fulfill({ json: null });
    if (/app_users/.test(endpoint)) return route.fulfill({ json: [cloudUser] });
    if (req.headers().authorization !== `Bearer ${token}`) return route.fulfill({ status: 401, json: { code: '42501', message: `permission denied for table ${endpoint}` } });
    if (endpoint === 'clients') {
      if (failClients) {
        failedClientReads++;
        return route.fulfill({ status: 503, json: { message: 'Service temporarily unavailable' } });
      }
      if (failedClientReads) recoveredClientReads++;
    }
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method()) && !['logs'].includes(endpoint)) businessWrites.push(`${req.method()} ${endpoint}`);
    const rows = endpoint === 'register_state' ? [register] : [];
    return route.fulfill({ json: (req.headers().accept || '').includes('vnd.pgrst.object') ? rows[0] || null : rows });
  });

  await page.goto(process.env.REBU_RECONNECT_URL || 'http://127.0.0.1:5174/?demo=0', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: user.name, exact: false }).click();
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: /^Ingresar$/i }).click();
  await expect(page.locator('.pos-cart-panel')).toContainText('Pedido conservado', { timeout: 30000 });
  const offlineBanner = page.getByText('Sin conexión · acciones pendientes en esta PC', { exact: true });
  await expect(offlineBanner).toBeHidden();
  await expect.poll(() => channelJoins).toBeGreaterThan(0);
  await expect.poll(() => heartbeatReplies, { timeout: 35000 }).toBeGreaterThan(0);
  const eventBaseline = await page.evaluate(() => ({ ...window.__recoveryEvents }));
  const joinBaseline = channelJoins;

  failClients = true;
  await page.getByRole('button', { name: /Cargar todo de nuevo/i }).click();
  await expect(offlineBanner).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('alertdialog', { name: 'No se pudo recargar la base' })).toBeVisible();
  await page.getByRole('button', { name: 'Entendido', exact: true }).click();
  expect(failedClientReads).toBeGreaterThan(0);

  // Restore only the endpoint. Never click Reconectar or dispatch a network,
  // visibility, or channel recovery event to wake the application.
  failClients = false;
  await expect(offlineBanner).toBeHidden({ timeout: 60000 });
  expect(recoveredClientReads).toBeGreaterThan(0);
  await expect(page.locator('.pos-cart-panel')).toContainText('Pedido conservado');
  await expect(page.getByRole('checkbox', { name: /Lleva bolsita/i })).toHaveAttribute('aria-checked', 'true');
  const values = await page.locator('.pos-cart-checkout input[type="number"]').evaluateAll((inputs) => inputs.map((input) => input.value));
  expect(values).toEqual(['1000', '2550']);
  expect(signIns).toBe(1);
  expect(channelJoins).toBe(joinBaseline);
  expect(await page.evaluate(() => window.__recoveryEvents)).toEqual(eventBaseline);
  expect(businessWrites).toEqual([]);
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('alertdialog')).toBeHidden();
  expect(errors).toEqual([]);
});
