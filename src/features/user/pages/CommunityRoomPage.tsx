import { useEffect, useLayoutEffect, useMemo, useRef, useState, Fragment } from 'react';
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import useSWR, { mutate as globalMutate } from 'swr';
import { UserSidebar } from '../components/organisms/UserSidebar';
import { CommunityDetailPanel } from '../components/organisms/CommunityDetailPanel';
import { CommunityWelcomeSuggestions } from '../components/molecules/CommunityWelcomeSuggestions';
import {
  getCommunityGreeting, getCommunityJoinGreeting, sendCommunityGreeting, sendCommunityJoinGreeting, skipCommunityJoinGreeting,
} from '../api/communityInvitations';
import { ChatMessageBubble } from '../components/molecules/ChatMessageBubble';
import { useThreadActions } from '../hooks/useThreadActions';
import { ThreadWorkspace, ThreadListButton } from '../components/organisms/ThreadWorkspace';
import { ChatInput } from '../components/molecules/ChatInput';
import { ChatDateSeparator } from '../../../components/atoms/ChatDateSeparator';
import { ChatUnreadSeparator } from '../../../components/atoms/ChatUnreadSeparator';
import { findFirstUnreadIndex, isSameMessageGroup } from '../lib/messageGrouping';
import { NewMessagesBadge } from '../components/molecules/NewMessagesBadge';
import { CommunityAvatar } from '../../../components/atoms/CommunityAvatar';
import { listMyCommunities, getMyRoleInCommunity, leaveCommunity, type Community } from '../api/community';
import { getMentionCandidates, type Message } from '../api/message';
import { ReportModal } from '../components/organisms/ReportModal';
import { toUserMessage } from '../../../lib/errorMessages';
import { useAuth } from '../context/useAuth';
import { useRoomMessages } from '../hooks/useRoomMessages';
import { useChatActions } from '../hooks/useChatActions';
import { useMessageReactionEmojis } from '../hooks/useMessageReactionEmojis';
import { useMessageStampOptions } from '../hooks/useChatStamps';
import { useChatScroll } from '../hooks/useChatScroll';
import { useScrollRestoreOnPrepend } from '../hooks/useScrollRestoreOnPrepend';
import { useScrollToMessage } from '../hooks/useScrollToMessage';
import { useResetViewportScroll } from '../hooks/useResetViewportScroll';
import { stableCacheOptions, staticCacheOptions } from '../cache/swrOptions';
import { invalidateCommunityMembers } from '../cache/communityMembers';
import styles from '../components/ChatRoom.module.css';
import pageStyles from './CommunityRoomPage.module.css';
import { ChevronLeft } from '../../../components/atoms/ChevronLeft';
import { AppSwal } from '../../../lib/swal';

let hardReloadPending = (() => {
  const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  return entry?.type === 'reload';
})();

export const CommunityRoomPage = () => {
  const { roomId } = useParams<{ roomId: string }>();
  const navigate = useNavigate();
  const threadActions = useThreadActions();
  const location = useLocation();
  useResetViewportScroll([roomId]);
  const locationState = location.state as { communityID?: string; community?: Community; showDetail?: boolean } | null;
  const { userId: currentUserID } = useAuth();
  // 返信通知からは ?messageID=... 付きで開かれ、そのメッセージを中心に表示する。
  const [searchParams] = useSearchParams();
  const aroundMessageId = searchParams.get('messageID');
  const { room, messages, error, addMessage, setMessageReactions, initialLastReadAt, hasMoreBefore, hasMoreAfter, loadingOlder, loadingNewer, loadOlderMessages, loadNewerMessages, pendingScrollId, jumpToMessage, clearPendingScroll } = useRoomMessages(roomId, { aroundMessageId });
  const {
    content, setContent,
    selectedFiles, setSelectedFiles,
    videoDraft,
    sending,
    sendError,
    editingId, setEditingId,
    editContent, setEditContent,
    replyTarget, setReplyTarget,
    addPendingMention,
    handleSend, handleSendStamp, handleToggleReaction, handleDelete, handleSaveEdit,
  } = useChatActions(roomId, addMessage, setMessageReactions);
  const { data: greetingOptions, mutate: refreshGreeting } = useSWR(
    roomId && room && currentUserID ? ['community-greeting', currentUserID, roomId] : null,
    () => getCommunityGreeting(roomId!),
  );
  const [dismissedGreetingKey, setDismissedGreetingKey] = useState<string | null>(null);
  const greetingDismissalKey = roomId && currentUserID && greetingOptions
    ? `community-greeting-dismissed:${currentUserID}:${roomId}:${greetingOptions.welcomeMessageID}`
    : null;
  const greeting = greetingDismissalKey
    && greetingDismissalKey !== dismissedGreetingKey
    && localStorage.getItem(greetingDismissalKey) !== 'true'
    ? greetingOptions
    : null;
  const skipGreeting = async () => {
    if (!greetingDismissalKey) return;
    localStorage.setItem(greetingDismissalKey, 'true');
    setDismissedGreetingKey(greetingDismissalKey);
  };
  const latestJoinNotice = messages.reduce<string | undefined>(
    (latest, message) => message.isCommunityWelcome ? message.ID : latest,
    undefined,
  );
  useEffect(() => {
    if (roomId && latestJoinNotice) void refreshGreeting();
  }, [roomId, latestJoinNotice, refreshGreeting]);
  const sendGreeting = async (welcomeMessageID: string, stampID: string) => {
    if (!roomId) return;
    try {
      const message = await sendCommunityGreeting(roomId, welcomeMessageID, stampID);
      addMessage({ ...message, media: [], mentions: [], reactions: [] });
      void refreshGreeting((current) => current?.welcomeMessageID === welcomeMessageID ? null : current);
    } catch (err) {
      void refreshGreeting();
      throw new Error(toUserMessage(err, '歓迎スタンプを送れませんでした。'), { cause: err });
    }
  };
  // 参加した本人の「よろしくスタンプ」。送る・あとでを選ぶまで出す。
  const { data: joinGreeting, mutate: refreshJoinGreeting } = useSWR(
    roomId && room && currentUserID ? ['community-join-greeting', currentUserID, roomId] : null,
    () => getCommunityJoinGreeting(roomId!),
  );
  const sendJoinGreeting = async (stampID: string) => {
    if (!roomId) return;
    try {
      const message = await sendCommunityJoinGreeting(roomId, stampID);
      addMessage({ ...message, media: [], mentions: [], reactions: [] });
      void refreshJoinGreeting([], { revalidate: false });
    } catch (err) {
      void refreshJoinGreeting();
      throw new Error(toUserMessage(err, 'あいさつのスタンプを送れませんでした。'), { cause: err });
    }
  };
  const skipJoinGreeting = async () => {
    if (!roomId) return;
    await skipCommunityJoinGreeting(roomId);
    void refreshJoinGreeting([], { revalidate: false });
  };
  const reactionEmojis = useMessageReactionEmojis(!!room);
  const stampOptions = useMessageStampOptions(!!room);

  const messageListRef = useRef<HTMLDivElement>(null);
  const messageListWrapperRef = useRef<HTMLDivElement>(null);
  const welcomeOverlayRef = useRef<HTMLDivElement>(null);
  const showJoinGreeting = !!joinGreeting?.length;
  const hasWelcomePanel = showJoinGreeting || !!greeting;

  useLayoutEffect(() => {
    const wrapper = messageListWrapperRef.current;
    const list = messageListRef.current;
    const overlay = welcomeOverlayRef.current;
    if (!wrapper || !list) return;

    const updateClearance = () => {
      const height = overlay
        ? Math.ceil(wrapper.getBoundingClientRect().bottom - overlay.getBoundingClientRect().top)
        : 0;
      const property = '--chat-welcome-panel-space';
      if (wrapper.style.getPropertyValue(property) === `${height}px`) return;

      // 末尾を表示していた場合だけ、新しい余白のぶん末尾まで追従する。
      const wasAtBottom = list.scrollHeight - list.clientHeight - list.scrollTop <= 2;
      wrapper.style.setProperty(property, `${height}px`);
      if (wasAtBottom) list.scrollTop = list.scrollHeight;
    };

    updateClearance();
    if (!overlay) return;
    const observer = new ResizeObserver(updateClearance);
    observer.observe(overlay);
    return () => observer.disconnect();
  }, [hasWelcomePanel]);
  const topSentinelRef = useRef<HTMLDivElement>(null);
  const bottomSentinelRef = useRef<HTMLDivElement>(null);

  const {
    bottomRef,
    firstUnreadRef,
    newMessageCount,
    isAtBottom,
    scrollToLatest, releaseAutoScroll,
  } = useChatScroll({
    messages,
    containerRef: messageListRef,
    roomId,
    hasMoreAfter,
  });

  const { beginRestore } = useScrollRestoreOnPrepend(messageListRef, messages.length, loadingOlder);

  useScrollToMessage({
    containerRef: messageListRef,
    pendingScrollId,
    onScrolled: clearPendingScroll,
    messageCount: messages.length,
    releaseAutoScroll,
  });

  const loadOlderWithScrollRestore = async () => {
    beginRestore();
    await loadOlderMessages();
  };

  useEffect(() => {
    const sentinel = topSentinelRef.current;
    const container = messageListRef.current;
    if (!sentinel || !container || !hasMoreBefore) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) loadOlderWithScrollRestore(); },
      { root: container, rootMargin: '200px 0px 0px 0px', threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasMoreBefore, loadOlderMessages]);

  useEffect(() => {
    const sentinel = bottomSentinelRef.current;
    const container = messageListRef.current;
    if (!sentinel || !container || !hasMoreAfter) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) loadNewerMessages(); },
      { root: container, rootMargin: '0px 0px 200px 0px', threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreAfter, loadNewerMessages]);

  const detailStorageKey = roomId ? `showDetail-${roomId}` : null;

  const [showDetail, setShowDetail] = useState(() => {
    // returnPath からの明示的な指定は、リロード判定より常に優先する
    const fromState = locationState?.showDetail === true;
    if (fromState) return true;

    if (hardReloadPending) {
      hardReloadPending = false;
      if (detailStorageKey) sessionStorage.removeItem(detailStorageKey);
      return false;
    }
    const fromStorage = detailStorageKey ? sessionStorage.getItem(detailStorageKey) === 'true' : false;
    return fromStorage;
  });
  const [leaveError, setLeaveError] = useState('');

  useEffect(() => {
    if (!detailStorageKey) return;
    if (showDetail) {
      sessionStorage.setItem(detailStorageKey, 'true');
    } else {
      sessionStorage.removeItem(detailStorageKey);
    }
  }, [showDetail, detailStorageKey]);

  const openDetail = () => setShowDetail(true);
  const closeDetail = () => setShowDetail(false);
  // メンバーでなくなる（退出・追放）ときは、開いていた詳細モーダルの記録を消す。
  // 残すと、入り直したときにモーダルが開いた状態から始まってしまう。
  const forgetDetail = () => {
    if (detailStorageKey) sessionStorage.removeItem(detailStorageKey);
  };
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [reportingMessage, setReportingMessage] = useState<Message | null>(null);

  const stateCommunity = locationState?.community ?? null;
  const { data: communities, mutate: mutateCommunities } = useSWR(
    stateCommunity ? null : 'my-communities',
    () => listMyCommunities(),
    staticCacheOptions,
  );

  const community = useMemo((): Community | null => {
    if (stateCommunity) return stateCommunity;
    if (!communities || !roomId) return null;
    const stateID = locationState?.communityID;
    if (stateID) return communities.items.find((c) => c.ID === stateID) ?? null;
    return communities.items.find((c) => c.roomID === roomId) ?? null;
  }, [communities, roomId, locationState, stateCommunity]);

  const communityID = community?.ID ?? null;

  // 誰かが参加すると参加案内のメッセージが流れてくるので、それを合図にメンバー一覧と
  // 人数のキャッシュを捨てる（開いている詳細パネルはその場で取り直す）。
  // 開いた直後に読み込んだ既存の案内では捨てない。
  const seenJoinNoticeRef = useRef<{ roomId?: string; id?: string }>({});
  useEffect(() => {
    if (!roomId) return;
    const seen = seenJoinNoticeRef.current;
    seenJoinNoticeRef.current = { roomId, id: latestJoinNotice };
    if (seen.roomId !== roomId || !latestJoinNotice || seen.id === latestJoinNotice || !communityID) return;
    void invalidateCommunityMembers(communityID);
    // 一覧画面の人数も古くなるので、共有キャッシュごと取り直す。
    void globalMutate('my-communities');
  }, [communityID, roomId, latestJoinNotice]);

  const { data: role } = useSWR(
    communityID ? ['community-role', communityID] : null,
    ([, cid]: [string, string]) => getMyRoleInCommunity(cid),
    stableCacheOptions,
  );
  const isOwner = role === 'owner';

  const [mentionPrefix, setMentionPrefix] = useState<string | null>(null);
  const { data: mentionCandidates } = useSWR(
    roomId && mentionPrefix !== null ? ['mention-candidates', roomId, mentionPrefix] : null,
    ([, rid, prefix]: [string, string, string]) => getMentionCandidates(rid, prefix),
    stableCacheOptions,
  );

  const handleLeave = async () => {
    if (!roomId || !currentUserID) return;
    const result = await AppSwal.fire({
      text: 'このコミュニティを退出しますか？',
      confirmButtonText: 'はい',
      cancelButtonText: 'いいえ',
      showCancelButton: true,
    });
    if (!result.isConfirmed) return;
    setLeaveError('');
    try {
      await leaveCommunity(roomId, currentUserID);
      // 退出でメンバーが減るので、メンバー一覧のキャッシュを捨てる。
      if (communityID) await invalidateCommunityMembers(communityID);
      void mutateCommunities();
      forgetDetail();
      navigate('/community', { replace: true });
    } catch (err) {
      setLeaveError(toUserMessage(err, '退出に失敗しました。'));
    }
  };

  useEffect(() => {
    if (error && error.includes('not a member of this room')) {
      if (detailStorageKey) sessionStorage.removeItem(detailStorageKey);
      navigate('/community', { replace: true });
    }
  }, [error, navigate, detailStorageKey]);

  const initialLastReadAtMs = initialLastReadAt ? new Date(initialLastReadAt).getTime() : null;
  const firstUnreadIndex = findFirstUnreadIndex(messages, initialLastReadAtMs, (m) => m.user.ID === currentUserID);

  return (
    <ThreadWorkspace parentRoomID={roomId ?? ""} writable={!room?.isMessagingDisabled}>
    <div className={styles.container}>
      <UserSidebar />

      <div className={styles.roomHeader}>
        <button
          onClick={() => {
            // 通知などから ?messageID=... 付きで開いた場合は、アプリ内に戻り先があれば元の画面へ戻す。
            // URL直開きなどで履歴が無い(location.key === 'default')ときは従来どおり一覧へ。
            if (aroundMessageId && location.key !== 'default') {
              navigate(-1);
              return;
            }
            navigate('/community');
          }}
        >
          <ChevronLeft />
        </button>
        <button
          onClick={() => openDetail()}
          className={styles.roomHeaderButton}
        >
          <CommunityAvatar name={community?.name || room?.name || '?'} src={community?.avatarURL} size={32} />
          <strong className={styles.roomTitle}>{community?.name || room?.name || '...'}</strong>
        </button>
        <ThreadListButton parentRoomID={roomId ?? ''} />
      </div>

      <div className={styles.messageListWrapper} ref={messageListWrapperRef}>
        <div className={styles.messageList} ref={messageListRef}>
          <div ref={topSentinelRef} className={styles.scrollSentinel} />
          {loadingOlder && (
            <p className={pageStyles.loadingText}>読み込み中...</p>
          )}
          {(error || sendError) && <p className={pageStyles.errorText}>{error || sendError}</p>}

          {messages.map((msg, index) => {
            const isMine = msg.user.ID === currentUserID;
            const prevMsg = index > 0 ? messages[index - 1] : null;
            const nextMsg = index + 1 < messages.length ? messages[index + 1] : null;
            const isFirstUnread = index === firstUnreadIndex;
            // 未読区切り線をまたぐところではまとまりを切る
            const isGroupStart = isFirstUnread || !isSameMessageGroup(prevMsg, msg);
            const isGroupEnd = index + 1 === firstUnreadIndex || !isSameMessageGroup(msg, nextMsg);

            return (
              <Fragment key={msg.ID}>
                <ChatDateSeparator
                  currentCreatedAt={msg.createdAt}
                  prevCreatedAt={prevMsg?.createdAt}
                />
                {isFirstUnread && <ChatUnreadSeparator ref={firstUnreadRef} />}
                {msg.isCommunityWelcome && (
                  <div className={pageStyles.joinNotice} data-message-id={msg.stampID ? undefined : msg.ID}>
                    <span>{msg.user.name}さんが参加しました</span>
                  </div>
                )}
                {(!msg.isCommunityWelcome || msg.stampID) && (
                  <ChatMessageBubble
                    msg={msg.isCommunityWelcome ? { ...msg, content: '' } : msg}
                    isMine={isMine}
                    canDelete={!msg.isCommunityWelcome && (isMine || isOwner)}
                    isEditing={editingId === msg.ID}
                    editContent={editContent}
                    onStartEdit={() => { setEditingId(msg.ID); setEditContent(msg.content); }}
                    onSaveEdit={() => handleSaveEdit(msg.ID, msg.mentions)}
                    onCancelEdit={() => setEditingId(null)}
                    onEditContentChange={setEditContent}
                    onDelete={() => handleDelete(msg.ID)}
                    onReply={msg.isCommunityWelcome ? undefined : () => setReplyTarget(msg)}
                    onReport={msg.isCommunityWelcome ? undefined : () => setReportingMessage(msg)}
                    onJumpToMessage={jumpToMessage}
                    reactionEmojis={reactionEmojis}
                    onToggleReaction={(emoji, reacted) => handleToggleReaction(msg.ID, emoji, reacted)}
                    isGroupStart={isGroupStart}
                    isGroupEnd={isGroupEnd}
                  />
                )}
              </Fragment>
            );
          })}
          <div ref={bottomSentinelRef} className={styles.scrollSentinel} />
          {loadingNewer && (
            <p className={pageStyles.loadingText}>読み込み中...</p>
          )}
          <div className={pageStyles.welcomeClearance} aria-hidden="true" />
          <div ref={bottomRef} />
        </div>

        <NewMessagesBadge count={newMessageCount} isAtBottom={isAtBottom} onClick={scrollToLatest} />
        {showJoinGreeting ? (
          <div className={pageStyles.welcomeOverlay} ref={welcomeOverlayRef}>
            <CommunityWelcomeSuggestions
              key="join"
              icon="👋"
              heading={`${community?.name || room?.name || 'コミュニティ'}へようこそ！`}
              hint="スタンプであいさつしましょう"
              stamps={joinGreeting}
              onSend={sendJoinGreeting}
              onSkip={skipJoinGreeting}
            />
          </div>
        ) : greeting && (
          <div className={pageStyles.welcomeOverlay} ref={welcomeOverlayRef}>
            <CommunityWelcomeSuggestions
              key={greeting.welcomeMessageID}
              icon="🎉"
              heading={`${greeting.joinedUserName}さんが参加しました！`}
              hint="スタンプで歓迎しましょう"
              stamps={greeting.stamps}
              onSend={(stampID) => sendGreeting(greeting.welcomeMessageID, stampID)}
              onSkip={skipGreeting}
            />
          </div>
        )}
      </div>

      <ChatInput
        onCreateThread={threadActions.create}
        value={content}
        onChange={setContent}
        onSubmit={handleSend}
        onFileSelect={setSelectedFiles}
        videoDraft={videoDraft}
        selectedFiles={selectedFiles}
        disabled={sending}
        replyTarget={replyTarget}
        onCancelReply={() => setReplyTarget(null)}
        stampOptions={stampOptions}
        onSendStamp={handleSendStamp}
        mentionCandidates={mentionCandidates ?? []}
        onMentionSelect={addPendingMention}
        onMentionQueryChange={setMentionPrefix}
      />

      {showDetail && community && (
        <CommunityDetailPanel
          community={community}
          isOwner={isOwner}
          leaveError={leaveError}
          onClose={() => { closeDetail(); setLeaveError(''); }}
          onLeave={handleLeave}
          onReport={() => { closeDetail(); setLeaveError(''); setIsReportOpen(true); }}
        />
      )}
      {community && (
        <ReportModal
          isOpen={isReportOpen}
          onClose={() => setIsReportOpen(false)}
          targetType="COMMUNITY"
          targetID={community.ID}
        />
      )}
      {reportingMessage && (
        <ReportModal
          isOpen
          onClose={() => setReportingMessage(null)}
          targetType="MESSAGE"
          targetID={reportingMessage.ID}
          postContent={reportingMessage.content}
        />
      )}
    </div>
    </ThreadWorkspace>
  );
};
