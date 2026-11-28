import { Outlet } from 'react-router-dom';
import { UserSidebar } from '../components/organisms/UserSidebar';
import { useTimetableEnabled } from '../hooks/useTimetableEnabled';
import styles from './TimetableAvailabilityPage.module.css';

export const TimetableAvailabilityGate = () => {
  const { status, retry } = useTimetableEnabled();

  if (status === 'enabled') return <Outlet />;

  const unavailable = status === 'disabled';
  return (
    <div>
      <UserSidebar />
      <main className={styles.main}>
        <section className={styles.message} role="status" aria-live="polite">
          <h1 className={styles.title}>
            {unavailable ? '授業内チャット機能は一時停止中です' : status === 'error' ? '授業内チャットの状態を確認できません' : '授業内チャットの状態を確認中...'}
          </h1>
          <p>
            {unavailable ? (
                <>現在、授業内チャット機能は一時停止しています。<br />再開までしばらくお待ちください。</>
            ) : status === 'error' ? (
                <>状態を確認できないため、授業内チャットは利用できません。<br />時間をおいて再度お試しください。</>
            ) : (
                '利用可能かどうかを確認しています。'
            )}
          </p>
          {status === 'error' && (
            <button type="button" className={styles.retryButton} onClick={retry}>
              再試行
            </button>
          )}
        </section>
      </main>
    </div>
  );
};