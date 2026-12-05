import { useState } from 'react';
import { VideoPlayer } from '../../../../components/molecules/VideoPlayer';
import { requestDoc } from '../../../../lib/graphql';
import { graphql } from '../../../../generated';
import { ADMIN_TOKEN_KEY } from '../../api/auth';
import { removeVideo, restoreVideo } from '../../api/videos';
import { AppSwal } from '../../../../lib/swal';
import type { Video } from '../../../../lib/video/fields';
import styles from '../../styles/AdminShared.module.css';

const AdminRequestVideoPlaybackDocument = graphql(`
  mutation AdminRequestVideoPlayback($videoID: ID!) {
    requestVideoPlayback(videoID: $videoID) {
      url
      expiresAt
    }
  }
`);

const adminPlayback = async (videoID: string) => {
  const token = localStorage.getItem(ADMIN_TOKEN_KEY) ?? '';
  const data = await requestDoc(AdminRequestVideoPlaybackDocument, { videoID }, token);
  return data.requestVideoPlayback;
};

const formatDeadline = (iso: string) =>
  new Date(iso).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// AdminVideo は管理画面で投稿の動画を出し、外す・元に戻す操作を添える。
//
// 元に戻せるのは管理者が外した動画で、ファイルを消すまでの猶予の間だけ（サーバーが
// restorableUntil を返したもの）。この画面で外した直後は期限が分からないので、
// ボタンだけ出してサーバーの判定に任せる。
export const AdminVideo = ({ video }: { video: Video }) => {
  const [removed, setRemoved] = useState(video.status === 'REMOVED');
  const [restorable, setRestorable] = useState(video.status === 'REMOVED' && !!video.restorableUntil);
  const [busy, setBusy] = useState(false);
  // 外した・戻したをすぐ表示に出す。外された状態で読み込んだ動画を戻したときは、
  // 期限の内側（戻せるのは猶予の間だけ）なので再生できる状態として出す。
  const shown: Video = removed
    ? { ...video, status: 'REMOVED' }
    : { ...video, status: video.status === 'REMOVED' ? 'AVAILABLE' : video.status };
  const handleRemove = async () => {
    const res = await AppSwal.fire({
      text: 'この動画を外しますか？利用者からはすぐに見えなくなり、猶予の後にファイルが削除されます。',
      confirmButtonText: '外す',
      cancelButtonText: 'やめる',
      showCancelButton: true,
    });
    if (!res.isConfirmed) return;
    setBusy(true);
    try {
      await removeVideo(video.ID, localStorage.getItem(ADMIN_TOKEN_KEY) ?? '');
      setRemoved(true);
      setRestorable(true);
    } catch {
      await AppSwal.fire({ text: '動画を外せませんでした。' });
    } finally {
      setBusy(false);
    }
  };
  const handleRestore = async () => {
    const res = await AppSwal.fire({
      text: 'この動画を元に戻しますか？利用者からまた見えるようになります。',
      confirmButtonText: '元に戻す',
      cancelButtonText: 'やめる',
      showCancelButton: true,
    });
    if (!res.isConfirmed) return;
    setBusy(true);
    try {
      await restoreVideo(video.ID, localStorage.getItem(ADMIN_TOKEN_KEY) ?? '');
      setRemoved(false);
      setRestorable(false);
    } catch (e) {
      // 猶予が過ぎた・投稿者が外した、などはサーバーの文言をそのまま見せる。
      const message = e instanceof Error && e.message ? e.message : '動画を元に戻せませんでした。';
      await AppSwal.fire({ text: message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <VideoPlayer video={shown} requestPlayback={adminPlayback} adminView />
      {!removed && (
        <div className={styles.buttonRowCompact}>
          <button type="button" className={styles.dangerButtonSmall} onClick={handleRemove} disabled={busy}>動画を外す</button>
        </div>
      )}
      {removed && restorable && (
        <div className={styles.buttonRowCompact}>
          <button type="button" className={styles.secondaryButtonSmall} onClick={handleRestore} disabled={busy}>元に戻す</button>
          {video.restorableUntil && (
            <span className={styles.cellMuted} style={{ fontSize: '0.75rem' }}>{formatDeadline(video.restorableUntil)} まで元に戻せます</span>
          )}
        </div>
      )}
    </div>
  );
};
