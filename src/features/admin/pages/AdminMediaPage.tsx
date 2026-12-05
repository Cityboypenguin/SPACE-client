import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AdminHeader } from '../components/organisms/AdminHeader';
import { AdminPagination } from '../components/molecules/AdminPagination';
import { AdminReportButton } from '../components/molecules/AdminReportButton';
import { AdminVideo } from '../components/molecules/AdminVideo';
import { AdminModerationPanel } from '../components/molecules/AdminModerationPanel';
import {
  listImages,
  listRemovedImages,
  listVideos,
  removeImage,
  restoreImage,
  type CatalogFilter,
  type CatalogImage,
  type CatalogVideo,
  type MediaPlace,
  type MediaPlacement,
  type RemovedImage,
} from '../api/mediaCatalog';
import type { ReportTargetType } from '../../../generated/graphql';
import { toUserMessage } from '../../../lib/errorMessages';
import { storageUrl } from '../../../lib/storage';
import { AppSwal } from '../../../lib/swal';
import styles from '../styles/AdminShared.module.css';
import courseStyles from '../styles/CourseChatAdmin.module.css';
import mediaStyles from '../styles/AdminMedia.module.css';

const PAGE_SIZE = 24;

type Kind = 'IMAGE' | 'VIDEO' | 'REMOVED';

const KINDS: { key: Kind; label: string }[] = [
  { key: 'IMAGE', label: '画像' },
  { key: 'VIDEO', label: '動画' },
  { key: 'REMOVED', label: '公開停止中の画像' },
];

const placementLabel: Record<MediaPlacement, string> = {
  POST: '投稿',
  COMMUNITY_CHAT: 'コミュニティのチャット',
  COURSE_CHAT: '授業内チャット',
  QUESTION: '授業の質問',
  ANSWER: '授業の回答',
  PROFILE_AVATAR: 'プロフィール画像',
  COMMUNITY_ICON: 'コミュニティのアイコン',
};

// 通報の対象（画像・動画が付いている先）の呼び方。
const targetLabel: Partial<Record<ReportTargetType, string>> = {
  POST: '投稿',
  MESSAGE: 'メッセージ',
  QUESTION: '質問',
  ANSWER: '回答',
  USER: '利用者',
  COMMUNITY: 'コミュニティ',
};

const IMAGE_PLACEMENTS: MediaPlacement[] = ['POST', 'COMMUNITY_CHAT', 'COURSE_CHAT', 'QUESTION', 'ANSWER', 'PROFILE_AVATAR', 'COMMUNITY_ICON'];
const VIDEO_PLACEMENTS: MediaPlacement[] = ['POST', 'COMMUNITY_CHAT', 'COURSE_CHAT'];

const formatDateTime = (s: string) => new Date(s).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

const isIcon = (place: MediaPlace) => place.placement === 'PROFILE_AVATAR' || place.placement === 'COMMUNITY_ICON';

// placeLink は場所を管理画面で開くリンク先。開く画面が無ければ null。
const placeLink = (place: MediaPlace, uploaderID: string): string | null => {
  switch (place.placement) {
    case 'POST':
      return place.postID ? `/admin/posts/${place.postID}` : null;
    case 'COMMUNITY_CHAT':
    case 'COMMUNITY_ICON':
      return place.communityID ? `/admin/communities/${place.communityID}` : null;
    case 'COURSE_CHAT':
    case 'QUESTION':
    case 'ANSWER':
      return place.courseID ? `/admin/courses/${place.courseID}` : null;
    case 'PROFILE_AVATAR':
      return `/admin/users/${uploaderID}`;
  }
  return null;
};

const placeText = (place: MediaPlace) =>
  place.name ? `${placementLabel[place.placement]}「${place.name}」` : placementLabel[place.placement];

const reportKey = (place: MediaPlace) => `${place.reportTargetType}:${place.reportTargetID}`;

const PlaceLine = ({ place, uploaderID }: { place: MediaPlace; uploaderID: string }) => {
  const to = placeLink(place, uploaderID);
  const label = placeText(place);
  return (
    <div>
      {to ? <Link to={to}>{label}</Link> : <strong>{label}</strong>}
      {place.targetDeleted && <span className={styles.errorText}>（削除済み）</span>}
    </div>
  );
};

type Uploader = { id: string; name: string };

const UploaderLine = ({ id, name, accountID, onFilter }: { id: string; name: string; accountID: string; onFilter: (u: Uploader) => void }) => (
  <div>
    <button type="button" title="この人の画像・動画だけを表示" className={courseStyles.roomLink} onClick={() => onFilter({ id, name })}>
      {name}
    </button>
    {accountID && <span className={styles.cellMuted}> @{accountID}</span>}
    <Link to={`/admin/users/${id}`} className={styles.cellMuted} style={{ marginLeft: 6, fontSize: '0.75rem' }}>
      詳細
    </Link>
  </div>
);

const ReportCountLine = ({ place, count }: { place: MediaPlace; count: number }) => {
  const target = targetLabel[place.reportTargetType] ?? '対象';
  return count > 0
    ? <div className={mediaStyles.reported}>この{target}への通報 {count} 件</div>
    : <div className={styles.cellMuted}>この{target}への通報なし</div>;
};

// 一覧のカードと大きく見る画面で共通の、画像1枚への操作。
type ImageActionsProps = {
  place: MediaPlace;
  stopped: boolean;
  busy: boolean;
  onStop: () => void;
  onRestore: () => void;
  onReported: () => void;
};

const ImageActions = ({ place, stopped, busy, onStop, onRestore, onReported }: ImageActionsProps) => (
  <div className={mediaStyles.actions}>
    <AdminReportButton
      targetType={place.reportTargetType}
      targetID={place.reportTargetID}
      preview={`${placeText(place)}の画像`}
      className={styles.secondaryButtonSmall}
      onReported={onReported}
    />
    {stopped ? (
      <button type="button" className={styles.secondaryButtonSmall} onClick={onRestore} disabled={busy}>
        元に戻す
      </button>
    ) : (
      <button type="button" className={styles.dangerButtonSmall} onClick={onStop} disabled={busy}>
        公開を停止
      </button>
    )}
  </div>
);

// ViewerItem は大きく見る画面に出す1枚。画像の一覧と公開停止中の一覧の両方から作る。
type ViewerItem = {
  ID: string;
  url: string;
  place: MediaPlace;
  uploaderID: string;
  uploaderName: string;
  uploaderAccountID: string;
  createdAt: string;
  removedAt?: string;
};

// DM 以外に保存されている画像・動画を、場所ごとにまとめて見る画面（検閲用）。
// その場で付いている先を通報でき、画像は公開を停止（利用者の目から外す）・元に戻すができる。
// 動画の外す・元に戻すは AdminVideo が行う。
export const AdminMediaPage = () => {
  const [kind, setKind] = useState<Kind>('IMAGE');
  const [placement, setPlacement] = useState<MediaPlacement | null>(null);
  const [uploader, setUploader] = useState<Uploader | null>(null);
  const [page, setPage] = useState(0);
  const [images, setImages] = useState<CatalogImage[]>([]);
  const [videos, setVideos] = useState<CatalogVideo[]>([]);
  const [removed, setRemoved] = useState<RemovedImage[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // この画面で公開を止めた・戻した画像（ID → 止まっているか）。読み直すまでの表示に使う。
  const [stoppedNow, setStoppedNow] = useState<Record<string, boolean>>({});
  // この画面で送った通報の件数（通報の対象ごと）。同じ投稿の画像が並んでいても揃って増える。
  const [reportedNow, setReportedNow] = useState<Record<string, number>>({});
  const [busyID, setBusyID] = useState<string | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  // 切り替えの途中で遅れて届いた古い応答が、いまの絞り込みの結果を上書きしないための番号。
  const requestSeq = useRef(0);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const uploaderID = uploader?.id;

  const load = useCallback(async (nextKind: Kind, filter: CatalogFilter, nextPage: number) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const offset = nextPage * PAGE_SIZE;
      if (nextKind === 'IMAGE') {
        const data = await listImages(filter, PAGE_SIZE, offset);
        if (seq !== requestSeq.current) return;
        setImages(data.items);
        setTotal(data.total);
      } else if (nextKind === 'VIDEO') {
        const data = await listVideos(filter, PAGE_SIZE, offset);
        if (seq !== requestSeq.current) return;
        setVideos(data.items);
        setTotal(data.total);
      } else {
        const data = await listRemovedImages(filter, PAGE_SIZE, offset);
        if (seq !== requestSeq.current) return;
        setRemoved(data.items);
        setTotal(data.total);
      }
      setStoppedNow({});
      setReportedNow({});
      setError('');
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(toUserMessage(err, nextKind === 'VIDEO' ? '動画の一覧を取得できませんでした' : '画像の一覧を取得できませんでした'));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => load(kind, { placement: placement ?? undefined, uploaderID }, page));
  }, [load, kind, placement, uploaderID, page]);

  const switchKind = (next: Kind) => {
    setKind(next);
    setPage(0);
    setViewerIndex(null);
    // 動画の無い場所で絞っていたら外す。
    if (next === 'VIDEO' && placement && !VIDEO_PLACEMENTS.includes(placement)) setPlacement(null);
  };

  const filterByUploader = (u: Uploader) => {
    setUploader(u);
    setPage(0);
    setViewerIndex(null);
  };

  const reportCountOf = (place: MediaPlace) => place.reportCount + (reportedNow[reportKey(place)] ?? 0);
  const countReported = (place: MediaPlace) => {
    const key = reportKey(place);
    setReportedNow((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
  };

  // 止まっているか。公開停止中の一覧では、戻すまで止まっている。
  const isStopped = (id: string) => stoppedNow[id] ?? kind === 'REMOVED';

  const stopImage = async (item: ViewerItem) => {
    const effect = isIcon(item.place)
      ? 'アイコンは未設定の表示になります。'
      : `${placementLabel[item.place.placement]}から画像が外れます。`;
    const res = await AppSwal.fire({
      title: 'この画像の公開を停止しますか？',
      text: `${placeText(item.place)}（${item.uploaderName}）。利用者からすぐに見えなくなり、${effect}付いている先に通報がなければ30日後に完全に消え、それまでは「公開停止中の画像」から元に戻せます。`,
      confirmButtonText: '公開を停止',
      cancelButtonText: 'やめる',
      showCancelButton: true,
    });
    if (!res.isConfirmed) return;
    setBusyID(item.ID);
    try {
      await removeImage(item.ID);
      setStoppedNow((prev) => ({ ...prev, [item.ID]: true }));
    } catch (err) {
      await AppSwal.fire({ text: toUserMessage(err, '画像の公開を停止できませんでした') });
    } finally {
      setBusyID(null);
    }
  };

  const restore = async (item: ViewerItem) => {
    const res = await AppSwal.fire({
      title: 'この画像を元に戻しますか？',
      text: `${placeText(item.place)}（${item.uploaderName}）。利用者からまた見えるようになります。`,
      confirmButtonText: '元に戻す',
      cancelButtonText: 'やめる',
      showCancelButton: true,
    });
    if (!res.isConfirmed) return;
    setBusyID(item.ID);
    try {
      await restoreImage(item.ID);
      setStoppedNow((prev) => ({ ...prev, [item.ID]: false }));
    } catch (err) {
      // 付いていた先が消えた・アイコンが変わった、などはサーバーの文言をそのまま見せる。
      await AppSwal.fire({ text: toUserMessage(err, '画像を元に戻せませんでした') });
    } finally {
      setBusyID(null);
    }
  };

  const viewerItems: ViewerItem[] = kind === 'IMAGE' ? images : kind === 'REMOVED' ? removed : [];
  const placements = kind === 'VIDEO' ? VIDEO_PLACEMENTS : IMAGE_PLACEMENTS;
  const shownCount = kind === 'VIDEO' ? videos.length : viewerItems.length;
  const unit = kind === 'VIDEO' ? '本' : '枚';
  const noun = kind === 'VIDEO' ? '動画' : '画像';

  const renderImageCard = (item: ViewerItem, index: number, removedInfo?: RemovedImage) => {
    const stopped = isStopped(item.ID);
    return (
      <div key={item.ID} className={`${styles.card} ${courseStyles.imageCard} ${mediaStyles.card} ${stopped ? mediaStyles.cardStopped : ''}`}>
        <button type="button" className={mediaStyles.thumbButton} onClick={() => setViewerIndex(index)} title="大きく表示">
          <img src={storageUrl(item.url)} alt="" loading="lazy" className={mediaStyles.thumb} />
        </button>
        {stopped && <span className={mediaStyles.stoppedBadge}>公開停止中</span>}
        <div className={mediaStyles.meta}>
          <PlaceLine place={item.place} uploaderID={item.uploaderID} />
          <UploaderLine id={item.uploaderID} name={item.uploaderName} accountID={item.uploaderAccountID} onFilter={filterByUploader} />
          <div className={styles.cellMuted}>{formatDateTime(item.createdAt)}</div>
          {removedInfo ? (
            <>
              <div className={styles.cellMuted}>停止: {formatDateTime(removedInfo.removedAt)}</div>
              {stopped && (
                <div className={removedInfo.reported ? mediaStyles.reported : styles.cellMuted}>
                  {removedInfo.reported || !removedInfo.expiresAt ? '通報があるため保持中' : `完全に消える日時: ${formatDateTime(removedInfo.expiresAt)}`}
                </div>
              )}
            </>
          ) : (
            <ReportCountLine place={item.place} count={reportCountOf(item.place)} />
          )}
        </div>
        <ImageActions
          place={item.place}
          stopped={stopped}
          busy={busyID === item.ID}
          onStop={() => void stopImage(item)}
          onRestore={() => void restore(item)}
          onReported={() => countReported(item.place)}
        />
      </div>
    );
  };

  return (
    <div>
      <AdminHeader />
      <main className={styles.pageCentered}>
        <div className={styles.pageHeader}>
          <h1 className={styles.titleLarge}>画像・動画</h1>
        </div>
        <p className={`${styles.cellMuted} ${courseStyles.intro}`}>
          DM 以外に上がっている画像と動画を、新しい順にまとめて表示します。画像を押すと大きく表示し、← → で次の画像へ進めます。
          通報は画像・動画が付いている投稿・メッセージ・利用者などに対して行います。公開を停止した画像は「公開停止中の画像」から元に戻せます。
        </p>

        <AdminModerationPanel />

        <div className={courseStyles.toolbar}>
          {KINDS.map((k) => (
            <button
              key={k.key}
              type="button"
              className={kind === k.key ? styles.primaryButton : styles.paginationButton}
              onClick={() => switchKind(k.key)}
            >
              {k.label}
            </button>
          ))}
        </div>
        <div className={courseStyles.toolbar}>
          <button
            type="button"
            className={placement === null ? styles.primaryButton : styles.paginationButton}
            onClick={() => { setPlacement(null); setPage(0); }}
          >
            すべて
          </button>
          {placements.map((p) => (
            <button
              key={p}
              type="button"
              className={placement === p ? styles.primaryButton : styles.paginationButton}
              onClick={() => { setPlacement(p); setPage(0); }}
            >
              {placementLabel[p]}
            </button>
          ))}
          <span className={`${styles.countText} ${courseStyles.count}`}>全 {total} {unit}</span>
        </div>
        {uploader && (
          <p className={courseStyles.roomFilter}>
            {uploader.name} さんの{noun}だけを表示中
            <button type="button" className={`${styles.paginationButton} ${courseStyles.clearFilter}`} onClick={() => { setUploader(null); setPage(0); }}>
              絞り込みを解除
            </button>
          </p>
        )}

        {error && <p className={styles.formError}>{error}</p>}
        {loading && shownCount === 0 && <p className={styles.cellMuted}>読み込み中...</p>}
        {!loading && !error && shownCount === 0 && (
          <p className={styles.cellMuted}>{kind === 'REMOVED' ? '公開を停止している画像' : noun}はありません。</p>
        )}

        {kind === 'IMAGE' && (
          <div className={courseStyles.imageGrid}>
            {images.map((img, i) => renderImageCard(img, i))}
          </div>
        )}
        {kind === 'REMOVED' && (
          <div className={courseStyles.imageGrid}>
            {removed.map((img, i) => renderImageCard(img, i, img))}
          </div>
        )}
        {kind === 'VIDEO' && (
          <div className={courseStyles.imageGrid} style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
            {videos.map((item) => (
              <div key={item.video.ID} className={`${styles.card} ${courseStyles.imageCard}`}>
                <AdminVideo video={item.video} />
                <div className={mediaStyles.meta}>
                  <PlaceLine place={item.place} uploaderID={item.uploaderID} />
                  <UploaderLine id={item.uploaderID} name={item.uploaderName} accountID={item.uploaderAccountID} onFilter={filterByUploader} />
                  <div className={styles.cellMuted}>{formatDateTime(item.video.createdAt)}</div>
                  <ReportCountLine place={item.place} count={reportCountOf(item.place)} />
                </div>
                <div className={mediaStyles.actions}>
                  <AdminReportButton
                    targetType={item.place.reportTargetType}
                    targetID={item.place.reportTargetID}
                    preview={`${placeText(item.place)}の動画`}
                    className={styles.secondaryButtonSmall}
                    onReported={() => countReported(item.place)}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        <AdminPagination
          page={page}
          totalPages={totalPages}
          onPrev={() => { setPage((p) => Math.max(0, p - 1)); setViewerIndex(null); }}
          onNext={() => { setPage((p) => Math.min(totalPages - 1, p + 1)); setViewerIndex(null); }}
        />
      </main>

      {viewerIndex !== null && viewerItems[viewerIndex] && (
        <MediaViewer
          items={viewerItems}
          index={viewerIndex}
          onIndex={setViewerIndex}
          onClose={() => setViewerIndex(null)}
          isStopped={isStopped}
          busyID={busyID}
          reportCountOf={kind === 'IMAGE' ? reportCountOf : undefined}
          onStop={(item) => void stopImage(item)}
          onRestore={(item) => void restore(item)}
          onReported={countReported}
          onFilterUploader={filterByUploader}
        />
      )}
    </div>
  );
};

type MediaViewerProps = {
  items: ViewerItem[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  isStopped: (id: string) => boolean;
  busyID: string | null;
  // 画像の一覧でだけ渡す（公開停止中の一覧では通報の件数を持たない）。
  reportCountOf?: (place: MediaPlace) => number;
  onStop: (item: ViewerItem) => void;
  onRestore: (item: ViewerItem) => void;
  onReported: (place: MediaPlace) => void;
  onFilterUploader: (u: Uploader) => void;
};

// MediaViewer は画像を1枚ずつ大きく見ていく画面。← → で前後へ、Esc で閉じる。
// 通報や確認のダイアログが開いている間はキーを受けない。
const MediaViewer = ({ items, index, onIndex, onClose, isStopped, busyID, reportCountOf, onStop, onRestore, onReported, onFilterUploader }: MediaViewerProps) => {
  const item = items[index];
  const stopped = isStopped(item.ID);
  const hasPrev = index > 0;
  const hasNext = index < items.length - 1;

  const sideRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 通報の画面（フォーム）や確認のダイアログが開いているときは、そちらの操作を優先する。
      // 開いたまま次の画像へ移ると、別の画像の付いている先を通報してしまう。
      if (document.querySelector('.swal2-container') || sideRef.current?.querySelector('form')) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && hasPrev) onIndex(index - 1);
      else if (e.key === 'ArrowRight' && hasNext) onIndex(index + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, hasPrev, hasNext, onIndex, onClose]);

  return (
    <div className={mediaStyles.viewer} aria-label="画像を大きく表示">
      <div className={mediaStyles.viewerStage} onClick={onClose}>
        <img
          src={storageUrl(item.url)}
          alt=""
          className={`${mediaStyles.viewerImage} ${stopped ? mediaStyles.viewerStopped : ''}`}
          onClick={(e) => e.stopPropagation()}
        />
        <button
          type="button"
          className={`${mediaStyles.viewerNav} ${mediaStyles.viewerPrev}`}
          onClick={(e) => { e.stopPropagation(); onIndex(index - 1); }}
          disabled={!hasPrev}
          aria-label="前の画像"
        >
          ‹
        </button>
        <button
          type="button"
          className={`${mediaStyles.viewerNav} ${mediaStyles.viewerNext}`}
          onClick={(e) => { e.stopPropagation(); onIndex(index + 1); }}
          disabled={!hasNext}
          aria-label="次の画像"
        >
          ›
        </button>
      </div>
      <aside ref={sideRef} className={mediaStyles.viewerSide}>
        <div className={mediaStyles.viewerHeader}>
          <span className={styles.cellMuted}>{index + 1} / {items.length}</span>
          <button type="button" className={mediaStyles.viewerClose} onClick={onClose}>閉じる</button>
        </div>
        {stopped && <div className={mediaStyles.reported}>公開停止中</div>}
        <PlaceLine place={item.place} uploaderID={item.uploaderID} />
        <UploaderLine
          id={item.uploaderID}
          name={item.uploaderName}
          accountID={item.uploaderAccountID}
          onFilter={(u) => { onClose(); onFilterUploader(u); }}
        />
        <div className={styles.cellMuted}>{formatDateTime(item.createdAt)}</div>
        {reportCountOf && <ReportCountLine place={item.place} count={reportCountOf(item.place)} />}
        <a href={storageUrl(item.url)} target="_blank" rel="noopener noreferrer">元の大きさで開く</a>
        <ImageActions
          key={item.ID}
          place={item.place}
          stopped={stopped}
          busy={busyID === item.ID}
          onStop={() => onStop(item)}
          onRestore={() => onRestore(item)}
          onReported={() => onReported(item.place)}
        />
        <div className={`${styles.cellMuted} ${mediaStyles.viewerHint}`}>← → で前後の画像、Esc で閉じる</div>
      </aside>
    </div>
  );
};
