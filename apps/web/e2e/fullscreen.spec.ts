import { devices, expect, test, type Page } from '@playwright/test';

const isFull = (p: Page) => p.evaluate(() => document.fullscreenElement === document.documentElement);
const canvasFits = (p: Page) =>
  p.getByTestId('game-canvas').evaluate((c: HTMLCanvasElement) => {
    const near = Math.abs(c.width / c.height - innerWidth / innerHeight) < 0.02;
    return near && c.clientWidth === innerWidth && c.clientHeight === innerHeight;
  });

/** Records what the page asks the browser for, in order. */
async function record(p: Page) {
  await p.addInitScript(() => {
    const log: unknown[] = ((window as unknown as { __log: unknown[] }).__log = []);
    const real = Element.prototype.requestFullscreen;
    Element.prototype.requestFullscreen = function (o) {
      log.push(['fullscreen', this.tagName, o?.navigationUI]);
      return real.call(this, o);
    };
    const get = window.fetch;
    window.fetch = (...a) => (a[1]?.method === 'POST' && log.push(['post']), get(...a));
    (ScreenOrientation.prototype as unknown as { lock: (o: string) => Promise<void> }).lock = (o) => (log.push(['lock', o]), Promise.reject(new Error('refused')));
  });
}
const log = (p: Page) => p.evaluate(() => (window as unknown as { __log: unknown[] }).__log);

test('drive: tap → fullscreen → exit → return → rotate, with the canvas always filling the screen', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await record(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Central' }).tap();
  await expect(page).toHaveURL(/test-drive\?place=central/);
  await expect.poll(() => isFull(page)).toBe(true);
  // A refused landscape lock must not stop the game.
  expect(await log(page)).toEqual([['fullscreen', 'HTML', 'hide'], ['lock', 'landscape']]);
  await page.locator('.rh-loading.done').waitFor({ timeout: 120_000 });
  const button = page.getByTestId('btn-fullscreen');
  await expect(button).toHaveAttribute('data-active', 'true');

  // Accidental exit: prompt, and the clock keeps running.
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.getByTestId('fullscreen-prompt')).toBeVisible();
  await expect(button).toHaveAttribute('data-active', 'false');
  const time = () => page.locator('.rh-time').innerText();
  const t = await time();
  await expect.poll(time).not.toBe(t);
  await page.getByText('Tap to return to full screen').tap();
  await expect.poll(() => isFull(page)).toBe(true);
  await expect(page.getByTestId('fullscreen-prompt')).toHaveCount(0);

  // Leaving with the button is a choice: no prompt.
  await button.tap();
  await expect.poll(() => isFull(page)).toBe(false);
  await expect(button).toHaveAttribute('data-active', 'false');
  await expect(page.getByTestId('fullscreen-prompt')).toHaveCount(0);

  for (const size of [{ width: 844, height: 390 }, { width: 360, height: 740 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size);
    await expect.poll(() => canvasFits(page), { timeout: 15_000 }).toBe(true);
    const b = (await button.boundingBox())!;
    const clock = (await page.locator('.rh-clock').boundingBox())!;
    expect(clock.x + clock.width).toBeLessThan((await page.locator('.rh-tools').boundingBox())!.x);
    for (const id of ['btn-throttle', 'btn-brake', 'steering-wheel']) {
      const c = (await page.getByTestId(id).boundingBox())!;
      expect(b.y + b.height, id).toBeLessThan(c.y);
    }
  }
  // The page is locked only while driving.
  const locked = () => page.evaluate(() => getComputedStyle(document.body).overflowY);
  expect(await locked()).toBe('hidden');
  await page.goBack();
  await expect(page.getByTestId('submit')).toBeVisible();
  expect(await locked()).not.toBe('hidden');
  expect(errors).toEqual([]);
});

test('join: fullscreen is requested before the network call, and a failed join goes back to the normal page', async ({ page }) => {
  await record(page);
  await page.route('**/api/squads', (r) => r.fulfill({ status: 500, json: { error: 'X', message: 'Nope' } }));
  await page.goto('/');
  await page.getByTestId('display-name').fill('Asha');
  await page.getByTestId('squad-name').fill('Rookies');
  await page.getByTestId('submit').tap();
  await expect(page.getByRole('alert')).toBeVisible();
  const calls = (await log(page)) as string[][];
  expect(calls[0]).toEqual(['fullscreen', 'HTML', 'hide']);
  expect(calls.findIndex((c) => c[0] === 'post')).toBeGreaterThan(0);
  await expect.poll(() => isFull(page)).toBe(false);
});

test('iPhone without fullscreen: no button, a tip that stays dismissed, and the game still starts', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ userAgent: devices['iPhone 14'].userAgent, viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    delete (Element.prototype as Partial<Element>).requestFullscreen;
    delete (Element.prototype as unknown as { webkitRequestFullscreen?: unknown }).webkitRequestFullscreen;
  });
  await page.goto('/');
  await expect(page.getByTestId('iphone-tip')).toContainText('Add to Home Screen');
  await page.getByRole('link', { name: 'OMR' }).tap();
  await expect(page.getByTestId('game-canvas')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('btn-fullscreen')).toHaveCount(0);
  await page.getByTestId('iphone-tip').getByRole('button', { name: 'Dismiss' }).tap();
  await expect(page.getByTestId('iphone-tip')).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByTestId('submit')).toBeVisible();
  await expect(page.getByTestId('iphone-tip')).toHaveCount(0);
  await ctx.close();
});

test('manifest and icons are served and valid; the host page stays a normal page', async ({ page, request }) => {
  const m = await (await request.get('/manifest.webmanifest')).json();
  expect(m).toMatchObject({ display: 'fullscreen', orientation: 'landscape' });
  for (const i of m.icons) {
    const png = await (await request.get(i.src)).body();
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(i.sizes);
  }
  await page.goto('/host');
  await expect(page.getByTestId('host-key')).toBeVisible();
  await expect(page.getByTestId('btn-fullscreen')).toHaveCount(0);
  await expect(page.locator('html.game-screen')).toHaveCount(0);
});
