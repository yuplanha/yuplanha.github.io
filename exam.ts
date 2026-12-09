// Tạo đề, bài làm (attempt), tổng hợp kết quả và cập nhật tiến độ ôn tập.

import { AnswerValue, effectiveVerdict, Override, Verdict } from './grade';
import { dispNo, type Question, type QuestionType } from './types';

export type Scope = 'all' | 'topics' | 'range' | 'wrong' | 'favorite' | 'unseen';
export type Mode = 'practice' | 'exam';

export interface ExamConfig {
  mode: Mode;
  scope: Scope;
  topics: string[];
  from: number | null;
  to: number | null;
  count: number;
  type: QuestionType | 'mixed';
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  noRepeat: boolean;
  includeUngradable: boolean;
  timed: boolean;
  minutes: number;
  /** Chế độ luyện tập: hiện kết quả ngay sau khi bấm "Kiểm tra đáp án" */
  instantFeedback: boolean;
}

export const DEFAULT_CONFIG: ExamConfig = {
  mode: 'exam',
  scope: 'all',
  topics: [],
  from: null,
  to: null,
  count: 20,
  type: 'mixed',
  shuffleQuestions: true,
  shuffleOptions: false,
  noRepeat: true,
  includeUngradable: false,
  timed: true,
  minutes: 20,
  instantFeedback: true,
};

export interface Progress {
  id: string; // = id câu hỏi
  bankId: string;
  attempts: number;
  correct: number;
  wrong: number;
  manual: number;
  last: 'correct' | 'wrong' | 'manual' | null;
  lastAt: number;
  favorite: boolean;
  inReview: boolean;
  /** Thời điểm người dùng tự bỏ câu này khỏi danh sách "đã làm sai" (câu sai sau mốc này sẽ hiện lại). */
  clearedAt?: number;
}

export type ProgressMap = Record<string, Progress>;

export const emptyProgress = (q: { id: string; bankId: string }): Progress => ({
  id: q.id,
  bankId: q.bankId,
  attempts: 0,
  correct: 0,
  wrong: 0,
  manual: 0,
  last: null,
  lastAt: 0,
  favorite: false,
  inReview: false,
});

export const isUnseen = (p?: Progress) => !p || p.attempts === 0;
export const isWrong = (p?: Progress) => !!p && ((p.last === 'wrong' && !(p.clearedAt && p.clearedAt >= p.lastAt)) || p.inReview);

export interface Slot {
  qid: string;
  /** Thứ tự hiển thị các phương án/nhận định/thành phần (khóa). Rỗng nếu không áp dụng. */
  order: string[];
}

export interface Attempt {
  id: string;
  bankId: string;
  bankName: string;
  mode: Mode;
  config: ExamConfig;
  seed: number;
  slots: Slot[];
  answers: AnswerValue[];
  flags: number[];
  checked: number[];
  overrides: Record<number, Override>;
  startedAt: number;
  finishedAt?: number;
  timeLimitSec: number | null;
  status: 'in-progress' | 'submitted';
  autoSubmitted?: boolean;
  summary?: Summary;
}

// ------------------------------------------------------------------ chọn câu hỏi

export function poolFor(questions: Question[], progress: ProgressMap, cfg: ExamConfig): Question[] {
  return questions.filter((q) => {
    if (!cfg.includeUngradable && !q.gradable) return false;
    if (cfg.type !== 'mixed' && q.type !== cfg.type) return false;
    const p = progress[q.id];
    switch (cfg.scope) {
      case 'topics':
        return cfg.topics.includes(q.topic);
      case 'range': {
        const n = dispNo(q); // số thứ tự hiển thị trong ngân hàng (câu bổ sung sau được đánh số tiếp)
        return (cfg.from === null || n >= cfg.from) && (cfg.to === null || n <= cfg.to);
      }
      case 'wrong':
        return isWrong(p);
      case 'favorite':
        return !!p?.favorite;
      case 'unseen':
        return isUnseen(p);
      default:
        return true;
    }
  });
}

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled<T>(arr: T[], rnd: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Phương án mang nghĩa vị trí ("Tất cả các ý trên", "Không có đáp án nào") được giữ nguyên chỗ khi trộn. */
const PINNED = /(tất cả|toàn bộ|không (có )?(đáp án|phương án|ý) nào|các (ý|đáp án|phương án) (trên|còn lại)|đều (đúng|sai))/i;

function shuffleKeepingPinned(keys: string[], texts: Record<string, string>, rnd: () => number): string[] {
  const free = keys.filter((k) => !PINNED.test(texts[k] ?? ''));
  const mixed = shuffled(free, rnd);
  let j = 0;
  return keys.map((k) => (PINNED.test(texts[k] ?? '') ? k : mixed[j++]));
}

/** Thứ tự hiển thị cho một câu. Nhãn gốc (A, B, C…) vẫn được giữ nên lời giải tham chiếu nhãn không bị sai nghĩa. */
export function displayOrder(q: Question, shuffleOptions: boolean, rnd: () => number): string[] {
  const p = q.parsed;
  switch (p.type) {
    case 'single':
    case 'multiple': {
      const keys = p.options.map((o) => o.key);
      return shuffleOptions ? shuffleKeepingPinned(keys, Object.fromEntries(p.options.map((o) => [o.key, o.text])), rnd) : keys;
    }
    case 'truefalse': {
      const keys = p.statements.map((o) => o.key);
      return shuffleOptions ? shuffled(keys, rnd) : keys;
    }
    case 'ordering': {
      // luôn trộn; đảm bảo thứ tự ban đầu khác đáp án đúng
      const keys = p.items.map((o) => o.key);
      let s = shuffled(keys, rnd);
      if (keys.length > 1 && s.every((k, i) => k === p.correct[i])) s = [...s.slice(1), s[0]];
      return s;
    }
    default:
      return [];
  }
}

export function buildSlots(pool: Question[], cfg: ExamConfig, seed: number): Slot[] {
  const rnd = mulberry32(seed);
  const n = Math.max(0, Math.floor(cfg.count));
  let picked: Question[];
  if (pool.length === 0) picked = [];
  else if (cfg.noRepeat || n <= pool.length) {
    picked = shuffled(pool, rnd).slice(0, n);
  } else {
    picked = [];
    while (picked.length < n) picked.push(...shuffled(pool, rnd).slice(0, n - picked.length));
  }
  if (!cfg.shuffleQuestions) picked.sort((a, b) => a.order - b.order);
  return picked.map((q) => ({ qid: q.id, order: displayOrder(q, cfg.shuffleOptions, rnd) }));
}

export function newAttempt(bankId: string, bankName: string, cfg: ExamConfig, slots: Slot[], seed: number): Attempt {
  return {
    id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    bankId,
    bankName,
    mode: cfg.mode,
    config: cfg,
    seed,
    slots,
    answers: slots.map(() => null),
    flags: [],
    checked: [],
    overrides: {},
    startedAt: Date.now(),
    timeLimitSec: cfg.mode === 'exam' && cfg.timed ? Math.max(1, Math.round(cfg.minutes * 60)) : null,
    status: 'in-progress',
  };
}

// ------------------------------------------------------------------ tổng hợp kết quả

export interface Group {
  total: number; // số câu được chấm trong nhóm
  correct: number;
  wrong: number;
  blank: number;
}

export interface Summary {
  total: number; // tổng số câu trong đề
  graded: number; // số câu được tính điểm
  correct: number;
  wrong: number;
  blank: number; // bỏ trống (trong số câu được tính điểm)
  manual: number; // đã trả lời nhưng cần tự đối chiếu
  pct: number; // 0..100
  score10: number; // thang 10
  durationSec: number;
  byTopic: Record<string, Group>;
  byType: Record<string, Group>;
}

const newGroup = (): Group => ({ total: 0, correct: 0, wrong: 0, blank: 0 });

export function verdictOf(q: Question, a: Attempt, i: number): Verdict {
  return effectiveVerdict(q, a.answers[i], a.overrides[i]);
}

/** Có tính vào điểm hay không: câu chấm được, hoặc câu người dùng đã tự đối chiếu. */
export const isCounted = (q: Question, a: Attempt, i: number) => q.gradable || a.overrides[i] !== undefined;

export function summarize(a: Attempt, qmap: Map<string, Question>): Summary {
  const s: Summary = {
    total: a.slots.length,
    graded: 0,
    correct: 0,
    wrong: 0,
    blank: 0,
    manual: 0,
    pct: 0,
    score10: 0,
    durationSec: a.finishedAt ? Math.max(0, Math.round((a.finishedAt - a.startedAt) / 1000)) : 0,
    byTopic: {},
    byType: {},
  };
  a.slots.forEach((slot, i) => {
    const q = qmap.get(slot.qid);
    if (!q) return;
    const v = verdictOf(q, a, i);
    if (!isCounted(q, a, i)) {
      if (v === 'manual') s.manual++;
      return;
    }
    const gt = (s.byTopic[q.topic] ??= newGroup());
    const gy = (s.byType[q.type] ??= newGroup());
    s.graded++;
    gt.total++;
    gy.total++;
    if (v === 'correct') (s.correct++, gt.correct++, gy.correct++);
    else if (v === 'wrong') (s.wrong++, gt.wrong++, gy.wrong++);
    else (s.blank++, gt.blank++, gy.blank++);
  });
  s.pct = s.graded ? (s.correct / s.graded) * 100 : 0;
  s.score10 = s.graded ? (s.correct / s.graded) * 10 : 0;
  return s;
}

// ------------------------------------------------------------------ tiến độ ôn tập

const bump = (p: Progress, v: 'correct' | 'wrong' | 'manual', d: number) => {
  p[v] += d;
};

/** Ghi nhận kết quả bài làm vào tiến độ. Chỉ câu đã trả lời mới tính là "đã làm". */
export function progressAfterSubmit(a: Attempt, qmap: Map<string, Question>, current: ProgressMap): Progress[] {
  const out = new Map<string, Progress>();
  const now = a.finishedAt ?? Date.now();
  a.slots.forEach((slot, i) => {
    const q = qmap.get(slot.qid);
    if (!q) return;
    const v = verdictOf(q, a, i);
    if (v === 'blank') return;
    const p = out.get(q.id) ?? { ...(current[q.id] ?? emptyProgress(q)) };
    p.attempts++;
    bump(p, v, 1);
    p.last = v;
    p.lastAt = now;
    out.set(q.id, p);
  });
  return [...out.values()];
}

/** Khi người dùng tự đối chiếu và đổi kết quả một câu đã nộp. */
export function progressAfterOverride(p: Progress | undefined, q: { id: string; bankId: string }, from: Verdict, to: Verdict): Progress {
  const np = { ...(p ?? emptyProgress(q)) };
  if (from === to) return np;
  if (from === 'correct' || from === 'wrong' || from === 'manual') bump(np, from, -1);
  else np.attempts++; // câu trống không có override, giữ cho đầy đủ
  if (to === 'correct' || to === 'wrong' || to === 'manual') bump(np, to, 1);
  if (to === 'correct' || to === 'wrong' || to === 'manual') np.last = to;
  if (to === 'wrong') np.lastAt = Date.now();
  return np;
}

export const fmtDuration = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
};
