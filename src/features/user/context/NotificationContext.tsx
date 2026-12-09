import { COMMUNITY_INVITATION_ACCEPTED_TYPE, COMMUNITY_INVITATION_TYPE, refreshInvitationCaches } from '../lib/communityInvitationLinks';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from './useAuth';
import { NotificationContext } from './notificationContextValue';
import { useToast } from '../../../context/useToast';
import { getMyTermsConsentStatus, type TermsOfService } from '../api/terms';
import { emitRoomChanged, type RoomChangedEvent } from '../hooks/useUnreadSubscription';
import { applyCourseChatStatus, refreshCourseChatStatus } from '../hooks/useCourseChatEnabled';
import { applyTimetableStatus, refreshTimetableStatus } from '../hooks/useTimetableEnabled';
import { courseQuestionBoxLink, isAddendumNotification, isMessageJumpNotification, replyNotificationLink } from '../lib/notificationLinks';
import { getUnreadNotificationCount, issueNotificationStreamTicket } from '../api/notification';

import { SSE_URL, refreshUserAccessToken } from '../../../lib/graphql';
import { USER_ID_KEY, USER_TOKEN_KEY } from '../../../lib/authStorage';
import { isDesktop, notifyDesktop } from '../../../lib/desktop';

type SSENotificationPayload = {
  id: string;
  type: string;
  message: string;
  createdAt: string;
  actorID?: string;
  targetType?: string;
  targetID?: string;
  // message_reply のときだけ載る追加フィールド（遷移先の組み立て用）
  roomID?: string;
  roomType?: string;
  // 追記の通知（question_addendum / answer_addendum）だけに載る。開く質問の手がかり。
  questionID?: string;
};

export const NotificationProvider = ({ children }: { children: ReactNode }) => {
  const { token } = useAuth();
  const { addToast } = useToast();
  const [unreadCount, setUnreadCount] = useState(0);
  const [lastSseAt, setLastSseAt] = useState(0);
  const [pendingTerms, setPendingTerms] = useState<TermsOfService | null>(null);
  const [consentChecking, setConsentChecking] = useState(false);
  const addToastRef = useRef(addToast);
  // 最後に受け取った SSE イベントの番号。つなぎ直すときに ?lastEventId= で渡すと、
  // サーバーが切れていた間のイベント（直近 100 件・10 分）を送り直してくれる。
  // ブラウザも Last-Event-ID を覚えるが、それは同じ EventSource の中だけで、
  // チケットを取り直して張り直す新しい EventSource には引き継がれない。
  // 接続の effect はトークンが更新されるたびに張り直されるので、effect の外（ref）に持つ。
  // 別の人がログインしたら番号を捨てる（番号は利用者ごとに数えている）。
  const lastEventRef = useRef<{ userId: string | null; id: number }>({ userId: null, id: -1 });

  useEffect(() => {
    addToastRef.current = addToast;
  }, [addToast]);

  // ベルの未読数はサーバから配られない（サーバは「変わった」という事実だけを送る）。
  // 必要になったこちらが myUnreadNotificationCount を取りに行く。room_changed で
  // ルームの未読数を配るのをやめたのと同じ方針で、数字の出どころを1つに保つ。
  //
  // 失敗したら今の数字を据え置く（0 に落とさない）。サーバが 0 を送っていた頃は
  // 「DB が不調なときほどベルが静か」になっていたので、取れないときは黙って
  // 古い数字のままにして、次のきっかけで取り直す。
  const refreshUnreadCount = useCallback(() => {
    getUnreadNotificationCount()
      .then(setUnreadCount)
      .catch(() => {});
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => {
      if (!token) {
        setUnreadCount(0);
        setPendingTerms(null);
        return;
      }
      refreshUnreadCount();
      setConsentChecking(true);
      getMyTermsConsentStatus()
        .then((status) => {
          setPendingTerms(!status.isConsented && status.currentTerms ? status.currentTerms : null);
        })
        .catch(() => {})
        .finally(() => setConsentChecking(false));
    });
  }, [token, refreshUnreadCount]);

  const clearPendingTerms = useCallback(() => setPendingTerms(null), []);
  const resetUnread = useCallback(() => setUnreadCount(0), []);
  const decrementUnread = useCallback(() => setUnreadCount((c) => Math.max(0, c - 1)), []);

  useEffect(() => {
    if (!token) return;

    // --- 堅牢な SSE 接続管理 ---
    // ネイティブ EventSource は 401/429 など 2xx 以外の応答を受けると readyState=CLOSED で
    // 永久停止し、自動再接続しない。さらに再接続時は古い（期限切れの）アクセストークンを使うため
    // 「切断 → 期限切れトークンで再接続 → 401 → 永久停止」に陥る。
    // そこで自前で接続ライフサイクルを管理し、再接続前に必ずトークンをリフレッシュする。
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let hiddenCloseTimer: ReturnType<typeof setTimeout> | null = null;
    let retryCount = 0;
    let stopped = false; // cleanup 後に再接続コールバックが走るのを防ぐ

    const MAX_BACKOFF = 30_000;
    const HIDDEN_GRACE = 60_000; // タブが hidden のままこの時間を超えたら接続を畳む

    const clearReconnectTimer = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const closeES = () => {
      if (es) {
        es.close();
        es = null;
      }
    };

    const refreshConsent = () => {
      getMyTermsConsentStatus()
        .then((status) => {
          setPendingTerms(!status.isConsented && status.currentTerms ? status.currentTerms : null);
        })
        .catch(() => {});
    };

    // 初回接続は [token] useEffect 側がすでに consent を確認済みなのでスキップする
    let isFirstConnect = true;

    const owner = localStorage.getItem(USER_ID_KEY);
    if (lastEventRef.current.userId !== owner) lastEventRef.current = { userId: owner, id: -1 };
    // 番号が付くのは利用者ごとのイベント（notification・room_changed）だけ。
    const rememberEventId = (e: MessageEvent) => {
      const n = Number(e.lastEventId);
      if (Number.isInteger(n) && n > lastEventRef.current.id) lastEventRef.current.id = n;
    };

    // 接続は「チケットを1枚もらう → それを付けて EventSource を張る」の2段階。
    //
    // 以前はアクセストークンをそのまま ?token= に載せていたが、URL はアクセスログ・
    // プロキシ・監視基盤に残るため、拾われると有効期限まで使い回せてしまっていた。
    // チケットは1回使ったら無効・30秒で失効するので、URL に残っても再利用できない。
    //
    // チケットは使い捨てなので、**接続のたびに必ず取り直す**（再接続でも同じ）。
    // 取得は非同期なので、await の前後で stopped を見直してから副作用を起こすこと
    // （cleanup 後に張られたゾンビ接続を防ぐ）。
    const connect = async () => {
      if (stopped) return;
      clearReconnectTimer();
      closeES(); // 再接続の直前に必ず古い接続を閉じてゾンビ接続を防ぐ

      // 常に localStorage の最新トークンで発行する（リフレッシュ後の新トークンを確実に使う）
      const current = localStorage.getItem(USER_TOKEN_KEY);
      if (!current) return;

      let ticket: string;
      try {
        ticket = await issueNotificationStreamTicket();
      } catch (err) {
        // トークンが切れている等で発行に失敗した場合。scheduleReconnect は再接続前に
        // アクセストークンをリフレッシュするので、そのまま任せれば復帰できる。
        console.warn('[SSE] failed to issue stream ticket, scheduling reconnect', err);
        scheduleReconnect();
        return;
      }
      if (stopped) return; // 発行を待っている間に cleanup された

      const lastEventId = lastEventRef.current.id;
      const resume = lastEventId >= 0 ? `&lastEventId=${lastEventId}` : '';
      const source = new EventSource(`${SSE_URL}?ticket=${encodeURIComponent(ticket)}${resume}`);
      es = source;

      source.addEventListener('connected', () => {
        console.log('[SSE] connected');
        retryCount = 0; // 正常接続でバックオフをリセット
        if (isFirstConnect) {
          // 初回接続は [token] useEffect 側が consent も未読数も取得済み
          isFirstConnect = false;
          return;
        }
        // 再接続。切れている間に増減したぶんをここで取り直す
        // （サーバは接続時に未読数を送らない。数えられなかった時に 0 を送る＝嘘をつく
        //  作りだったのをやめ、取得はクライアントの責任に寄せた）。
        refreshUnreadCount();
        refreshConsent();
        refreshCourseChatStatus();
        refreshTimetableStatus();
      });

      // 通知の状態が変わった、という事実だけが届く（数字は載らない）。
      // 送られてくるのは主に「自分の別のタブ・別の端末で既読にした」とき。
      source.addEventListener('notifications_changed', () => {
        retryCount = 0;
        refreshUnreadCount();
      });

      source.addEventListener('terms_updated', refreshConsent);

      // 招待が届いた・取り消された・自分の招待に返事があった。中身は載らないので、
      // 開いている招待の一覧に取り直させる。
      source.addEventListener('community_invitations_changed', (e: MessageEvent) => {
        rememberEventId(e);
        void refreshInvitationCaches();
      });

      source.addEventListener('course_chat_status', (e: MessageEvent) => {
        try {
          const { enabled } = JSON.parse(e.data as string) as { enabled?: unknown };
          if (typeof enabled === 'boolean') applyCourseChatStatus(enabled);
        } catch {
          // ignore malformed event
        }
      });

      source.addEventListener('timetable_status', (e: MessageEvent) => {
        try {
          const { enabled } = JSON.parse(e.data as string) as { enabled?: unknown };
          if (typeof enabled === 'boolean') applyTimetableStatus(enabled);
        } catch {
          // ignore malformed event
        }
      });

      // room_changed は「このルームが更新された」という事実だけを運ぶ（未読数は載らない）。
      // 旧 unread_room は購読しない: サーバはもう送らないし、仮に古いサーバへ繋いでも
      // unreadCount だけを頼りにした更新は今の一覧の作りと噛み合わない。
      source.addEventListener('room_changed', (e: MessageEvent) => {
        rememberEventId(e);
        try {
          emitRoomChanged(JSON.parse(e.data as string) as RoomChangedEvent);
        } catch {
          // ignore malformed event
        }
      });

      source.addEventListener('notification', (e: MessageEvent) => {
        rememberEventId(e);
        console.log('[SSE] notification raw data:', e.data);
        try {
          const payload = JSON.parse(e.data as string) as SSENotificationPayload & { replayed?: boolean };
          console.log('[SSE] notification parsed:', payload);
          if (payload.replayed) {
            console.log('[SSE] skipping replayed notification');
            return;
          }
          setUnreadCount((c) => c + 1);
          setLastSseAt(Date.now());
          if (payload.type === COMMUNITY_INVITATION_TYPE || payload.type === COMMUNITY_INVITATION_ACCEPTED_TYPE) {
            void refreshInvitationCaches();
          }
          let link = `/notifications/${payload.id}`;
          if (payload.type === 'announcement' && payload.targetID) {
            link = `/announcements/${payload.targetID}`;
          } else if (payload.type === 'dm' && payload.targetType === 'room' && payload.targetID) {
            // DM は通知詳細をスキップして個別 DM ルームへ直行（通知一覧のタップ挙動と揃える）
            link = `/dm/${payload.targetID}`;
          } else if (isAddendumNotification(payload.type) && payload.roomID) {
            // 追記の通知は授業の質問箱の、その質問を開く
            link = courseQuestionBoxLink(payload.roomID, payload.questionID);
          } else if (isMessageJumpNotification(payload.type)) {
            // 返信・チャットのメンション通知はルームを開いて該当メッセージまでジャンプする
            link = replyNotificationLink(payload.roomType, payload.roomID, payload.targetID) ?? link;
          }
          console.log('[SSE] calling addToast:', payload.message, link);
          addToastRef.current(payload.message, 'info', 4000, link);
          notifyDesktop({ title: 'Senshu-Universe', body: payload.message, link });
        } catch (err) {
          console.error('[SSE] failed to parse notification:', err, e.data);
        }
      });

      source.onerror = () => {
        // ネットワーク瞬断（CONNECTING=再接続中）はブラウザに任せ、CLOSED のときだけ自前で復旧する
        if (source.readyState === EventSource.CLOSED) {
          console.warn('[SSE] connection closed, scheduling reconnect');
          scheduleReconnect();
        }
      };
    };

    const scheduleReconnect = () => {
      if (stopped) return;
      closeES();
      clearReconnectTimer();
      // hidden 中は復帰時（visibilitychange）に即再接続するので、無駄なリトライを走らせない
      if (document.visibilityState === 'hidden' && !isDesktop()) return;

      const backoff = Math.min(1000 * 2 ** retryCount, MAX_BACKOFF);
      retryCount += 1;
      reconnectTimer = setTimeout(async () => {
        if (stopped) return;
        // 再接続の前に必ずアクセストークンを更新してから張り直す
        await refreshUserAccessToken();
        if (stopped) return;
        void connect();
      }, backoff);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        // 復帰時：hidden 猶予タイマーを止め、切れていれば即再接続（バックオフ待ちをスキップ）
        if (hiddenCloseTimer) {
          clearTimeout(hiddenCloseTimer);
          hiddenCloseTimer = null;
        }
        if (!es || es.readyState === EventSource.CLOSED) {
          retryCount = 0;
          clearReconnectTimer();
          reconnectTimer = setTimeout(async () => {
            if (stopped) return;
            await refreshUserAccessToken();
            if (stopped) return;
            void connect();
          }, 0);
        }
      } else {
        // デスクトップは閉じても常駐するため、非表示でも通知を受け取り続ける。
        if (isDesktop()) return;
        // hidden：一定時間そのままならサーバースロット解放のため接続を畳む
        if (hiddenCloseTimer) clearTimeout(hiddenCloseTimer);
        hiddenCloseTimer = setTimeout(() => {
          closeES();
          clearReconnectTimer();
        }, HIDDEN_GRACE);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    void connect();

    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      clearReconnectTimer();
      if (hiddenCloseTimer) clearTimeout(hiddenCloseTimer);
      closeES();
    };
  }, [token, refreshUnreadCount]);

  return (
    <NotificationContext.Provider value={{ unreadCount, lastSseAt, pendingTerms, consentChecking, clearPendingTerms, resetUnread, decrementUnread }}>
      {children}
    </NotificationContext.Provider>
  );
};
