const { test, expect } = require('playwright/test');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');

test.use({ locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires', viewport: { width: 1366, height: 768 } });

let script;
let css;

test.beforeAll(async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { flushSync } from 'react-dom';
        import './src/index.css';
        import SessionsView from './src/views/SessionsView';
        import LogsView from './src/views/LogsView';
        import UserSettingsView from './src/views/UserSettingsView';
        const root = createRoot(document.querySelector('main'));
        const sessions = location.pathname === '/sessions';
        if (location.pathname === '/settings') {
          localStorage.setItem('rebu_thermal_printer_width_mm', '58');
          localStorage.setItem('rebu_metrics_view_mode_v1', 'legacy');
          const user = { name: 'Julia', role: 'seller', displayName: 'Julia B', nameColor: '#52aabb', theme: 'dark' };
          window.saved = [];
          window.render = (currentUser = user) => root.render(<UserSettingsView currentUser={currentUser}
            onSaveSettings={draft => window.saved.push(draft)} />);
          flushSync(() => window.render());
          window.firstName = document.querySelector('input[type=text]').value;
        } else {
          const details = { sessionId: 'respaldo', userName: 'Julia', ipAddress: '192.0.2.2' };
          const initialLogs = [
            { id: 1000, details, action: 'Sesion Iniciada', created_at: '2026-01-03T12:00:00Z' },
            { id: 1001, details, action: 'Sesion Cerrada', created_at: '2026-01-03T15:00:00Z' },
          ];
          window.render = () => root.render(sessions ? <SessionsView initialLogs={initialLogs} /> : <LogsView isActive />);
          window.render();
        }
      `,
    },
    bundle: true, write: false, outfile: 'logs.js', loader: { '.jpg': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{
      name: 'logs-fixture',
      setup(builder) {
        builder.onResolve({ filter: /supabase\/client$/ }, ({ path }) => ({ path, namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: `
            const sessions = location.pathname === '/sessions';
            const records = Array.from({ length: 66 }, (_, i) => ({
              id: i + 1, created_at: new Date(Date.UTC(2026, 0, 5, 14, 0, -i)).toISOString(),
              user_name: 'Julia', action: sessions ? 'Sesion Iniciada' : 'Venta Registrada',
              details: {
                id: i + 1, sessionId: 'turno-' + (i + 1), deviceName: 'Equipo ' + (i + 1),
                role: 'seller', ipAddress: '192.0.2.1', status: i === 65 ? 'Ausente' : 'Activa',
              },
            }));
            // Un evento ya visto que vuelve a aparecer al cambiar de página.
            if (sessions) records.push({ ...records[49], details: { ...records[49].details, sessionId: 'repetida' } });
            window.queries = [];
            window.searchQueries = [];
            export const supabase = {
              from() {
                return {
                  select() { return this }, order() { return this }, abortSignal() { return this },
                  in() { return this }, not() { return this },
                  async range(from, to) {
                    window.queries.push([from, to]);
                    return { data: records.slice(from, to + 1) };
                  },
                };
              },
              async rpc(name, { p_search, p_offset }) {
                window.searchQueries.push([p_search, p_offset]);
                if (p_search === 'respaldo') throw new Error('Consulta simulada sin conexión');
                return { data: records.filter(row => row.details.sessionId === p_search) };
              },
            };
          `,
        }));
      },
    }],
  });
  script = outputFiles.find(file => file.path.endsWith('.js')).text;
  const styles = outputFiles.find(file => file.path.endsWith('.css')).text;
  css = (await postcss([tailwind()]).process(styles, { from: 'src/index.css' })).css;
});

async function open(page, view) {
  await page.route('**/*', route => route.request().isNavigationRequest() ? route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="es" data-theme="light"><meta charset="utf-8">
      <body data-active-workspace="${view}"><main class="app-main-content" style="height:540px"></main>`,
  }) : route.abort());
  await page.goto('http://logs.invalid/' + view);
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });
}

const scrollToEnd = (list) => list.evaluate(el => { el.scrollTop = el.scrollHeight; });

async function readFirstPage(page, list, rows, batchSize = 15) {
  await expect(rows).toHaveCount(batchSize);
  for (let count = batchSize; count < 50; count += batchSize) {
    await scrollToEnd(list);
    await expect(rows).toHaveCount(Math.min(count + batchSize, 50));
  }
  // El registro adicional señala que existe una segunda página.
  expect(await page.evaluate(() => window.queries)).toEqual([[0, 50]]);
}

test('Logs conserva la página de 50, la selección y el acceso a las páginas siguientes', async ({ page }) => {
  await open(page, 'logs');
  const list = page.locator('.action-logs-table');
  const rows = list.locator('tbody tr');
  await readFirstPage(page, list, rows);
  await expect(page.getByText('50 registros en esta página')).toBeVisible();
  await rows.last().getByTitle('Ver detalles').click();
  await expect(rows.last()).toHaveClass(/ bg-amber-50$/);
  await page.getByRole('button', { name: 'Cerrar Detalle' }).click();
  await expect(rows).toHaveCount(50);
  await expect(rows.last()).toBeInViewport();
  await page.getByTitle('Página siguiente').click();
  await expect(page.getByText('16 registros en esta página')).toBeVisible();
  await expect(rows).toHaveCount(15);
  await expect(rows.first()).toBeInViewport();
  await scrollToEnd(list);
  await expect(rows).toHaveCount(16);
  await page.getByTitle('Página anterior').click();
  await expect(page.getByText('50 registros en esta página')).toBeVisible();
  await expect(rows).toHaveCount(15);
  expect(await page.evaluate(() => window.queries)).toEqual([[0, 50], [50, 100]]);
});

test('Sesiones agrega la página siguiente al agotar la anterior y filtra los 66 registros', async ({ page }) => {
  await open(page, 'sessions');
  const list = page.locator('.sessions-view');
  const rows = list.locator('.divide-y > .grid');
  await readFirstPage(page, list, rows, 10);
  await expect(rows.last()).toContainText('turno-50');
  await scrollToEnd(list);
  await expect(rows).toHaveCount(60);
  await expect(rows.nth(49)).toBeInViewport();
  await page.evaluate(() => window.render());
  await expect(rows.nth(49)).toBeInViewport();
  await expect(rows).toHaveCount(60);
  await scrollToEnd(list);
  await expect(rows).toHaveCount(66);
  await expect(rows.last()).toContainText('turno-66');
  await list.getByRole('combobox').selectOption('Ausente');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('turno-66');
  await list.getByRole('combobox').selectOption('Todos');
  await expect(rows).toHaveCount(10);
  await expect(rows.first()).toContainText('turno-1');
  await expect(rows.first()).toBeInViewport();
  await list.getByPlaceholder('Buscar usuario, equipo, IP o ID...').fill('turno-62');
  await page.waitForFunction(() => window.searchQueries.some(([, offset]) => offset === 0));
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('turno-62');
  expect(await page.evaluate(() => window.searchQueries)).toEqual([['turno-62', 0]]);
  expect(await page.evaluate(() => window.queries)).toEqual([[0, 50], [50, 100]]);
  await list.getByPlaceholder('Buscar usuario, equipo, IP o ID...').fill('respaldo');
  await page.waitForFunction(() => window.searchQueries.some(([term]) => term === 'respaldo'));
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('respaldo');
  await expect(rows.first()).toContainText('Cerrada');
  await list.getByPlaceholder('Buscar usuario, equipo, IP o ID...').clear();
  await expect(rows).toHaveCount(10);
  await expect(rows.first()).toContainText('turno-1');
  expect(await page.evaluate(() => window.queries)).toEqual([[0, 50], [50, 100]]);
});

test('Ajustes muestra las preferencias desde la primera vista y restablece el formulario al cambiar de usuario', async ({ page }) => {
  await open(page, 'settings');
  expect(await page.evaluate(() => window.firstName)).toBe('Julia B');
  const name = page.getByRole('textbox', { name: 'Nombre', exact: true });
  await expect(name).toHaveValue('Julia B');
  await expect(page.getByRole('spinbutton')).toHaveValue('58');
  await name.fill('Julia C');
  await page.evaluate(() => window.render());
  await expect(name).toHaveValue('Julia C');
  await page.getByRole('button', { name: '100mm', exact: true }).click();
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  expect(await page.evaluate(() => window.saved)).toEqual([{
    name: 'Julia C', displayName: 'Julia C', avatar: 'JC', theme: 'dark', password: '',
    nameColor: '#52aabb', metricsViewMode: 'legacy',
  }]);
  await page.getByPlaceholder('Dejar vacía para mantener').fill('ejemplo-local');
  await page.evaluate(() => window.render({ name: 'Ana', role: 'seller', metricsViewMode: 'modern' }));
  await expect(name).toHaveValue('Ana');
  await expect(page.getByRole('spinbutton')).toHaveValue('100');
  await expect(page.getByPlaceholder('Dejar vacía para mantener')).toHaveValue('');
  await expect(page.getByRole('button', { name: /Nueva/ })).toHaveClass(/bg-fuchsia-50/);
});
