import { useMemo, useState } from 'react';
import { Badge, Empty } from './common';
import { Icon } from './icons';
import { DEFAULT_CONFIG, ExamConfig, isUnseen, isWrong, Mode, poolFor, ProgressMap, Scope } from '../core/exam';
import { BankMeta, dispNo, Question, QuestionType, TYPE_LABELS, TYPE_ORDER } from '../core/types';

const PRESETS = [10, 20, 30, 40, 50, 100];

export function Builder({
  mode,
  active,
  questions,
  progress,
  onStart,
  onUpload,
  saved,
  preset,
}: {
  /** Thiết lập (không gồm phạm vi) lần dùng gần nhất, được ghi nhớ trong trình duyệt */
  saved?: Partial<ExamConfig>;
  /** Thiết lập đặt sẵn khi đi từ trang khác tới (ví dụ từ danh sách câu sai) */
  preset?: Partial<ExamConfig>;
  mode: Mode;
  active?: BankMeta;
  questions: Question[];
  progress: ProgressMap;
  onStart: (cfg: ExamConfig, requestedCount: number) => void;
  onUpload: () => void;
}) {
  const [cfg, setCfg] = useState<ExamConfig>(() => {
    const base: ExamConfig = { ...DEFAULT_CONFIG, mode, timed: mode === 'exam', shuffleOptions: false, ...cleanSaved(saved), ...cleanPreset(preset, active?.topics.map((t) => t.name)) };
    return { ...base, mode };
  });
  const [minutesTouched, setMinutesTouched] = useState(!!saved?.minutes);
  const [custom, setCustom] = useState(() => !PRESETS.includes(cfg.count));
  const set = (p: Partial<ExamConfig>) => setCfg((c) => ({ ...c, ...p }));
  const setCount = (n: number) => {
    const count = Math.max(1, Math.min(1000, Math.floor(n) || 1));
    setCfg((c) => ({ ...c, count, minutes: minutesTouched ? c.minutes : count }));
  };

  const scopeCounts = useMemo(() => {
    const base = questions.filter((q) => cfg.includeUngradable || q.gradable);
    return {
      all: base.length,
      wrong: base.filter((q) => isWrong(progress[q.id])).length,
      favorite: base.filter((q) => progress[q.id]?.favorite).length,
      unseen: base.filter((q) => isUnseen(progress[q.id])).length,
    };
  }, [questions, progress, cfg.includeUngradable]);

  const scopePool = useMemo(() => poolFor(questions, progress, { ...cfg, type: 'mixed' }), [questions, progress, cfg]);
  const pool = useMemo(() => (cfg.type === 'mixed' ? scopePool : scopePool.filter((q) => q.type === cfg.type)), [scopePool, cfg.type]);
  const typeCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const q of scopePool) m[q.type] = (m[q.type] ?? 0) + 1;
    return m;
  }, [scopePool]);
  const ungradable = questions.filter((q) => !q.gradable).length;

  if (!active) {
    return (
      <div className="page">
        <Hero mode={mode} />
        <Empty title="Chưa có ngân hàng câu hỏi" icon="database">
          Hãy nhập file Excel trước khi tạo đề.
        </Empty>
        <button className="btn primary inline-btn" onClick={onUpload}>
          Về trang Tổng quan để tải file
        </button>
      </div>
    );
  }

  const topics = active.topics;
  const stts = questions.map((q) => dispNo(q));
  const minStt = stts.length ? Math.min(...stts) : 1;
  const maxStt = stts.length ? Math.max(...stts) : 1;
  const finalCount = cfg.noRepeat ? Math.min(cfg.count, pool.length) : pool.length ? cfg.count : 0;
  const capped = cfg.noRepeat && cfg.count > pool.length;
  const scopeError =
    cfg.scope === 'topics' && cfg.topics.length === 0
      ? 'Hãy chọn ít nhất một nhóm nội dung.'
      : cfg.scope === 'range' && cfg.from !== null && cfg.to !== null && cfg.from > cfg.to
        ? 'Số bắt đầu phải nhỏ hơn hoặc bằng số kết thúc.'
        : '';
  const canStart = pool.length > 0 && !scopeError && cfg.count >= 1 && (!cfg.timed || cfg.minutes >= 1 || cfg.mode === 'practice');

  return (
    <div className="page">
      <Hero mode={cfg.mode} />
      <div className="builder">
        <div className="builder-main">
          <section className="panel">
            <h3>1. Chế độ</h3>
            <div className="seg wide" role="group" aria-label="Chế độ">
              <button className={cfg.mode === 'practice' ? 'on' : ''} onClick={() => set({ mode: 'practice', timed: false })} data-mode="practice">
                Luyện tập
              </button>
              <button className={cfg.mode === 'exam' ? 'on' : ''} onClick={() => set({ mode: 'exam', timed: true })} data-mode="exam">
                Thi thử
              </button>
            </div>
            <p className="muted small">
              {cfg.mode === 'practice'
                ? 'Kiểm tra đáp án và xem giải thích ngay sau từng câu, không giới hạn thời gian.'
                : 'Mô phỏng thi thật: không hiện đáp án và giải thích khi đang làm, chỉ hiện kết quả sau khi nộp. Có thể tính giờ và tự nộp khi hết giờ.'}
            </p>
          </section>

          <section className="panel">
            <h3>2. Phạm vi kiến thức</h3>
            <ScopeRow cfg={cfg} set={set} id="all" label="Toàn bộ ngân hàng câu hỏi" count={scopeCounts.all} />
            <ScopeRow cfg={cfg} set={set} id="topics" label="Chọn một hoặc nhiều chủ đề">
              <div className="chips pick" data-testid="topic-picks">
                {topics.map((t) => {
                  const on = cfg.topics.includes(t.name);
                  return (
                    <label key={t.name} className={`chip-check ${on ? 'on' : ''}`}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => set({ topics: on ? cfg.topics.filter((x) => x !== t.name) : [...cfg.topics, t.name] })}
                        data-topic={t.name}
                      />
                      {t.name} · {t.count}
                    </label>
                  );
                })}
              </div>
            </ScopeRow>
            <ScopeRow cfg={cfg} set={set} id="range" label="Theo khoảng số thứ tự (STT)">
              <div className="range-row">
                <label>
                  Từ câu
                  <input id="range-from" type="number" min={minStt} max={maxStt} value={cfg.from ?? ''} placeholder={String(minStt)} onChange={(e) => set({ from: e.target.value === '' ? null : Number(e.target.value) })} />
                </label>
                <label>
                  Đến câu
                  <input id="range-to" type="number" min={minStt} max={maxStt} value={cfg.to ?? ''} placeholder={String(maxStt)} onChange={(e) => set({ to: e.target.value === '' ? null : Number(e.target.value) })} />
                </label>
              </div>
            </ScopeRow>
            <ScopeRow cfg={cfg} set={set} id="wrong" label="Chỉ những câu đã làm sai hoặc cần ôn" count={scopeCounts.wrong} />
            <ScopeRow cfg={cfg} set={set} id="favorite" label="Chỉ những câu đã đánh dấu yêu thích" count={scopeCounts.favorite} />
            <ScopeRow cfg={cfg} set={set} id="unseen" label="Những câu chưa từng làm" count={scopeCounts.unseen} />
            {scopeError && <p className="callout bad small">{scopeError}</p>}
          </section>

          <section className="panel">
            <h3>3. Số lượng câu hỏi</h3>
            <div className="presets" role="group" aria-label="Số câu">
              {PRESETS.map((n) => (
                <button key={n} className={`btn small ${!custom && cfg.count === n ? 'primary' : ''}`} onClick={() => (setCustom(false), setCount(n))} data-count={n}>
                  {n} câu
                </button>
              ))}
              <button className={`btn small ${custom ? 'primary' : ''}`} onClick={() => setCustom(true)} data-count="custom">
                Tùy chỉnh
              </button>
              {custom && (
                <input id="count-custom" type="number" min={1} max={1000} value={cfg.count} onChange={(e) => setCount(Number(e.target.value))} aria-label="Số câu tùy chỉnh" className="count-input" />
              )}
            </div>
          </section>

          <section className="panel">
            <h3>4. Dạng đề</h3>
            <label>
              Dạng câu hỏi trong đề
              <select id="exam-type" value={cfg.type} onChange={(e) => set({ type: e.target.value as QuestionType | 'mixed' })}>
                <option value="mixed">Đề hỗn hợp: trộn tất cả các dạng ({scopePool.length})</option>
                {TYPE_ORDER.filter((t) => (typeCounts[t] ?? 0) > 0).map((t) => (
                  <option key={t} value={t}>
                    Chỉ câu {TYPE_LABELS[t].toLowerCase()} ({typeCounts[t]})
                  </option>
                ))}
              </select>
            </label>
          </section>

          <section className="panel">
            <h3>5. Thiết lập khác</h3>
            <div className="opts-grid">
              <label className="check">
                <input type="checkbox" checked={cfg.shuffleQuestions} onChange={(e) => set({ shuffleQuestions: e.target.checked })} id="opt-shuffle-q" />
                <span>Trộn thứ tự câu hỏi</span>
              </label>
              <label className="check">
                <input type="checkbox" checked={cfg.shuffleOptions} onChange={(e) => set({ shuffleOptions: e.target.checked })} id="opt-shuffle-o" />
                <span>
                  Trộn thứ tự các phương án
                  <small className="muted"> Giữ nguyên nhãn A, B, C… nên lời giải vẫn đúng nghĩa; các phương án như "Tất cả các ý trên" giữ nguyên vị trí.</small>
                </span>
              </label>
              <label className="check">
                <input type="checkbox" checked={cfg.noRepeat} onChange={(e) => set({ noRepeat: e.target.checked })} id="opt-norepeat" />
                <span>Không lặp lại câu hỏi trong cùng một đề</span>
              </label>
              {ungradable > 0 && (
                <label className="check">
                  <input type="checkbox" checked={cfg.includeUngradable} onChange={(e) => set({ includeUngradable: e.target.checked })} id="opt-ungradable" />
                  <span>
                    Gồm cả {ungradable} câu cần kiểm tra
                    <small className="muted"> Các câu này không được tự chấm, bạn tự đối chiếu sau khi làm.</small>
                  </span>
                </label>
              )}
              {cfg.mode === 'exam' ? (
                <div className="time-row">
                  <label className="check">
                    <input type="checkbox" checked={cfg.timed} onChange={(e) => set({ timed: e.target.checked })} id="opt-timed" />
                    <span>Tính giờ làm bài (tự nộp khi hết giờ)</span>
                  </label>
                  {cfg.timed && (
                    <label className="inline-num">
                      Thời gian (phút)
                      <input
                        id="opt-minutes"
                        type="number"
                        min={1}
                        max={600}
                        value={cfg.minutes}
                        onChange={(e) => (setMinutesTouched(true), set({ minutes: Math.max(1, Number(e.target.value) || 1) }))}
                      />
                    </label>
                  )}
                  {!cfg.timed && <span className="muted small">Không giới hạn thời gian.</span>}
                </div>
              ) : (
                <label className="check">
                  <input type="checkbox" checked={cfg.instantFeedback} onChange={(e) => set({ instantFeedback: e.target.checked })} id="opt-instant" />
                  <span>Hiện đáp án ngay sau từng câu (nút "Kiểm tra đáp án")</span>
                </label>
              )}
            </div>
          </section>
        </div>

        <aside className="builder-side">
          <section className="panel sticky" data-testid="exam-summary">
            <h3>Tóm tắt đề thi</h3>
            <dl className="summary-dl">
              <dt>Ngân hàng</dt>
              <dd>{active.name}</dd>
              <dt>Chế độ</dt>
              <dd>{cfg.mode === 'exam' ? 'Thi thử' : 'Luyện tập'}</dd>
              <dt>Phạm vi</dt>
              <dd>
                {cfg.scope === 'all' && 'Toàn bộ ngân hàng'}
                {cfg.scope === 'topics' && (cfg.topics.length ? `${cfg.topics.length} chủ đề` : 'Chưa chọn chủ đề')}
                {cfg.scope === 'range' && `Câu ${cfg.from ?? minStt} đến ${cfg.to ?? maxStt}`}
                {cfg.scope === 'wrong' && 'Câu đã làm sai / cần ôn'}
                {cfg.scope === 'favorite' && 'Câu yêu thích'}
                {cfg.scope === 'unseen' && 'Câu chưa từng làm'}
              </dd>
              <dt>Dạng đề</dt>
              <dd>{cfg.type === 'mixed' ? 'Hỗn hợp' : TYPE_LABELS[cfg.type]}</dd>
              <dt>Số câu có thể chọn</dt>
              <dd data-testid="pool-size">{pool.length}</dd>
              <dt>Số câu trong đề</dt>
              <dd data-testid="final-count">
                <strong>{finalCount}</strong>
              </dd>
              <dt>Thời gian</dt>
              <dd>{cfg.mode === 'exam' && cfg.timed ? `${cfg.minutes} phút` : 'Không giới hạn'}</dd>
            </dl>
            {capped && pool.length > 0 && (
              <p className="callout warn small">
                <Icon name="alert" size={15} /> Chỉ có {pool.length} câu phù hợp nên đề sẽ có {pool.length} câu.
              </p>
            )}
            {pool.length === 0 && (
              <p className="callout bad small" data-testid="empty-pool">
                <Icon name="alert" size={15} /> Không có câu hỏi nào phù hợp với các điều kiện đã chọn.
              </p>
            )}
            <button className="btn primary block" disabled={!canStart} onClick={() => onStart({ ...cfg, count: finalCount || cfg.count }, cfg.count)} data-testid="start-exam">
              <Icon name="play" size={16} /> Bắt đầu làm bài
            </button>
          </section>
        </aside>
      </div>
    </div>
  );
}

const num = (x: unknown, lo: number, hi: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.floor(x))) : undefined);
const bool = (x: unknown) => (typeof x === 'boolean' ? x : undefined);

/** Chỉ nhận lại các thiết lập hợp lệ từ lần dùng trước (dữ liệu có thể đến từ file sao lưu). Phạm vi và dạng câu hỏi không được nhớ để không tạo ra đề rỗng bất ngờ. */
export function cleanSaved(s?: Partial<ExamConfig>): Partial<ExamConfig> {
  if (!s || typeof s !== 'object') return {};
  const out: Partial<ExamConfig> = {};
  const count = num(s.count, 1, 1000);
  const minutes = num(s.minutes, 1, 600);
  if (count !== undefined) out.count = count;
  if (minutes !== undefined) out.minutes = minutes;
  for (const k of ['shuffleQuestions', 'shuffleOptions', 'noRepeat', 'includeUngradable', 'timed', 'instantFeedback'] as const) {
    const v = bool(s[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function cleanPreset(p?: Partial<ExamConfig>, topics?: string[]): Partial<ExamConfig> {
  if (!p) return {};
  const out: Partial<ExamConfig> = { ...p };
  if (out.topics) out.topics = out.topics.filter((t) => !topics || topics.includes(t));
  return out;
}

function Hero({ mode }: { mode: Mode }) {
  return (
    <section className="hero">
      <div>
        <p className="eyebrow">{mode === 'exam' ? 'Tạo đề thi' : 'Luyện tập'}</p>
        <h1>{mode === 'exam' ? 'Tạo đề thi ngẫu nhiên' : 'Luyện tập theo ý bạn'}</h1>
        <p className="muted lead">Chọn phạm vi, số câu và dạng đề. Đề được tạo ngẫu nhiên từ ngân hàng câu hỏi đang dùng.</p>
      </div>
    </section>
  );
}

function ScopeRow({
  id,
  label,
  count,
  cfg,
  set,
  children,
}: {
  id: Scope;
  label: string;
  count?: number;
  cfg: ExamConfig;
  set: (p: Partial<ExamConfig>) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className={`scope ${cfg.scope === id ? 'on' : ''}`}>
      <label className="radio">
        <input type="radio" name="scope" checked={cfg.scope === id} onChange={() => set({ scope: id })} data-scope={id} />
        <span>{label}</span>
        {count !== undefined && <Badge tone={count ? 'accent' : 'neutral'}>{count} câu</Badge>}
      </label>
      {cfg.scope === id && children}
    </div>
  );
}
