import { useMemo, useState } from 'react';
import { AnswerInput } from './AnswerInput';
import { Badge } from './common';
import { Explain, VerdictBadge } from './Explain';
import { Icon } from './icons';
import { Attempt, fmtDuration, Group, ProgressMap, summarize, verdictOf } from '../core/exam';
import { Override, Verdict } from '../core/grade';
import { Question, TYPE_LABELS } from '../core/types';

type Filter = 'all' | Verdict;

function StackBars({ rows }: { rows: { label: string; g: Group }[] }) {
  return (
    <ul className="stack-list">
      {rows.map(({ label, g }) => {
        const pct = g.total ? Math.round((g.correct / g.total) * 100) : 0;
        return (
          <li key={label} data-label={label}>
            <div className="stack-head">
              <span>{label}</span>
              <span className="muted small">
                {g.correct}/{g.total} · <strong>{pct}%</strong>
              </span>
            </div>
            <div className="stack" role="img" aria-label={`${label}: ${g.correct} đúng, ${g.wrong} sai, ${g.blank} bỏ trống`}>
              <span className="s-ok" style={{ width: `${(g.correct / g.total) * 100}%` }} />
              <span className="s-bad" style={{ width: `${(g.wrong / g.total) * 100}%` }} />
              <span className="s-blank" style={{ width: `${(g.blank / g.total) * 100}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ResultView({
  attempt,
  questions,
  progress,
  onFavorite,
  onToggleReview,
  onOverride,
  onRetryWrong,
  onNew,
  onHome,
}: {
  attempt: Attempt;
  questions: Question[];
  progress: ProgressMap;
  onFavorite: (q: Question) => void;
  onToggleReview: (q: Question) => void;
  onOverride: (slot: number, v: Override | null) => void;
  onRetryWrong: () => void;
  onNew: () => void;
  onHome: () => void;
}) {
  const qmap = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const s = useMemo(() => summarize(attempt, qmap), [attempt, qmap]);
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<Set<number>>(new Set());

  const rows = attempt.slots
    .map((slot, i) => ({ slot, i, q: qmap.get(slot.qid) }))
    .filter((r): r is { slot: typeof r.slot; i: number; q: Question } => !!r.q)
    .map((r) => ({ ...r, v: verdictOf(r.q, attempt, r.i) }));
  const counts: Record<Filter, number> = { all: rows.length, correct: 0, wrong: 0, blank: 0, manual: 0 };
  for (const r of rows) counts[r.v]++;
  const shown = rows.filter((r) => filter === 'all' || r.v === filter);
  const limit = attempt.timeLimitSec;
  const toggle = (i: number) =>
    setOpen((o) => {
      const n = new Set(o);
      n.has(i) ? n.delete(i) : n.add(i);
      return n;
    });

  const topicRows = Object.entries(s.byTopic).map(([label, g]) => ({ label, g })).sort((a, b) => b.g.total - a.g.total);
  const typeRows = Object.entries(s.byType).map(([label, g]) => ({ label: TYPE_LABELS[label as keyof typeof TYPE_LABELS] ?? label, g }));
  const good = s.pct >= 50;

  return (
    <div className="page" data-testid="result">
      <section className="hero">
        <div>
          <p className="eyebrow">{attempt.mode === 'exam' ? 'Kết quả thi thử' : 'Kết quả luyện tập'}</p>
          <h1>
            {s.graded === 0 ? 'Chưa có câu nào được chấm' : good ? 'Làm tốt lắm!' : 'Cần ôn thêm một chút'}
          </h1>
          <p className="muted lead">
            {attempt.bankName} · {new Date(attempt.finishedAt ?? attempt.startedAt).toLocaleString('vi-VN')}
            {attempt.autoSubmitted && ' · Hết giờ, hệ thống đã tự nộp bài.'}
          </p>
        </div>
        <div className="hero-actions">
          {s.wrong > 0 && (
            <button className="btn primary" onClick={onRetryWrong} data-testid="retry-wrong">
              <Icon name="refresh" size={16} /> Làm lại {s.wrong} câu sai
            </button>
          )}
          <button className="btn" onClick={onNew}>
            <Icon name="filePlus" size={16} /> Tạo đề mới
          </button>
          <button className="btn" onClick={onHome}>
            Về tổng quan
          </button>
        </div>
      </section>

      <div className="stat-grid" data-testid="result-stats">
        <div className="stat">
          <span className="stat-num" data-testid="r-total">{s.total}</span>
          <span className="stat-label">tổng số câu</span>
        </div>
        <div className="stat good">
          <span className="stat-num" data-testid="r-correct">{s.correct}</span>
          <span className="stat-label">trả lời đúng</span>
        </div>
        <div className="stat bad">
          <span className="stat-num" data-testid="r-wrong">{s.wrong}</span>
          <span className="stat-label">trả lời sai</span>
        </div>
        <div className="stat">
          <span className="stat-num" data-testid="r-blank">{s.blank}</span>
          <span className="stat-label">bỏ trống</span>
        </div>
        <div className="stat">
          <span className="stat-num" data-testid="r-pct">{Math.round(s.pct)}%</span>
          <span className="stat-label">tỷ lệ chính xác</span>
        </div>
        <div className="stat">
          <span className="stat-num" data-testid="r-score">
            {s.score10.toFixed(2).replace(/\.?0+$/, '')}
            <small> / 10</small>
          </span>
          <span className="stat-label">tổng điểm</span>
        </div>
        <div className="stat">
          <span className="stat-num" data-testid="r-time">{fmtDuration(s.durationSec)}</span>
          <span className="stat-label">thời gian làm bài{limit ? ` (giới hạn ${fmtDuration(limit)})` : ''}</span>
        </div>
      </div>

      {s.manual > 0 && (
        <div className="callout warn" data-testid="manual-note">
          <Icon name="alert" />
          <div>
            <strong>{s.manual} câu cần bạn tự đối chiếu.</strong> Hệ thống chưa chấm tự động được các câu này nên không tính là sai và không tính vào điểm. Mở từng câu ở phần chữa đề để so với đáp án và chọn kết quả.
          </div>
        </div>
      )}

      <div className="two-col">
        <section className="panel">
          <h3>Kết quả theo chủ đề</h3>
          <StackBars rows={topicRows} />
          <p className="legend-inline">
            <i className="s-ok" /> Đúng <i className="s-bad" /> Sai <i className="s-blank" /> Bỏ trống
          </p>
        </section>
        <section className="panel">
          <h3>Kết quả theo dạng câu hỏi</h3>
          <StackBars rows={typeRows} />
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h3>Chữa đề</h3>
          <div className="seg" role="group" aria-label="Lọc câu">
            {(
              [
                ['all', 'Tất cả'],
                ['correct', 'Đúng'],
                ['wrong', 'Sai'],
                ['blank', 'Bỏ trống'],
                ['manual', 'Cần đối chiếu'],
              ] as [Filter, string][]
            )
              .filter(([k]) => k === 'all' || counts[k] > 0)
              .map(([k, label]) => (
                <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)} data-filter={k}>
                  {label} ({counts[k]})
                </button>
              ))}
          </div>
        </div>
        <ul className="qlist" data-testid="review-list">
          {shown.map(({ q, i, v }) => {
            const isOpen = open.has(i);
            const p = progress[q.id];
            const canSelfCheck = q.type === 'fill' || !q.gradable;
            const ov = attempt.overrides[i];
            return (
              <li key={i} className={`qitem ${isOpen ? 'open' : ''} rv-${v}`} data-slot={i} data-verdict={v}>
                <button className="qhead" onClick={() => toggle(i)} aria-expanded={isOpen}>
                  <span className="qnum">Câu {i + 1}</span>
                  <span className="qsummary">
                    <span className={`qtext-clip ${isOpen ? '' : 'clamp'}`}>{q.text}</span>
                    <span className="qmeta">
                      <VerdictBadge v={v} />
                      <Badge>{TYPE_LABELS[q.type]}</Badge>
                      <Badge>{q.topic}</Badge>
                      {attempt.flags.includes(i) && <Badge tone="info">⚑ Đã đánh dấu</Badge>}
                      {ov && <Badge tone="info">Bạn tự đối chiếu</Badge>}
                    </span>
                  </span>
                  <span className={`chev ${isOpen ? 'up' : ''}`}>
                    <Icon name="chevron" />
                  </span>
                </button>
                {isOpen && (
                  <div className="qdetail">
                    <p className="qtext pre">{q.text}</p>
                    <AnswerInput q={q} slot={attempt.slots[i]} value={attempt.answers[i]} onChange={() => {}} state="review" />
                    <Explain q={q} verdict={v} />
                    <div className="qactions">
                      <button className={`btn small ${p?.favorite ? 'on-flag' : ''}`} onClick={() => onFavorite(q)} aria-pressed={!!p?.favorite} data-testid="rv-fav">
                        <Icon name="heart" size={14} /> {p?.favorite ? 'Đã yêu thích' : 'Yêu thích'}
                      </button>
                      <button className={`btn small ${p?.inReview ? 'on-flag' : ''}`} onClick={() => onToggleReview(q)} aria-pressed={!!p?.inReview} data-testid="rv-review">
                        {p?.inReview ? 'Đã trong danh sách ôn tập' : 'Đưa vào danh sách cần ôn tập'}
                      </button>
                      {canSelfCheck && v !== 'blank' && (
                        <span className="selfcheck" data-testid="selfcheck">
                          <span className="muted small">Tự đối chiếu:</span>
                          <button className={`btn small ${ov === 'correct' ? 'primary' : ''}`} onClick={() => onOverride(i, 'correct')} data-act="self-correct">
                            Tôi đã đúng
                          </button>
                          <button className={`btn small ${ov === 'wrong' ? 'danger' : ''}`} onClick={() => onOverride(i, 'wrong')} data-act="self-wrong">
                            Tôi đã sai
                          </button>
                          {ov && (
                            <button className="btn small" onClick={() => onOverride(i, null)} data-act="self-clear">
                              Bỏ chọn
                            </button>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {shown.length === 0 && <p className="muted">Không có câu nào trong mục này.</p>}
      </section>
    </div>
  );
}
