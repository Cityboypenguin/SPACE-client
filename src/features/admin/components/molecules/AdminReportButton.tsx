import { useState, type MouseEvent } from 'react';
import { ReportModal } from '../../../user/components/organisms/ReportModal';
import { adminCreateReport, type AdminReportTargetType } from '../../api/report';

type Props = {
  targetType: AdminReportTargetType;
  targetID: string;
  // モーダルに出す対象の内容（本文など）。
  preview?: string;
  className?: string;
  style?: React.CSSProperties;
  // 通報を送れたあとに呼ぶ（件数の表示を増やすなど）。
  onReported?: () => void;
};

// 管理者として通報するボタン。通報は利用者の通報と同じ一覧に「管理者の通報」として入り、
// 通報のお知らせメールも同じ宛先に届く。
//
// 投稿のカードなど、押すと詳細へ移る要素の中にも置くので、ボタンとモーダルの
// クリックは外へ伝えない。
export const AdminReportButton = ({ targetType, targetID, preview, className, style, onReported }: Props) => {
  const [open, setOpen] = useState(false);
  const stop = (e: MouseEvent) => e.stopPropagation();

  return (
    <span onClick={stop} style={{ display: 'contents' }}>
      <button type="button" className={className} style={style} onClick={() => setOpen(true)}>
        通報
      </button>
      {open && (
        <ReportModal
          isOpen
          onClose={() => setOpen(false)}
          targetType={targetType}
          targetID={targetID}
          postContent={preview}
          submit={async (input) => {
            const res = await adminCreateReport(input);
            onReported?.();
            return res;
          }}
        />
      )}
    </span>
  );
};
