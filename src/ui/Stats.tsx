import { useMemo, useState } from 'react';
import { Empty } from './common';
import { ColumnChart, DataTable, LineChart, SegmentBar } from './charts';
import { History } from './History';
import { Icon } from './icons';
import { Attempt, fmtDuration, ProgressMap } from '../core/exam';
import { dailyActivity, fmtHours, GroupStat, masteryBuckets, overview, streak, topicStats, trend, typeStats, weakest } from '../core/stats';
import { BankMeta, Question, QuestionType, TYPE_LABELS } from '../core/types';

type Tab = 'thong-ke' | 'lich-su';
const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
const fmtDay = (d: Date) => `${d.getDate()}/${d.getMonth() + 1}`;

function AccuracyBars({ rows, empty, onPick, pickLabel }: { rows: GroupStat[]; empty: string; onPick?: (g: GroupStat) => void; pickLabel?: string }) {
  if (rows.length === 0) return <p className="muted small">{empty}</p>;
  return (
    <ul className="acc-list">
      {rows.map((g) => {
        const answered = g.correct + g.wrong;
        return (
          <li key={g.name} data-group={g.name}>
            <div className="acc-head">
              <span className="acc-name">{g.name}</span>
              <span className="muted small">
                {g.accuracy === null ? 'chưa có lượt chấm' : <><strong>{pct(g.accuracy)}</strong> đúng · {answered} lượt</>}
              </span>
            </div>
            <div className="bar-track" role="img" aria-label={`${g.name}: ${pct(g.accuracy)} đúng, đã làm ${g.done}/${g.total} câu`}>
              <span className="bar-fill" style={{ width: `${(g.accuracy ?? 0) * 100}%` }} />
            </div>
            <div className="acc-foot muted small">
              <span>
                Đã làm {g.done}/{g.total} câu
              </span>
              {g.wrongNow > 0 && <span className="bad-text">{g.wrongNow} câu cần ôn</span>}
              {onPick && (
                <button className="link" onClick={() => onPick(g)}>
                  {pickLabel}
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function Stats({
  banks,
  active,
  questions,
  progress,
  attempts,
  ready,
  onSelect,
  onOpen,
  onDiscard,
  onRedo,
  onPractice,
  onNavigate,
}: {
  banks: BankMeta[];
  active?: BankMeta;
  questions: Question[];
  progress: ProgressMap;
  attempts: Attempt[];
  ready: boolean;
  onSelect: (id: string) => void;
  onOpen: (a: Attempt) => void;
  onDiscard: (a: Attempt) => void;
  onRedo: (a: Attempt) => void;
  onPractice: (preset: { scope: 'topics' | 'wrong' | 'unseen'; topics?: string[] }) => void;
  onNavigate: (page: string) => void;
}) {
  const [tab, setTab] = useState<Tab>('thong-ke');
  const [sort, setSort] = useState<'weak' | 'size'>('weak');
  const qs = ready ? questions : [];
  const ov = useMemo(() => overview(qs, progress, attempts), [qs, progress, attempts]);
  const mastery = useMemo(() => masteryBuckets(qs, progress), [qs, progress]);
  const topics = useMemo(() => topicStats(qs, progress), [qs, progress]);
  const types = useMemo(() => typeStats(qs, progress), [qs, progress]);
  const tr = useMemo(() => trend(attempts), [attempts]);
  const days = useMemo(() => dailyActivity(attempts, 14), [attempts]);
  const st = useMemo(() => streak(attempts), [attempts]);
  const weak = useMemo(() => weakest(topics, 3), [topics]);

  const sortedTopics = useMemo(() => {
    const t = [...topics];
    if (sort === 'weak') t.sort((a, b) => (a.accuracy ?? 2) - (b.accuracy ?? 2) || b.total - a.total);
    return t;
  }, [topics, sort]);

  return (
    <div className="page" data-testid="stats-page">
      <section className="hero">
        <div>
          <p className="eyebrow">Lịch sử và thống kê</p>
          <h1>Tiến độ ôn tập của bạn</h1>
          <p className="muted lead">{active ? `Ngân hàng "${active.name}".` : 'Chưa có ngân hàng câu hỏi.'} Số liệu tính từ các bài đã nộp và kết quả đúng/sai từng câu.</p>
        </div>
        <div className="hero-actions">
          {banks.length > 1 && (
            <label className="inline-field">
              <span className="small muted">Ngân hàng</span>
              <select value={active?.id} onChange={(e) => onSelect(e.target.value)} id="stats-bank">
                {banks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </section>

      <div className="seg wide" role="tablist" aria-label="Chọn nội dung">
        <button role="tab" aria-selected={tab === 'thong-ke'} className={tab === 'thong-ke' ? 'on' : ''} onClick={() => setTab('thong-ke')} data-tab="thong-ke">
          Thống kê
        </button>
        <button role="tab" aria-selected={tab === 'lich-su'} className={tab === 'lich-su' ? 'on' : ''} onClick={() => setTab('lich-su')} data-tab="lich-su">
          Lịch sử bài làm ({attempts.length})
        </button>
      </div>

      {!active ? (
        <Empty title="Chưa có ngân hàng câu hỏi" icon="database">
          Hãy nhập file Excel ở trang Tổng quan trước.
        </Empty>
      ) : tab === 'lich-su' ? (
        <History attempts={attempts} onOpen={onOpen} onDiscard={onDiscard} onRedo={onRedo} embedded />
      ) : !ready ? (
        <div className="spinner" role="progressbar" aria-label="Đang tải" />
      ) : (
        <>
          <div className="stat-grid" data-testid="stats-cards">
            <div className="stat">
              <span className="stat-num" data-testid="st-attempts">{ov.attemptsSubmitted}</span>
              <span className="stat-label">bài đã nộp</span>
            </div>
            <div className="stat">
              <span className="stat-num" data-testid="st-avg">{ov.avgScore10 === null ? '—' : ov.avgScore10.toFixed(1)}</span>
              <span className="stat-label">điểm trung bình (thang 10)</span>
            </div>
            <div className="stat">
              <span className="stat-num">{ov.bestScore10 === null ? '—' : ov.bestScore10.toFixed(1)}</span>
              <span className="stat-label">điểm cao nhất</span>
            </div>
            <div className="stat">
              <span className="stat-num" data-testid="st-acc">{pct(ov.accuracy)}</span>
              <span className="stat-label">tỷ lệ trả lời đúng (theo lượt)</span>
            </div>
            <div className="stat">
              <span className="stat-num" data-testid="st-streak">{st}</span>
              <span className="stat-label">ngày liên tiếp có làm bài</span>
            </div>
            <div className="stat">
              <span className="stat-num small-num">{fmtHours(ov.totalSeconds)}</span>
              <span className="stat-label">tổng thời gian làm bài</span>
            </div>
          </div>

          <section className="panel">
            <div className="panel-head">
              <h3>Mức độ nắm bài ({ov.total} câu)</h3>
              <div className="row-end">
                {mastery.wrong > 0 && (
                  <button className="btn small" onClick={() => onPractice({ scope: 'wrong' })} data-testid="st-practice-wrong">
                    Luyện {mastery.wrong} câu cần ôn
                  </button>
                )}
                {mastery.unseen > 0 && (
                  <button className="btn small" onClick={() => onPractice({ scope: 'unseen' })}>
                    Làm {mastery.unseen} câu chưa làm
                  </button>
                )}
              </div>
            </div>
            <SegmentBar
              label={`Đã nắm ${mastery.mastered}, cần ôn ${mastery.wrong}, đã làm nhưng chưa xác định ${mastery.other}, chưa làm ${mastery.unseen}`}
              segs={[
                { key: 'mastered', label: 'Đã nắm (lần gần nhất đúng)', value: mastery.mastered, className: 'seg-good' },
                { key: 'wrong', label: 'Cần ôn', value: mastery.wrong, className: 'seg-bad' },
                { key: 'other', label: 'Cần tự đối chiếu', value: mastery.other, className: 'seg-info' },
                { key: 'unseen', label: 'Chưa làm', value: mastery.unseen, className: 'seg-none' },
              ]}
            />
          </section>

          <section className="panel">
            <h3>Điểm các bài đã nộp</h3>
            {tr.length === 0 ? (
              <p className="muted small">Chưa có bài nào được chấm điểm. Hoàn thành một bài luyện tập hoặc thi thử để thấy biểu đồ.</p>
            ) : (
              <>
                <LineChart
                  label={`Biểu đồ đường tỷ lệ đúng của ${tr.length} bài gần đây, từ ${Math.round(tr[0].pct)}% đến ${Math.round(tr[tr.length - 1].pct)}%`}
                  points={tr.slice(-30).map((t) => ({
                    label: fmtDay(new Date(t.at)),
                    value: t.pct,
                    tip: `${new Date(t.at).toLocaleDateString('vi-VN')} · ${t.mode === 'exam' ? 'Thi thử' : 'Luyện tập'} · ${Math.round(t.pct)}% (${t.score10.toFixed(1)}/10, ${t.graded} câu)`,
                  }))}
                />
                {tr.length > 30 && <p className="muted small">Hiển thị 30 bài gần nhất.</p>}
                <DataTable
                  summary="Xem dưới dạng bảng"
                  head={['Ngày', 'Chế độ', 'Số câu chấm', 'Tỷ lệ đúng', 'Điểm /10']}
                  rows={tr.slice(-30).map((t) => [new Date(t.at).toLocaleString('vi-VN'), t.mode === 'exam' ? 'Thi thử' : 'Luyện tập', t.graded, `${Math.round(t.pct)}%`, t.score10.toFixed(1)])}
                />
              </>
            )}
          </section>

          <section className="panel">
            <h3>Số câu đã trả lời mỗi ngày (14 ngày gần nhất)</h3>
            <ColumnChart
              label="Biểu đồ cột số câu đã trả lời mỗi ngày"
              items={days.map((d) => ({ label: fmtDay(d.date), value: d.answered, tip: `${d.date.toLocaleDateString('vi-VN')}: ${d.answered} câu (${d.correct} đúng)` }))}
            />
            <DataTable
              summary="Xem dưới dạng bảng"
              head={['Ngày', 'Câu đã trả lời', 'Số câu đúng']}
              rows={days.map((d) => [d.date.toLocaleDateString('vi-VN'), d.answered, d.correct])}
            />
          </section>

          {weak.length > 0 && (
            <section className="panel" data-testid="weak-panel">
              <h3>Nên ưu tiên ôn</h3>
              <p className="muted small">Các nhóm nội dung có tỷ lệ đúng thấp nhất (từ 3 lượt chấm trở lên).</p>
              <AccuracyBars rows={weak} empty="" onPick={(g) => onPractice({ scope: 'topics', topics: [g.name] })} pickLabel="Luyện nhóm này" />
            </section>
          )}

          <div className="two-col">
            <section className="panel">
              <div className="panel-head">
                <h3>Theo nhóm nội dung</h3>
                <div className="seg" role="group" aria-label="Sắp xếp">
                  <button className={sort === 'weak' ? 'on' : ''} onClick={() => setSort('weak')}>
                    Yếu nhất trước
                  </button>
                  <button className={sort === 'size' ? 'on' : ''} onClick={() => setSort('size')}>
                    Nhiều câu nhất
                  </button>
                </div>
              </div>
              <div className="scroll-list" data-testid="topic-acc">
                <AccuracyBars rows={sortedTopics} empty="Chưa có nhóm nội dung." />
              </div>
            </section>
            <section className="panel">
              <h3>Theo dạng câu hỏi</h3>
              <AccuracyBars rows={types.map((g) => ({ ...g, name: TYPE_LABELS[g.name as QuestionType] ?? g.name }))} empty="Chưa có câu hỏi." />
              <p className="muted small">
                Tỷ lệ đúng tính trên tổng lượt chấm của từng câu; câu cần tự đối chiếu không tính vào đúng hay sai nếu bạn chưa tự đánh giá.
              </p>
            </section>
          </div>

          <p className="muted small">
            Thời gian trung bình mỗi bài: {attempts.filter((a) => a.status === 'submitted' && a.summary).length ? fmtDuration(Math.round(ov.totalSeconds / attempts.filter((a) => a.status === 'submitted' && a.summary).length)) : '—'}.{' '}
            <button className="link" onClick={() => onNavigate('du-lieu')}>
              <Icon name="clock" size={13} /> Sao lưu dữ liệu học tập
            </button>
          </p>
        </>
      )}
    </div>
  );
}
