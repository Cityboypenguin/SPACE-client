import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  USER_TOKEN_KEY,
  USER_REFRESH_TOKEN_KEY,
  USER_ID_KEY,
  ADMIN_TOKEN_KEY,
  ADMIN_REFRESH_TOKEN_KEY,
} from '../../src/lib/authStorage';
import { loginUserViaApi, loginAdminViaApi } from '../support/api';
import { dismissTermsConsentModalIfPresent } from '../support/terms';
import { env } from '../support/env';

// 動画を投稿する人への注意書きと、管理画面からの緊急停止を、実際のブラウザーで確かめる。
// compress.spec.ts と違い、サーバー（docker compose）と e2e/.env.test.local のアカウントが要る。
//
//   set -a; source e2e/.env.test.local; set +a
//   docker compose up -d   # クライアントの開発サーバー（アップロードもここを経由する）
//   npx playwright test --project=video notice-and-suspend

const fixture = resolve(dirname(fileURLToPath(import.meta.url)), '../fixtures/video/small_360p.mp4');
const NOTICE = '投稿した動画は、見た人が保存・録画して学外に持ち出せてしまう可能性があります。';

test.skip(!process.env.E2E_USER_EMAIL || !process.env.E2E_ADMIN_EMAIL, 'サーバーとテスト用アカウントが要る');
test.describe.configure({ mode: 'serial', timeout: 180_000 });

const loginUser = async (page: Page, request: APIRequestContext) => {
  const { token, refreshToken, user } = await loginUserViaApi(request, env.baseURL, env.user.email, env.user.password);
  await page.goto('/login');
  await page.evaluate(([tk, rk, ik, t, r, id]) => {
    localStorage.setItem(tk, t);
    localStorage.setItem(rk, r);
    localStorage.setItem(ik, id);
    localStorage.setItem(`weeklyNoticeHiddenAt:${id}`, String(Date.now()));
  }, [USER_TOKEN_KEY, USER_REFRESH_TOKEN_KEY, USER_ID_KEY, token, refreshToken, user.ID]);
};

const loginAdmin = async (page: Page, request: APIRequestContext) => {
  const { token, refreshToken } = await loginAdminViaApi(request, env.baseURL, env.admin.email, env.admin.password);
  await page.goto('/admin/login');
  await page.evaluate(([tk, rk, t, r]) => {
    localStorage.setItem(tk, t);
    localStorage.setItem(rk, r);
  }, [ADMIN_TOKEN_KEY, ADMIN_REFRESH_TOKEN_KEY, token, refreshToken]);
  return token;
};

// 停止の状態を API で直接戻す（途中で失敗しても止まったままにしない）。
const setSuspended = async (request: APIRequestContext, adminToken: string, suspended: boolean) => {
  await request.post(new URL('/query', env.baseURL).toString(), {
    headers: { Authorization: `Bearer ${adminToken}` },
    data: { query: 'mutation($s:Boolean!){adminSetVideoSuspended(suspended:$s){suspended}}', variables: { s: suspended } },
  });
};

// 投稿画面で動画を選び、圧縮が終わるまで待つ。
const selectVideo = async (page: Page, text: string) => {
  await page.goto('/');
  await dismissTermsConsentModalIfPresent(page);
  const composer = page.locator('textarea').first();
  await composer.fill(text);
  await page.locator('input[type="file"]').first().setInputFiles(fixture);
};

test('注意書きは確認・圧縮中から投稿を押すまで出ていて、投稿を押せば投稿される', async ({ page, request }) => {
  await loginUser(page, request);
  await selectVideo(page, `注意書きの確認 ${Date.now()}`);

  // 確認・圧縮の途中で注意書きが出る。
  await expect(page.getByText(NOTICE)).toBeVisible({ timeout: 30_000 });

  // 圧縮が終わっても注意書きは残り、追加の操作なしで「投稿する」を押せる。
  await expect(page.getByRole('button', { name: '動画を外す' })).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText(NOTICE)).toBeVisible();
  await expect(page.getByRole('button', { name: '投稿する' }).first()).toBeEnabled();

  // 投稿でき、動画つきの投稿が一覧に出る。
  await page.getByRole('button', { name: '投稿する' }).first().click();
  await expect(page.getByRole('button', { name: '動画を外す' })).toBeHidden({ timeout: 60_000 });
  await expect(page.locator('video').first()).toBeVisible({ timeout: 30_000 });
});

test('管理画面から止めると投稿できず、再開すると戻る', async ({ page, request, browser }) => {
  const adminPage = await browser.newPage();
  const adminToken = await loginAdmin(adminPage, request);
  try {
    // 管理画面で止める（確認のダイアログを経る）。
    await adminPage.goto('/admin/videos');
    await adminPage.getByRole('button', { name: '動画の投稿と再生を止める' }).click();
    await adminPage.getByRole('button', { name: '止める', exact: true }).click();
    await expect(adminPage.getByText('現在、動画の投稿と再生を止めています。')).toBeVisible();

    // 利用者が動画を投稿しようとすると、停止中であることが出る。
    await loginUser(page, request);
    await selectVideo(page, `停止中の投稿 ${Date.now()}`);
    const remove = page.getByRole('button', { name: '動画を外す' });
    await expect(remove).toBeVisible({ timeout: 120_000 });
    await page.getByRole('button', { name: '投稿する' }).first().click();
    await expect(page.getByText('動画の投稿と再生は現在停止しています').first()).toBeVisible({ timeout: 30_000 });

    // 管理画面で再開する。
    await adminPage.getByRole('button', { name: '再開する' }).click();
    await adminPage.getByRole('button', { name: '再開する' }).last().click();
    await expect(adminPage.getByText('動画の投稿と再生を再開しました。')).toBeVisible();

    // 同じ画面のまま、もう一度投稿すると通る。
    await page.getByRole('button', { name: '投稿する' }).first().click();
    await expect(remove).toBeHidden({ timeout: 60_000 });
  } finally {
    await setSuspended(request, adminToken, false);
    await adminPage.close();
  }
});
