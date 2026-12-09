import { useState, useRef, useEffect, useCallback, useLayoutEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import useSWR from 'swr';
import { UserSidebar } from '../components/organisms/UserSidebar';
import { ProfileCard } from '../components/organisms/ProfileCard';
import { PostCard } from '../components/organisms/PostCard';
import { PostComposer } from '../components/organisms/PostComposer';
import { ReportModal } from '../components/organisms/ReportModal';
import { PublicTimetableOverlay } from '../components/organisms/PublicTimetableOverlay';
import { ProfileTimetableButton } from '../components/molecules/ProfileTimetableButton';
import { useTimetableEnabled } from '../hooks/useTimetableEnabled';
import { ProfilePillButton } from '../components/molecules/ProfilePillButton';
import editIcon from '../../../assets/パーツ_メッセージ編集.svg';
import favoriteIcon from '../../../assets/パーツ_お気に入り.svg';
import { Tabs } from '../../../components/molecules/Tabs';
import { toUserMessage } from '../../../lib/errorMessages';
import { useToast } from '../../../context/useToast';
import { useAuth } from '../context/useAuth';
import { useProfile } from '../hooks/useProfile';
import { useInfiniteScroll } from '../hooks/useInfiniteScroll';
import {
  getPostsByUserID,
  getFavoritePostsByUserID,
  updatePost,
  deletePost,
  createFavorite,
  deleteFavorite,
  type Post,
} from '../api/post';
import { uploadMediaFiles } from '../api/media';
import { createBlocker } from '../api/block';
import { getTimetableProfileVisibility } from '../api/timetableVisibility';
import { getUserPostListCache, saveUserPostListCache } from '../cache/postListCache';
import { staticCacheOptions } from '../cache/swrOptions';
import { StatusText } from '../../../components/atoms/StatusText';
import styles from './UserDashboard.module.css';
import { AppSwal } from '../../../lib/swal';
import { withLikeToggled } from '../../../lib/postUtils';

const LIMIT = 20;

export const UserDashboard = () => {
  const { enabled: timetableEnabled, isLoading: timetableStatusLoading } = useTimetableEnabled();
  const navigate = useNavigate();
  const location = useLocation();
  const { userId } = useAuth();
  const { profile, loading: profileLoading } = useProfile(userId);
  const { addToast } = useToast();
  const [activeTab, setActiveTab] = useState<'own' | 'liked'>('own');
  const [flashMessage, setFlashMessage] = useState('');
  const [isTimetableOpen, setIsTimetableOpen] = useState(false);
  const { data: timetableVisible } = useSWR(
    userId ? 'timetable-profile-visibility' : null,
    () => getTimetableProfileVisibility(),
    staticCacheOptions,
  );

  // ── Own posts ────────────────────────────────────────────────────────────
  const [initialCache] = useState(() => userId ? getUserPostListCache(userId) : null);

  const [ownPosts, setOwnPosts] = useState<Post[]>(initialCache?.posts ?? []);
  const [ownTotal, setOwnTotal] = useState(initialCache?.total ?? 0);
  const [ownLoading, setOwnLoading] = useState(!initialCache);
  const [ownLoadingMore, setOwnLoadingMore] = useState(false);
  const ownLoadingRef = useRef(false);
  const ownPostsRef = useRef(ownPosts);
  const ownTotalRef = useRef(ownTotal);
  useEffect(() => { ownPostsRef.current = ownPosts; }, [ownPosts]);
  useEffect(() => { ownTotalRef.current = ownTotal; }, [ownTotal]);

  // ── Liked posts ──────────────────────────────────────────────────────────
  const [likedPosts, setLikedPosts] = useState<Post[]>([]);
  const [likedTotal, setLikedTotal] = useState(0);
  const [likedLoading, setLikedLoading] = useState(false);
  const [likedLoadingMore, setLikedLoadingMore] = useState(false);
  const likedLoadingRef = useRef(false);
  const likedLoadedRef = useRef(false);
  const likedPostsRef = useRef(likedPosts);
  const likedTotalRef = useRef(likedTotal);
  useEffect(() => { likedPostsRef.current = likedPosts; }, [likedPosts]);
  useEffect(() => { likedTotalRef.current = likedTotal; }, [likedTotal]);

  // ── Scroll tracking ───────────────────────────────────────────────────────
  const scrollYRef = useRef(initialCache?.scrollY ?? 0);
  useEffect(() => {
    const onScroll = () => { scrollYRef.current = window.scrollY; };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editFiles, setEditFiles] = useState<File[]>([]);
  const [editDeletedMediaIDs, setEditDeletedMediaIDs] = useState<string[]>([]);
  // 編集では動画を外すことだけできる。
  const [editRemoveVideo, setEditRemoveVideo] = useState(false);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editError, setEditError] = useState('');

  const [reportingPostId, setReportingPostId] = useState<string | null>(null);
  const [reportingPostContent, setReportingPostContent] = useState('');

  useLayoutEffect(() => {
    if (!initialCache) return;
    window.scrollTo(0, initialCache.scrollY);
  }, [initialCache]);

  useEffect(() => {
    return () => {
      if (userId) {
        saveUserPostListCache(userId, {
          posts: ownPostsRef.current,
          total: ownTotalRef.current,
          offset: ownPostsRef.current.length,
          scrollY: scrollYRef.current,
        });
      }
    };
  }, [userId]);

  // ── Flash message ────────────────────────────────────────────────────────
  useEffect(() => {
    if (location.state && (location.state as { message?: string }).message) {
      void Promise.resolve().then(() => {
        setFlashMessage((location.state as { message: string }).message);
        window.history.replaceState({}, document.title);
      });
    }
  }, [location]);

  // ── Load own posts ────────────────────────────────────────────────────────
  const loadOwnPosts = useCallback(async (userID: string, offset: number, isInitial: boolean) => {
    if (ownLoadingRef.current) return;
    ownLoadingRef.current = true;
    if (isInitial) setOwnLoading(true);
    else setOwnLoadingMore(true);
    try {
      const page = await getPostsByUserID(userID, LIMIT, offset);
      setOwnPosts(prev => {
        if (isInitial) return page.items;
        const ids = new Set(prev.map(p => p.ID));
        return [...prev, ...page.items.filter(p => !ids.has(p.ID))];
      });
      setOwnTotal(page.total);
    } catch { /* noop */ } finally {
      ownLoadingRef.current = false;
      if (isInitial) setOwnLoading(false);
      else setOwnLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    if (initialCache) return;
    if (userId) void Promise.resolve().then(() => loadOwnPosts(userId, 0, true));
  }, [userId, loadOwnPosts, initialCache]);

  // ── Load liked posts ──────────────────────────────────────────────────────
  const loadLikedPosts = useCallback(async (userID: string, offset: number, isInitial: boolean) => {
    if (likedLoadingRef.current) return;
    likedLoadingRef.current = true;
    if (isInitial) setLikedLoading(true);
    else setLikedLoadingMore(true);
    try {
      const page = await getFavoritePostsByUserID(userID, LIMIT, offset);
      setLikedPosts(prev => {
        if (isInitial) return page.items;
        const ids = new Set(prev.map(p => p.ID));
        return [...prev, ...page.items.filter(p => !ids.has(p.ID))];
      });
      setLikedTotal(page.total);
      likedLoadedRef.current = true;
    } catch { /* noop */ } finally {
      likedLoadingRef.current = false;
      if (isInitial) setLikedLoading(false);
      else setLikedLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'liked' && !likedLoadedRef.current && userId) {
      loadLikedPosts(userId, 0, true);
    }
  }, [activeTab, userId, loadLikedPosts]);

  // ── Infinite scroll sentinels ─────────────────────────────────────────────
  const ownSentinelRef = useInfiniteScroll(
    useCallback(() => {
      if (!ownLoadingRef.current && ownPostsRef.current.length < ownTotalRef.current && userId) {
        loadOwnPosts(userId, ownPostsRef.current.length, false);
      }
    }, [userId, loadOwnPosts]),
    ownLoadingMore,
    activeTab === 'own' && ownPosts.length < ownTotal,
  );

  const likedSentinelRef = useInfiniteScroll(
    useCallback(() => {
      if (!likedLoadingRef.current && likedPostsRef.current.length < likedTotalRef.current && userId) {
        loadLikedPosts(userId, likedPostsRef.current.length, false);
      }
    }, [userId, loadLikedPosts]),
    likedLoadingMore,
    activeTab === 'liked' && likedPosts.length < likedTotal,
  );

  // ── Like handler ──────────────────────────────────────────────────────────
  const handleLike = async (postId: string, isLiked: boolean) => {
    try {
      if (isLiked) await deleteFavorite(postId);
      else await createFavorite(postId);
      const updater = (prev: Post[]) =>
        prev.map(p => {
          if (p.ID !== postId) return p;
          return withLikeToggled(p, isLiked);
        });
      setOwnPosts(updater);
      setLikedPosts(updater);
    } catch {
      addToast('いいねの更新に失敗しました', 'error');
    }
  };

  const handlePostClick = (postId: string) => {
    if (userId) {
      saveUserPostListCache(userId, {
        posts: ownPostsRef.current,
        total: ownTotalRef.current,
        offset: ownPostsRef.current.length,
        scrollY: scrollYRef.current,
      });
    }
    navigate(`/posts/${postId}`);
  };

  const updatePostInAllLists = useCallback((postId: string, updater: (p: Post) => Post) => {
    setOwnPosts(prev => prev.map(p => p.ID === postId ? updater(p) : p));
    setLikedPosts(prev => prev.map(p => p.ID === postId ? updater(p) : p));
  }, []);

  const handleEditOpen = (post: Post) => {
    setEditingPost(post);
    setEditContent(post.content);
    setEditFiles([]);
    setEditDeletedMediaIDs([]);
    setEditRemoveVideo(false);
    setEditError('');
  };

  const handleEditSubmit = async () => {
    if (!editingPost || editSubmitting) return;
    const remainingExisting = editingPost.media?.filter(m => !editDeletedMediaIDs.includes(m.ID)) ?? [];
    const hasAnyMedia = remainingExisting.length > 0 || editFiles.length > 0 || (!!editingPost.video && !editRemoveVideo);
    if (!editContent.trim() && !hasAnyMedia) return;

    setEditSubmitting(true);
    setEditError('');
    try {
      const mediaInputs = await uploadMediaFiles(editFiles);
      const updated = await updatePost(editingPost.ID, editContent.trim(), mediaInputs, editDeletedMediaIDs, editRemoveVideo);
      const filteredUpdated = {
        ...updated,
        media: updated.media?.filter(m => !editDeletedMediaIDs.includes(m.ID)) ?? [],
      };
      updatePostInAllLists(editingPost.ID, () => filteredUpdated);
      setEditingPost(null);
    } catch (err) {
      setEditError(toUserMessage(err, '投稿の更新に失敗しました。時間をおいてから再度お試しください。'));
    } finally {
      setEditSubmitting(false);
    }
  };

  const handleDelete = async (postId: string) => {
    const result = await AppSwal.fire({
      text: '本当にこの投稿を削除しますか？',
      confirmButtonText: 'はい',
      cancelButtonText: 'いいえ',
      showCancelButton: true,
    });
    if (!result.isConfirmed) return;
    try {
      await deletePost(postId);
      const hadOwnPost = ownPostsRef.current.some(p => p.ID === postId);
      const hadLikedPost = likedPostsRef.current.some(p => p.ID === postId);
      setOwnPosts(prev => prev.filter(p => p.ID !== postId));
      setLikedPosts(prev => prev.filter(p => p.ID !== postId));
      if (hadOwnPost) setOwnTotal(prev => Math.max(0, prev - 1));
      if (hadLikedPost) setLikedTotal(prev => Math.max(0, prev - 1));
      addToast('投稿を削除しました', 'success');
    } catch {
      addToast('削除に失敗しました', 'error');
    }
  };

  const handleBlock = async (blockedUserId: string) => {
    try {
      await createBlocker(blockedUserId);
      addToast('ユーザーをブロックしました', 'success');
    } catch {
      addToast('ブロックに失敗しました', 'error');
    }
  };

  const handleReport = (postId: string, postContent: string) => {
    setReportingPostId(postId);
    setReportingPostContent(postContent);
  };

  const displayedPosts = activeTab === 'own' ? ownPosts : likedPosts;
  const isLoading = activeTab === 'own' ? ownLoading : likedLoading;
  const isLoadingMore = activeTab === 'own' ? ownLoadingMore : likedLoadingMore;

  const profileActions = (
    <div className={styles.actionButtons}>
      <ProfilePillButton to="/mypage/profile-edit" icon={editIcon} label="プロフィール編集" themedIcon compact />
      <ProfilePillButton to="/mypage/favorites" icon={favoriteIcon} label="フォローリスト" themedIcon compact />
      <ProfileTimetableButton onClick={() => setIsTimetableOpen(true)} compact />
      <ProfileTimetableButton
        onClick={() => setIsTimetableOpen(true)}
        compact
        disabled={timetableStatusLoading || !timetableEnabled}
        title={!timetableEnabled ? '時間割はメンテナンス中です' : timetableStatusLoading ? '時間割の状態を確認中です' : undefined}
      />
      {/* <ProfilePillButton to="/mypage/followers" icon={followerIcon} label="フォロワー" themedIcon /> */}
    </div>
  );

  return (
    <div>
      <UserSidebar />
      <main className={styles.main}>
        <div className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>マイページ</h1>
        </div>

        {flashMessage && <p className={styles.flashMessage}>{flashMessage}</p>}

        {profileLoading ? (
          <StatusText style={{ padding: '2rem' }}>読み込み中...</StatusText>
        ) : profile ? (
          <ProfileCard profile={profile} actions={profileActions} />
        ) : null}

        <Tabs
          tabs={[
            { key: 'own', label: '自分の投稿' },
            { key: 'liked', label: 'いいね一覧' },
          ]}
          activeTab={activeTab}
          onChange={setActiveTab}
        />

        {isLoading ? (
          <StatusText style={{ padding: '2rem' }}>読み込み中...</StatusText>
        ) : displayedPosts.length === 0 ? (
          <StatusText style={{ padding: '2rem' }}>投稿がまだありません</StatusText>
        ) : (
          displayedPosts.map(post => (
            editingPost?.ID === post.ID ? (
              <PostComposer
                key={post.ID}
                value={editContent}
                onChange={setEditContent}
                onSubmit={handleEditSubmit}
                submitting={editSubmitting}
                error={editError}
                userId={userId}
                avatarUrl={profile?.avatarUrl}
                userName={profile?.user.name}
                accountId={profile?.user.accountID}
                selectedFiles={editFiles}
                onFileSelect={setEditFiles}
                existingMedia={editingPost.media}
                deletedMediaIDs={editDeletedMediaIDs}
                onDeleteExistingMedia={(mediaId) => setEditDeletedMediaIDs(prev => [...prev, mediaId])}
                existingVideo={editingPost.video}
                existingVideoRemoved={editRemoveVideo}
                onRemoveExistingVideo={() => setEditRemoveVideo(true)}
                onCancel={() => setEditingPost(null)}
                submitLabel="保存する"
                submittingLabel="保存中..."
                placeholder="投稿を編集..."
                maxLength={500}
                rows={3}
              />
            ) : (
              <PostCard
                key={post.ID}
                post={post}
                currentUserId={userId}
                onLike={handleLike}
                onClick={() => handlePostClick(post.ID)}
                onBlock={handleBlock}
                onReport={(postId) => handleReport(postId, post.content)}
                onEdit={handleEditOpen}
                onDelete={handleDelete}
              />
            )
          ))
        )}

        <div ref={ownSentinelRef} />
        <div ref={likedSentinelRef} />

        {isLoadingMore && <StatusText style={{ padding: '2rem' }}>読み込み中...</StatusText>}

        {reportingPostId && (
          <ReportModal
            isOpen={true}
            onClose={() => { setReportingPostId(null); setReportingPostContent(''); }}
            targetType="POST"
            targetID={reportingPostId}
            postContent={reportingPostContent}
          />
        )}

        {profile && userId && isTimetableOpen && timetableEnabled && !timetableStatusLoading && (
          <PublicTimetableOverlay
            userId={userId}
            userName={profile.user.name}
            isMe={true}
            isProfileHidden={timetableVisible === false}
            onClose={() => setIsTimetableOpen(false)}
          />
        )}
      </main>
    </div>
  );
};
