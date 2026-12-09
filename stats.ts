// Thống kê học tập: tính từ câu hỏi, tiến độ từng câu và các bài đã nộp. Không đụng tới dữ liệu gốc.

import { Attempt, isUnseen, isWrong, Progress, ProgressMap } from './exam';
import type { Question, QuestionType } from './types';

export interface GroupStat {
  name: string;
  total: number; // số câu trong nhóm
  done: number; // đã từng trả lời
  correct: number; // tổng lượt đúng
  wrong: number; // tổng lượt sai
  /** tỷ lệ đúng theo lượt (null nếu chưa có lượt chấm nào) */
  accuracy: number | null;
  /** số câu đang nằm trong danh sách cần ôn */
  wrongNow: number;
}

function statGroup(name: string, qs: Question[], progress: ProgressMap): GroupStat {
  let done = 0;
  let correct = 0;
  let wrong = 0;
  let wrongNow = 0;
  for (const q of qs) {
    const p = progress[q.id];
    if (!isUnseen(p)) done++;
    if (p) {
      correct += p.correct;
      wrong += p.wrong;
    }
    if (isWrong(p)) wrongNow++;
  }
  return { name, total: qs.length, done, correct, wrong, accuracy: correct + wrong ? correct / (correct + wrong) : null, wrongNow };
}

export function topicStats(questions: Question[], progress: ProgressMap): GroupStat[] {
  const m = new Map<string, Question[]>();
  for (const q of questions) m.set(q.topic, [...(m.get(q.topic) ?? []), q]);
  return [...m.entries()].map(([n, qs]) => statGroup(n, qs, progress)).sort((a, b) => b.total - a.total);
}

export function typeStats(questions: Question[], progress: ProgressMap): GroupStat[] {
  const m = new Map<QuestionType, Question[]>();
  for (const q of questions) m.set(q.type, [...(m.get(q.type) ?? []), q]);
  return [...m.entries()].map(([t, qs]) => statGroup(t, qs, progress));
}

/** Các nhóm nên ưu tiên ôn: đã có lượt chấm, sắp theo tỷ lệ đúng tăng dần. */
export function weakest(stats: GroupStat[], n = 3, minAnswered = 3): GroupStat[] {
  return stats
    .filter((g) => g.accuracy !== null && g.correct + g.wrong >= minAnswered)
    .sort((a, b) => a.accuracy! - b.accuracy! || b.wrongNow - a.wrongNow)
    .slice(0, n);
}

export interface Overview {
  total: number;
  done: number;
  unseen: number;
  /** câu có lần làm gần nhất đúng, không còn nằm trong danh sách cần ôn */
  mastered: number;
  wrongNow: number;
  favorites: number;
  accuracy: number | null;
  attemptsSubmitted: number;
  avgScore10: number | null;
  bestScore10: number | null;
  totalSeconds: number;
}

export function overview(questions: Question[], progress: ProgressMap, attempts: Attempt[]): Overview {
  const ids = new Set(questions.map((q) => q.id));
  const plist: Progress[] = Object.values(progress).filter((p) => ids.has(p.id));
  const sumC = plist.reduce((a, p) => a + p.correct, 0);
  const sumW = plist.reduce((a, p) => a + p.wrong, 0);
  const done = plist.filter((p) => !isUnseen(p)).length;
  const sub = attempts.filter((a) => a.status === 'submitted' && a.summary && a.summary.graded > 0);
  const scores = sub.map((a) => a.summary!.score10);
  return {
    total: questions.length,
    done,
    unseen: questions.length - done,
    mastered: plist.filter((p) => !isUnseen(p) && !isWrong(p) && p.last === 'correct').length,
    wrongNow: plist.filter((p) => isWrong(p)).length,
    favorites: plist.filter((p) => p.favorite).length,
    accuracy: sumC + sumW ? sumC / (sumC + sumW) : null,
    attemptsSubmitted: attempts.filter((a) => a.status === 'submitted').length,
    avgScore10: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
    bestScore10: scores.length ? Math.max(...scores) : null,
    totalSeconds: attempts.filter((a) => a.status === 'submitted').reduce((a, x) => a + (x.summary?.durationSec ?? 0), 0),
  };
}

export interface TrendPoint {
  id: string;
  at: number;
  pct: number;
  score10: number;
  graded: number;
  mode: Attempt['mode'];
}

/** Điểm các bài đã nộp theo thời gian (cũ trước, mới sau). Bài không có câu nào được chấm bị bỏ qua. */
export function trend(attempts: Attempt[]): TrendPoint[] {
  return attempts
    .filter((a) => a.status === 'submitted' && a.summary && a.summary.graded > 0)
    .map((a) => ({ id: a.id, at: a.finishedAt ?? a.startedAt, pct: a.summary!.pct, score10: a.summary!.score10, graded: a.summary!.graded, mode: a.mode }))
    .sort((a, b) => a.at - b.at);
}

export interface DayActivity {
  key: string; // YYYY-MM-DD theo giờ địa phương
  date: Date;
  answered: number;
  correct: number;
}

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Số câu đã trả lời mỗi ngày trong `days` ngày gần nhất (tính cả ngày hôm nay), từ các bài đã nộp. */
export function dailyActivity(attempts: Attempt[], days: number, now = Date.now()): DayActivity[] {
  const out: DayActivity[] = [];
  const today = new Date(now);
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    out.push({ key: dayKey(d), date: d, answered: 0, correct: 0 });
  }
  const idx = new Map(out.map((d, i) => [d.key, i]));
  for (const a of attempts) {
    if (a.status !== 'submitted' || !a.summary) continue;
    const i = idx.get(dayKey(new Date(a.finishedAt ?? a.startedAt)));
    if (i === undefined) continue;
    out[i].answered += a.summary.correct + a.summary.wrong;
    out[i].correct += a.summary.correct;
  }
  return out;
}

/** Chuỗi ngày liên tiếp (tính đến hôm nay hoặc hôm qua) có ít nhất một bài đã nộp. */
export function streak(attempts: Attempt[], now = Date.now()): number {
  const days = new Set(attempts.filter((a) => a.status === 'submitted').map((a) => dayKey(new Date(a.finishedAt ?? a.startedAt))));
  const t = new Date(now);
  let d = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  if (!days.has(dayKey(d))) d = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
  let n = 0;
  while (days.has(dayKey(d))) {
    n++;
    d = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
  }
  return n;
}

export const fmtHours = (sec: number) => {
  if (sec < 60) return `${Math.round(sec)} giây`;
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} phút`;
  return `${Math.floor(m / 60)} giờ ${m % 60} phút`;
};

export interface Mastery {
  unseen: number;
  wrong: number;
  mastered: number;
  other: number; // đã làm, không sai, lần cuối không phải "đúng" (ví dụ cần tự đối chiếu)
}

/** Mỗi câu rơi vào đúng một nhóm: cần ôn > chưa làm > đã nắm > khác. Tổng luôn bằng số câu. */
export function masteryBuckets(questions: Question[], progress: ProgressMap): Mastery {
  const m: Mastery = { unseen: 0, wrong: 0, mastered: 0, other: 0 };
  for (const q of questions) {
    const p = progress[q.id];
    if (isWrong(p)) m.wrong++;
    else if (isUnseen(p)) m.unseen++;
    else if (p!.last === 'correct') m.mastered++;
    else m.other++;
  }
  return m;
}
