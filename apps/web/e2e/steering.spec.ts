import { test, expect } from '@playwright/test';

test('landmark drive has two-thumb steering, braking and a remembered button layout', async ({ page }) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 844, height: 390 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/test-drive?place=central&q=low');
  await page.locator('.rh-loading.done').waitFor({ timeout: 120000 });
  const wheel = page.getByTestId('steering-wheel'),
    gas = page.getByTestId('btn-throttle'),
    brake = page.getByTestId('btn-brake');
  const centre = async (el: typeof gas, id: number) => {
    const b = (await el.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, id };
  };
  const w = await centre(wheel, 1),
    g = await centre(gas, 2),
    pedal = await centre(brake, 2);
  const dev = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchEnd' | 'touchMove', ...touchPoints: (typeof w)[]) =>
    dev.send('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', w, g);
  await touch('touchMove', { ...w, x: w.x + 18 }, g);
  await expect.poll(() => wheel.getAttribute('aria-valuenow')).not.toEqual('0');
  const speed = async () => Number(await page.getByTestId('hud-speed').getAttribute('data-speed'));
  await expect.poll(speed, { timeout: 15000 }).toBeGreaterThan(3);
  await touch('touchEnd');
  await expect(wheel).toHaveAttribute('aria-valuenow', '0');
  await touch('touchStart', pedal);
  await expect.poll(speed, { timeout: 12000 }).toBeLessThan(2);
  await touch('touchEnd');
  await page.getByTestId('mode-Buttons').tap();
  await expect(page.getByTestId('btn-left')).toBeVisible();
  await page.setViewportSize({ width: 360, height: 780 });
  const r = (await page.getByTestId('btn-right').boundingBox())!,
    l = (await brake.boundingBox())!;
  expect(r.x + r.width).toBeLessThan(l.x);
  await page.reload();
  await expect(page.getByTestId('btn-right')).toBeVisible({ timeout: 35000 });
  await page.getByTestId('mode-Wheel').tap();
  await expect(wheel).toBeVisible();
  expect(errors).toEqual([]);
});
