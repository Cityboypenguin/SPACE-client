import { test, expect } from '@playwright/test';

test('投稿管理で動画を確認し、投稿と返信を残して動画だけを外せる', async ({ page }) => {
  const now = '2026-11-29T00:00:00Z';
  const video = (ID: string) => ({
    ID, status: 'AVAILABLE', thumbnailUrl: null, durationMs: 1000,
    width: 640, height: 360, sizeBytes: 1000, hasAudio: false,
    expiresAt: '2027-01-28T00:00:00Z', retentionDays: 60,
  });
  const post = (ID: string) => ({
    ID, content: `本文 ${ID}`, createdAt: now, updatedAt: now, deletedAt: null,
    user: { ID: 'u1', name: '投稿者', accountID: 'author', avatarUrl: null },
    media: [], video: video(`video-${ID}`), replyCount: 0, favoriteCount: 0, isFavoritedByMe: false,
  });
  const root = post('root');
  const reply = post('reply');
  let fail = true;
  let removals = 0;
  let details = 0;
  const removed = new Set<string>();
  await page.addInitScript(() => localStorage.setItem('space_admin_token', 'post-video-test'));
  await page.route('**/query', async route => {
    const { query, variables } = route.request().postDataJSON();
    let data = {};
    if (query.includes('GetAdminPosts(')) data = { adminListPosts: { total: 1, items: [root] } };
    if (query.includes('GetPostByIDIncludeDeleted(')) {
      details++;
      const withStatus = (p: typeof root) => ({ ...p, video: { ...p.video, status: removed.has(p.video.ID) ? 'REMOVED' : 'AVAILABLE' } });
      data = { getPostByIDIncludeDeleted: variables.id === 'root'
        ? { ...withStatus(root), rootPost: null, replies: [withStatus(reply)] }
        : { ...withStatus(reply), rootPost: withStatus(root), replies: [] } };
    }
    if (query.includes('AdminRequestVideoPlayback(')) {
      expect(route.request().headers().authorization).toBe('Bearer post-video-test');
      expect(variables.videoID).toBe('video-root');
      data = { requestVideoPlayback: { url: `${new URL(page.url()).origin}/test-video.mp4`, expiresAt: now } };
    }
    if (query.includes('AdminRemoveVideo(')) {
      expect(route.request().headers().authorization).toBe('Bearer post-video-test');
      expect(variables.videoID).toBe('video-reply');
      removals++;
      if (fail) {
        await route.fulfill({ json: { errors: [{ message: '削除失敗' }] } });
        return;
      }
      removed.add(variables.videoID);
      data = { adminRemoveVideo: true };
    }
    if (query.includes('AdminDeletePost(')) throw new Error('投稿全体を削除してはいけません');
    if (query.includes('SearchInquiries')) data = { searchInquiries: { items: [], total: 0 } };
    if (query.includes('SearchReports')) data = { searchReports: { items: [], total: 0 } };
    await route.fulfill({ json: { data } });
  });
  await page.route('**/test-video.mp4', route => route.fulfill({ status: 200, contentType: 'video/mp4', body: '' }));
  await page.goto('/admin/posts');
  await expect(page.getByText('添付動画 1件')).toBeVisible();
  await expect(page.getByRole('button', { name: '動画を再生', exact: true })).toHaveCount(2);
  await page.getByRole('button', { name: '動画を再生', exact: true }).first().click();
  await expect(page.locator('video')).toHaveAttribute('src', /test-video\.mp4$/);

  const removeReply = page.getByRole('button', { name: '動画を外す', exact: true }).last();
  const detailCount = details;
  await removeReply.click();
  await page.getByRole('button', { name: 'やめる', exact: true }).click();
  expect(removals).toBe(0);
  await removeReply.click();
  await page.getByRole('button', { name: '外す', exact: true }).click();
  await expect(page.getByText('動画を外せませんでした。', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(removeReply).toBeVisible();
  fail = false;
  await removeReply.click();
  await page.getByRole('button', { name: '外す', exact: true }).click();
  await expect(page.getByRole('button', { name: '動画を外す', exact: true })).toHaveCount(1);
  await expect(page.getByText('外された動画です（管理者のみ再生できます）')).toBeVisible();
  await expect(page.getByText('本文 reply', { exact: true })).toBeVisible();
  expect(removals).toBe(2);
  expect(details).toBe(detailCount); // 動画の操作では返信のクリック処理を発火しない。

  await page.getByText('本文 reply', { exact: true }).click();
  await expect(page.getByText('親投稿 (返信元)', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '動画を外す', exact: true })).toHaveCount(1);
  await expect(page.getByText('外された動画です（管理者のみ再生できます）')).toBeVisible();
});
