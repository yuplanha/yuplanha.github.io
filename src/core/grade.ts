// Chấm điểm theo đáp án gốc đã phân tích. Câu chưa nhận diện chắc chắn (gradable = false) không bao giờ bị tính sai.

import type { Question } from './types';

export type AnswerValue = string | string[] | Record<string, boolean> | Record<string, string> | null | undefined;
export type Verdict = 'correct' | 'wrong' | 'blank' | 'manual';

/** Chuẩn hóa khoảng trắng, chữ hoa/thường, Unicode (NFC). Không coi các cách viết gần giống là bằng nhau. */
export const normFill = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

export function isBlank(q: Question, a: AnswerValue): boolean {
  if (a === null || a === undefined) return true;
  switch (q.parsed.type) {
    case 'single':
      return typeof a !== 'string' || a === '';
    case 'multiple':
    case 'ordering':
      return !Array.isArray(a) || a.length === 0;
    case 'truefalse':
      return typeof a !== 'object' || Array.isArray(a) || Object.keys(a).length === 0;
    case 'matching':
      return typeof a !== 'object' || Array.isArray(a) || Object.values(a).filter(Boolean).length === 0;
    case 'fill':
      return !Array.isArray(a) || a.every((x) => !String(x ?? '').trim());
    default:
      return typeof a !== 'string' || !a.trim();
  }
}

/** Kết quả chấm gốc (chưa tính tự đối chiếu). 'manual' = đã trả lời nhưng không thể tự chấm đáng tin cậy. */
export function gradeAnswer(q: Question, a: AnswerValue): Verdict {
  if (isBlank(q, a)) return 'blank';
  if (!q.gradable) return 'manual';
  const p = q.parsed;
  switch (p.type) {
    case 'single':
      return a === p.correct ? 'correct' : 'wrong';
    case 'multiple': {
      const s = new Set(a as string[]);
      return s.size === p.correct.length && p.correct.every((k) => s.has(k)) ? 'correct' : 'wrong';
    }
    case 'truefalse': {
      const v = a as Record<string, boolean>;
      return p.statements.every((s) => typeof v[s.key] === 'boolean' && v[s.key] === p.correct[s.key]) ? 'correct' : 'wrong';
    }
    case 'matching': {
      const v = a as Record<string, string>;
      return p.left.every((l) => v[l.key] === p.correct[l.key]) ? 'correct' : 'wrong';
    }
    case 'ordering': {
      const v = a as string[];
      return v.length === p.correct.length && v.every((k, i) => k === p.correct[i]) ? 'correct' : 'wrong';
    }
    case 'fill': {
      if (p.mode !== 'split') return 'manual';
      const v = a as string[];
      return p.correct.every((c, i) => normFill(String(v[i] ?? '')) === normFill(c)) ? 'correct' : 'wrong';
    }
    default:
      return 'manual';
  }
}

/** Kết quả từng chỗ trống để hiển thị khi chữa đề. */
export function fillMarks(q: Question, a: AnswerValue): boolean[] {
  const p = q.parsed;
  if (p.type !== 'fill' || p.mode !== 'split') return [];
  const v = (Array.isArray(a) ? a : []) as string[];
  return p.correct.map((c, i) => normFill(String(v[i] ?? '')) === normFill(c));
}

export type Override = 'correct' | 'wrong';

export function effectiveVerdict(q: Question, a: AnswerValue, override?: Override): Verdict {
  const g = gradeAnswer(q, a);
  if (g === 'blank') return 'blank';
  return override ?? g;
}
