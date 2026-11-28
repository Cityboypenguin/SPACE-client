import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('期限切れURLで停止後、再試行でURLを再取得し直前の位置から再生する', async ({ page }, testInfo) => {
  test.setTimeout(45000);
  const browserErrors: string[] = [];
  page.on('pageerror', error => browserErrors.push(error.message));
  const bytes = readFileSync(new URL('../fixtures/video/too_long_61s.mp4', import.meta.url));
  let issued = 0;
  let expiresAt = 0;
  let denied = 0;
  let releaseExpiredRequest!: () => void;
  const resumed = new Promise<void>(resolve => { releaseExpiredRequest = resolve; });
  const requests: { token: string | null; range: string | undefined; status: number }[] = [];

  await page.route('**/query', async route => {
    const { query, variables } = route.request().postDataJSON();
    expect(query).toContain('RequestVideoPlayback');
    expect(variables.videoID).toBe('expiry-test');
    issued++;
    expiresAt = Date.now() + 3000;
    await route.fulfill({ json: { data: { requestVideoPlayback: {
      url: `${new URL(page.url()).origin}/expiry-video.mp4?token=${issued}`,
      expiresAt: new Date(expiresAt).toISOString(),
    } } } });
  });
  await page.route('**/expiry-video.mp4?*', async route => {
    const token = new URL(route.request().url()).searchParams.get('token');
    const range = route.request().headers().range;
    const start = Number(range?.match(/bytes=(\d+)-/)?.[1] ?? 0);
    // 初回は一部だけ配信し、先読みで動画全体がキャッシュされるのを防ぐ。
    // 次のRange要求は一時停止→期限切れ→再開まで保留して403を返す。
    // このfixtureはメタデータが末尾にあるので、その取得だけは先に通す。
    if (token === '1' && start > 0 && start < bytes.length - 32768) await resumed;
    if (token === '1' && Date.now() >= expiresAt) {
      denied++;
      requests.push({ token, range, status: 403 });
      await route.fulfill({ status: 403, body: 'Playback URL expired' });
      return;
    }
    const end = token === '1' ? Math.min(start + 32767, bytes.length - 1) : bytes.length - 1;
    requests.push({ token, range, status: 206 });
    await route.fulfill({ status: 206, headers: {
      'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
      'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
    }, body: bytes.subarray(start, end + 1) });
  });

  await page.addInitScript(() => localStorage.setItem('space_token', 'video-expiry-test'));
  await page.goto('/e2e/fixtures/video-playback-harness.html');
  await page.getByRole('button', { name: '動画を再生', exact: true }).click();
  const video = page.locator('video');
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(1);
  const pausedAt = await video.evaluate((el: HTMLVideoElement) => { el.pause(); return el.currentTime; });
  expect(issued).toBe(1);
  await expect.poll(() => Date.now(), { timeout: 6000 }).toBeGreaterThan(expiresAt);
  expect(await video.evaluate((el: HTMLVideoElement) => el.paused)).toBe(true);
  expect(await video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBe(pausedAt);
  await video.evaluate((el: HTMLVideoElement) => { void el.play().catch(() => {}); });
  releaseExpiredRequest();
  const retry = page.getByRole('button', { name: '動画をもう一度読み込む', exact: true });
  await expect(retry).toBeVisible({ timeout: 15000 });
  expect(denied).toBeGreaterThan(0);
  expect(issued).toBe(1);
  await retry.click();
  await expect(video).toHaveAttribute('src', /token=2$/);
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThanOrEqual(pausedAt);
  const restoredAt = await video.evaluate((el: HTMLVideoElement) => el.currentTime);
  expect(Math.abs(restoredAt - pausedAt)).toBeLessThan(1);
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(restoredAt + 0.3);
  expect(issued).toBe(2);
  expect(browserErrors).toEqual([]);
  console.log(JSON.stringify({ pausedAt, restoredAt, differenceSeconds: restoredAt - pausedAt, issued, denied }));
  await testInfo.attach('playback-expiry-result', { contentType: 'application/json', body: JSON.stringify({
    ttlMs: 3000, pausedAt, restoredAt, differenceSeconds: restoredAt - pausedAt, issued, denied, requests,
  }, null, 2) });
});
