const { test, expect } = require('playwright/test');

const demo = new URL('http://127.0.0.1:5174/?demo=1');
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function openStudio(page) {
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== demo.origin || url.pathname.startsWith('/functions/')) return route.abort();
    if (/^\/(bot-api|api\/operator)\//.test(url.pathname)) return route.fulfill({ json: {} });
    return route.continue();
  });
  await page.goto(demo.href, { waitUntil: 'domcontentloaded' });
  const logo = page.getByRole('button', { name: 'Logo de Rebu' });
  for (let i = 0; i < 3; i += 1) await logo.click();
  await page.locator('input[type="password"]').fill('1234');
  await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
  await expect(page.getByText('Modo demo local', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Estudio de imágenes IA', exact: true }).click();
  const studio = page.locator('.ai-studio-view');
  await expect(studio).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  return studio;
}

async function expectControlsToFit(studio) {
  const starters = studio.locator('.ai-studio-starters');
  await expect(starters.getByRole('button')).toHaveCount(3);
  await expect(starters).toBeInViewport({ ratio: 1 });
  await expect(studio.locator('.ai-studio-run')).toBeInViewport({ ratio: 1 });
  const clipped = await studio.locator('.ai-studio-run, .ai-studio-starters, .ai-studio-starters button')
    .evaluateAll((elements) => elements
      .filter((element) => element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1)
      .map((element) => element.innerText));
  expect(clipped).toEqual([]);
}

for (const [width, height] of [[1360, 768], [1920, 1080]]) {
  test(`Estudio IA a ${width}×${height} mantiene las acciones visibles y avisa al superar el límite`, async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width, height });
    const studio = await openStudio(page);
    await expectControlsToFit(studio);

    const prompt = studio.locator('textarea');
    const alert = studio.getByRole('alert');
    await prompt.fill('A');
    await studio.locator('.ai-studio-run').click();
    await expect(alert).toContainText('3 caracteres');
    await expect(prompt).toBeFocused();
    await prompt.fill('ABC');
    await expect(alert).toHaveCount(0);
    for (const suggestion of await studio.locator('.ai-studio-starters button').all()) {
      await suggestion.click();
      await expect(prompt).toHaveValue(await suggestion.getAttribute('title'));
    }
    await prompt.fill('Foto '.repeat(400));
    await expect(studio.getByText(/^2000\s*\/\s*2000$/)).toBeVisible();

    await studio.getByRole('button', { name: 'Editar', exact: true }).click();
    await expectControlsToFit(studio);
    await studio.locator('.ai-studio-run').click();
    await expect(alert).toContainText('Agregá al menos una imagen');
    const files = Array.from({ length: 5 }, (_, i) => ({
      name: `foto-${i + 1}.png`, mimeType: 'image/png', buffer: pixel,
    }));
    await studio.locator('input[type="file"]').setInputFiles(files);
    const photos = studio.locator('.ai-studio-reference img');
    await expect(photos).toHaveCount(4);
    expect(await photos.evaluateAll((images) => images.map((img) => img.alt))).toEqual(files.slice(0, 4).map((file) => file.name));
    await expect(studio.getByText(/^4\s*\/\s*4$/)).toBeVisible();
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(alert).toContainText('4 de 5 archivos');
    await expectControlsToFit(studio);
    await studio.getByRole('button', { name: 'Quitar foto-2.png', exact: true }).click();
    await expect(alert).toHaveCount(0);
    await expect(photos).toHaveCount(3);
    await expect(studio.getByRole('button', { name: 'Sumar', exact: true })).toBeVisible();
  });
}
