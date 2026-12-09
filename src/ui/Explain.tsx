import type { Verdict } from '../core/grade';
import type { Question } from '../core/types';
import { Badge } from './common';

export const VERDICT_LABEL: Record<Verdict, string> = {
  correct: 'Chính xác',
  wrong: 'Chưa đúng',
  blank: 'Bỏ trống',
  manual: 'Cần tự đối chiếu',
};

export function VerdictBadge({ v }: { v: Verdict }) {
  const tone = v === 'correct' ? 'good' : v === 'wrong' ? 'bad' : v === 'blank' ? 'neutral' : 'warn';
  return (
    <Badge tone={tone} icon={v === 'correct' ? 'check' : v === 'manual' || v === 'wrong' ? 'alert' : undefined}>
      {VERDICT_LABEL[v]}
    </Badge>
  );
}

/** Đáp án chuẩn (nguyên văn), giải thích và trích dẫn. Chỉ được hiển thị sau khi chấm. */
export function Explain({ q, verdict, note }: { q: Question; verdict: Verdict; note?: React.ReactNode }) {
  return (
    <div className={`explain v-${verdict}`} data-testid="explain" data-verdict={verdict}>
      <div className="explain-head">
        <VerdictBadge v={verdict} />
        {verdict === 'manual' && !q.gradable && <span className="muted small">Hệ thống chưa chấm tự động được câu này, không tính là sai.</span>}
        {note}
      </div>
      <dl>
        <dt>Đáp án chuẩn (nguyên văn)</dt>
        <dd className="pre answer">{q.answerRaw || '(trống)'}</dd>
        <dt>Giải thích</dt>
        <dd className="pre">{q.explanation || <span className="muted">(không có)</span>}</dd>
        <dt>Trích dẫn tài liệu</dt>
        <dd className="pre">{q.citation || <span className="muted">(không có)</span>}</dd>
      </dl>
    </div>
  );
}
