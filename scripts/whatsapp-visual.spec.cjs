const { test, expect } = require('playwright/test');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');

const phone = '5491100008001';
const now = Date.parse('2031-11-14T18:00:00Z');
const messages = Array.from({ length: 25 }, (_, i) => ({
  id: i + 1, phone, direction: i % 2 ? 'outbound' : 'inbound',
  status: i % 2 ? 'delivered' : 'received',
  content: i === 24 ? 'Gracias' : 'Consulta sobre los productos del presupuesto.',
  created_at: new Date(now - (25 - i) * 60000).toISOString(),
}));
const conversation = {
  phone, contact_name: 'Patricia Fernández · Eventos del Sur', status: 'human',
  latest_message: messages.at(-1),
  budget_draft: {
    id: 1, status: 'pending_review', customer_phone: phone,
    items: Array.from({ length: 8 }, (_, i) => ({
      product_id: i + 1, title: 'Banderín feliz cumpleaños de colores pastel modelo ' + i,
      unit_price: 3200, quantity: 2,
    })),
  },
};
const responses = {
  overview: {
    mode: 'copilot', runtime: { whatsapp_connection_state: 'open' },
    actor: { id: 'caja', role: 'owner' }, conversations: [conversation],
  },
  connection: { state: 'open' },
  ['conversations/' + phone]: {
    conversation, messages,
    typingLock: { actor_id: 'otro', actor_name: 'María de los Ángeles', expires_at: '2031-11-14T18:30:00Z' },
  },
  ['conversations/' + phone + '/suggestions']: { suggestions: ['¡Gracias por tu consulta!'] },
};

// Montar la vista real sin iniciar Supabase ni conectar con el bot.
let script, css;
test.beforeAll(async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import './src/index.css';
        import Inbox from './src/views/WhatsAppInboxView';
        createRoot(document.querySelector('main')).render(
          <Inbox isActive currentUser={{ role: 'owner' }}
            members={[{ id: 1, name: 'Patricia Fernández', phone: '${phone}' }]} />
        );
      `,
    },
    plugins: [{
      name: 'sin-supabase',
      setup(builder) {
        builder.onLoad({ filter: /[\\/]supabase[\\/]client\.js$/ }, () => ({ contents: 'export const supabase = {}' }));
      },
    }],
    bundle: true, write: false, outfile: 'whatsapp.js',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  script = outputFiles.find(file => file.path.endsWith('.js')).text;
  const styles = outputFiles.find(file => file.path.endsWith('.css')).text;
  css = (await postcss([tailwind()]).process(styles, { from: 'src/index.css' })).css;
});

for (const [width, height] of [[1360, 768], [1920, 1080]]) {
  for (const theme of ['light', 'dark']) {
    test(`WhatsApp a ${width}×${height} (${theme}) con menú, presupuesto y socio`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const origin = 'http://whatsapp.invalid/';
      await page.route('**/*', route => {
        const url = route.request().url();
        if (url === origin) return route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><html lang="es" data-theme="${theme}"><meta charset="utf-8">
            <body class="app-shell" data-theme="${theme}" data-active-workspace="whatsapp">
            <main class="app-main-content" style="position:absolute;inset:calc(var(--app-topbar-height) + 32px) 0 0 var(--app-sidebar-width)"></main>`,
        });
        const api = origin + 'bot-api/api/operator/';
        if (!url.startsWith(api)) return route.abort();
        return route.fulfill({ json: responses[url.slice(api.length).split('?')[0]] || {} });
      });
      await page.goto(origin);
      await page.clock.setFixedTime(new Date(now));
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: script });

      await expect(page.locator('.wa-empty-welcome')).toContainText('Seleccioná una conversación');
      await expect(page.locator('.wa-empty-welcome')).not.toContainText('Todo está en orden');
      const tags = page.locator('.wa-tag-filter-bar');
      await expect(tags.locator('.wa-tag-pill')).toHaveCount(8);
      expect(await tags.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.locator('.wa-row').click();
      await expect(page.locator('.wa-quick-reply-list button').first()).toBeVisible();
      const stream = page.locator('.wa-stream');
      await expect.poll(() => stream.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2);
      const trigger = stream.getByRole('button', { name: 'Opciones del mensaje' }).last();
      await trigger.hover();
      await trigger.click();
      const menu = page.locator('.wa-message-menu-popover');
      await expect(menu.getByRole('menuitem')).toHaveCount(3);
      await expect(menu).toBeInViewport({ ratio: 1 });
      await expect.poll(() => menu.evaluate(el => {
        const box = el.getBoundingClientRect();
        const area = el.closest('.wa-stream').getBoundingClientRect();
        return box.top >= area.top && box.bottom <= area.bottom && box.left >= area.left && box.right <= area.right;
      })).toBe(true);
      await page.keyboard.press('End');
      await expect(menu.getByRole('menuitem').last()).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();

      const header = page.locator('.wa-chat-head');
      await header.getByRole('button', { name: 'Revisar presupuesto' }).click();
      const approve = page.getByRole('button', { name: 'Aprobar y enviar PDF' });
      await expect(approve).toBeInViewport({ ratio: 1 });
      const fields = page.locator('.wa-budget-fields');
      await expect(fields).toHaveCSS('scrollbar-width', 'thin');
      const titles = fields.locator('textarea.title');
      await expect(titles).toHaveCount(8);
      expect(await titles.evaluateAll(rows => rows.every(el =>
        el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1
      ))).toBe(true);
      await fields.evaluate(el => { el.scrollTop = el.scrollHeight; });
      await expect(approve).toBeInViewport({ ratio: 1 });
      const typing = header.locator('.typing');
      await expect(typing).toBeVisible();
      const contact = header.locator('.wa-chat-contact-trigger');
      for (const text of [contact.locator('strong'), contact.locator('small')]) {
        const a = await text.boundingBox();
        const b = await typing.boundingBox();
        expect(a.x + a.width <= b.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
      }
      const icons = header.locator('.wa-chat-head-icon-btn svg');
      await expect(icons).toHaveCount(2);
      for (const icon of await icons.all()) expect((await icon.boundingBox()).width).toBeGreaterThanOrEqual(12);

      await contact.click();
      const avatar = page.locator('.wa-contact-avatar-wrap');
      await expect(avatar).toBeVisible();
      const face = await avatar.locator('.wa-avatar').boundingBox();
      const mark = await avatar.getByRole('img', { name: 'Socio de Rebu' }).boundingBox();
      expect(mark.x).toBeLessThan(face.x + face.width);
      expect(mark.y).toBeLessThan(face.y + face.height);
    });
  }
}
