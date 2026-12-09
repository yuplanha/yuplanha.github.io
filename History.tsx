import { Badge, Empty } from './common';
import { Attempt, fmtDuration } from '../core/exam';

export function History({
  attempts,
  bankName,
  onOpen,
  onDiscard,
  onRedo,
  embedded,
}: {
  attempts: Attempt[];
  bankName?: string;
  onOpen: (a: Attempt) => void;
  onDiscard: (a: Attempt) => void;
  onRedo?: (a: Attempt) => void;
  embedded?: boolean;
}) {
  return (
    <div className={embedded ? 'history-embedded' : 'page'}>
      {!embedded && (
        <section className="hero">
          <div>
            <p className="eyebrow">Lịch sử</p>
            <h1>Lịch sử bài thi</h1>
            <p className="muted lead">{bankName ? `Các lần làm bài với ngân hàng "${bankName}".` : 'Chưa có ngân hàng câu hỏi.'}</p>
          </div>
        </section>
      )}
      {attempts.length === 0 ? (
        <Empty title="Chưa có bài làm nào" icon="clock">
          Hãy tạo đề hoặc luyện tập, kết quả sẽ được lưu ở đây.
        </Empty>
      ) : (
        <ul className="bank-list" data-testid="history-list">
          {attempts.map((a) => (
            <li key={a.id} data-attempt={a.id}>
              <div>
                <strong>
                  {a.mode === 'exam' ? 'Thi thử' : 'Luyện tập'} · {a.slots.length} câu
                </strong>
                <span className="muted small">
                  {new Date(a.startedAt).toLocaleString('vi-VN')}
                  {a.summary && ` · ${a.summary.correct}/${a.summary.graded} đúng (${Math.round(a.summary.pct)}%) · ${a.summary.score10.toFixed(1)}/10 · ${fmtDuration(a.summary.durationSec)}`}
                </span>
              </div>
              <div className="row-end">
                {a.status === 'in-progress' ? <Badge tone="warn">Đang làm dở</Badge> : a.autoSubmitted ? <Badge tone="info">Hết giờ</Badge> : <Badge tone="good">Đã nộp</Badge>}
                <button className="btn small" onClick={() => onOpen(a)} data-act="open">
                  {a.status === 'in-progress' ? 'Tiếp tục' : 'Xem kết quả'}
                </button>
                {onRedo && a.status === 'submitted' && (
                  <button className="btn small" onClick={() => onRedo(a)} data-act="redo" title="Làm lại đúng các câu của bài này, trình tự mới">
                    Làm lại đề này
                  </button>
                )}
                <button className="btn small danger-outline" onClick={() => onDiscard(a)} data-act="discard">
                  Xóa
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
