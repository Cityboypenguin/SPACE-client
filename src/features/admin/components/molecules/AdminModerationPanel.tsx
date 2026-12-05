import { useEffect, useState } from 'react';
import { getModerationStatus, setModerationEnabled, type ModerationMediaKind, type ModerationStatus } from '../../api/moderation';
import { toUserMessage } from '../../../../lib/errorMessages';
import { AppSwal } from '../../../../lib/swal';
import styles from '../../styles/AdminShared.module.css';

const kindLabel: Record<ModerationMediaKind, string> = { VIDEO: '動画', IMAGE: '画像' };

const formatDateTime = (s: string) =>
  new Date(s).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// serviceText は判定サービス（moderator）の様子。
const serviceText = (st: ModerationStatus) => {
  if (!st.configured) return '判定サービスがサーバーに設定されていません。スイッチを入れても判定しません。';
  if (!st.reachable) return '判定サービスに届きません。届くようになると、止まっていた間の分から判定します。';
  return `判定サービスは動いています（モデルの版 ${st.modelVersion}）。`;
};

// AdminModerationPanel は AI による判定を、動画・画像ごとに動かす・止める。
// 今は判定して記録するだけで、利用者の見え方は変わらない。
export const AdminModerationPanel = () => {
  const [status, setStatus] = useState<ModerationStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<ModerationMediaKind | null>(null);

  useEffect(() => {
    getModerationStatus()
      .then(setStatus)
      .catch((err) => setError(toUserMessage(err, '判定の様子を読み込めませんでした。')));
  }, []);

  const toggle = async (kind: ModerationMediaKind, enabled: boolean) => {
    const label = kindLabel[kind];
    const res = await AppSwal.fire({
      text: enabled
        ? `${label}の AI による判定を動かします。止めていた間に上がった${label}も、新しい順に判定します。よろしいですか？`
        : `${label}の AI による判定を止めます。判定中の1件が終わったところで止まります。よろしいですか？`,
      confirmButtonText: enabled ? '動かす' : '止める',
      cancelButtonText: 'やめる',
      showCancelButton: true,
    });
    if (!res.isConfirmed) return;
    setBusy(kind);
    try {
      setStatus(await setModerationEnabled(kind, enabled));
      setError('');
    } catch (err) {
      setError(toUserMessage(err, '切り替えられませんでした。'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>AI による判定（試験中）</h2>
      <p className={styles.helpText}>
        上がった画像・動画を AI が判定し、結果を記録します。今は記録するだけで、通知・公開の停止はしません。
        投稿からおよそ1分以内（動画は作り直しが終わってから）に判定します。
      </p>
      {error && <p className={styles.formError} role="alert">{error}</p>}
      {status && (
        <>
          <p className={status.configured && status.reachable ? styles.helpText : styles.formError} role="status">
            {serviceText(status)}
          </p>
          <table className={styles.infoTable}>
            <tbody>
              {status.kinds.map((k) => (
                <tr key={k.kind}>
                  <th>{kindLabel[k.kind]}</th>
                  <td>
                    <strong>{k.enabled ? '稼働中' : '停止中'}</strong>
                    {k.enabled && !k.ready && (
                      <span className={styles.errorText}>
                        （{status.configured ? 'このサーバーでは動画のコマを抜けないため判定していません' : '判定サービスが無いため判定していません'}）
                      </span>
                    )}
                    <div className={styles.cellMuted}>
                      直近24時間 {k.scannedLast24h.toLocaleString()} 件
                      {k.lastScannedAt && ` ・ 最後の判定 ${formatDateTime(k.lastScannedAt)}`}
                      {k.gaveUp > 0 && ` ・ 判定できなかったもの ${k.gaveUp.toLocaleString()} 件`}
                    </div>
                  </td>
                  <td>
                    <button
                      type="button"
                      className={k.enabled ? styles.dangerButton : styles.primaryButton}
                      onClick={() => void toggle(k.kind, !k.enabled)}
                      disabled={busy !== null}
                    >
                      {k.enabled ? '止める' : '動かす'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
};
