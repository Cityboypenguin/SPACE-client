import React, { useState } from 'react';
import { createReport } from '../../api/report';
import { useToast } from '../../../../context/useToast';
import { toUserMessage } from '../../../../lib/errorMessages';
import { Modal } from '../../../../components/molecules/Modal';
import styles from './ReportModal.module.css';

const targetLabels = {
  POST: '投稿',
  USER: 'ユーザー',
  COMMUNITY: 'コミュニティ',
  MESSAGE: 'メッセージ',
  QUESTION: '質問',
  ANSWER: '回答',
  POLL: '投票',
  THREAD: 'スレッド',
};

interface ReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetType: keyof typeof targetLabels;
  targetID: string;
  postContent?: string;
  // submit は通報を送る処理。省くと利用者として送る（管理画面は管理者として送る処理を渡す）。
  submit?: (input: { targetID: string; targetType: keyof typeof targetLabels; reason: string; customReason: string | null }) => Promise<unknown>;
}

export const ReportModal: React.FC<ReportModalProps> = ({ isOpen, onClose, targetType, targetID, postContent, submit = createReport }) => {
  const [reason, setReason] = useState('SPAM');
  const [customReason, setCustomReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const { addToast } = useToast();

  if (!isOpen) return null;

  const title = `${targetLabels[targetType]}を通報する`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await submit({
        targetID,
        targetType,
        reason,
        customReason: customReason.trim() || null,
      });
      addToast('通報が送信されました', 'success');
      onClose();
    } catch (err) {
      addToast(toUserMessage(err, '通報の送信に失敗しました。時間をおいてから再度お試しください。'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal onClose={onClose} overlayClassName={styles.overlay} className={styles.modal}>
      <form onSubmit={handleSubmit}>
        <h2 className={styles.title}>{title}</h2>

        {postContent && (
          <div className={styles.postPreview}>
            <span className={styles.postPreviewLabel}>{targetType === 'POST' ? '対象の投稿内容:' : `対象の${targetLabels[targetType]}:`}</span>
            {postContent}
          </div>
        )}

        <div className={styles.formGroup}>
          <label className={styles.label}>通報理由</label>
          <select
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={styles.selectInput}
          >
            <option value="SPAM">スパム / 宣伝目的</option>
            <option value="HARASSMENT">嫌がらせ / 誹謗中傷</option>
            <option value="INAPPROPRIATE">不適切なコンテンツ</option>
            <option value="COMMUNITY_VIOLATION">コミュニティガイドライン違反</option>
            <option value="OTHER">その他</option>
          </select>
        </div>

        <div className={styles.formGroup}>
          <label className={styles.label}>詳細説明（任意）</label>
          <textarea
            value={customReason}
            onChange={(e) => setCustomReason(e.target.value)}
            placeholder="詳しい問題の状況を入力してください"
            className={`${styles.textarea} ${styles.detailTextarea}`}
          />
        </div>

        <div className={styles.buttonGroup}>
          <button type="button" onClick={onClose} className={styles.cancelButton} disabled={submitting}>
            キャンセル
          </button>
          <button type="submit" className={styles.submitButton} disabled={submitting}>
            {submitting ? '送信中...' : '通報する'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
