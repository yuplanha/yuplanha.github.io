// Nhận diện câu hỏi trùng khi bổ sung vào một ngân hàng. Không dùng STT: hai file khác nhau đều có thể bắt đầu từ câu 1.
// So khớp dựa trên nội dung câu hỏi, các phương án và đáp án đúng (đã chuẩn hóa), không phụ thuộc thứ tự phương án hay nhãn A/B/C.

import type { ParsedQuestion } from './types';

/** Chuẩn hóa để so sánh: Unicode NFC, chữ thường, bỏ tiền tố "Câu 5:", bỏ dấu câu và khoảng trắng thừa. Giữ nguyên dấu tiếng Việt. */
export function normText(s: string): string {
  return s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[ \s]+/g, ' ')
    .replace(/^\s*(câu|cau)\s*\d+\s*[.:)\-–]\s*/i, '')
    .replace(/[.,;:!?"'“”‘’«»()[\]{}…·•*_\-–—/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Băm 53 bit (cyrb53) để giảm đụng độ. */
export function hash53(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export interface Keys {
  text: string;
  opts: string;
  ans: string;
  /** nội dung + phương án + đáp án */
  full: string;
  /** nội dung + phương án (bỏ qua đáp án) */
  textOpts: string;
  /** chỉ nội dung */
  textOnly: string;
}

const sortedJoin = (xs: string[]) => [...xs].map(normText).sort().join('|');

/** Khóa so sánh của một câu. Đáp án được so theo NỘI DUNG phương án, không theo nhãn (A/B/C), nên đảo thứ tự phương án vẫn nhận ra. */
export function questionKeys(q: ParsedQuestion): Keys {
  const text = normText(q.text);
  const p = q.parsed;
  let opts: string;
  let ans: string;
  const byKey = (list: { key: string; text: string }[]) => Object.fromEntries(list.map((o) => [o.key, normText(o.text)]));
  switch (p.type) {
    case 'single': {
      const m = byKey(p.options);
      opts = sortedJoin(p.options.map((o) => o.text));
      ans = m[p.correct] ?? normText(q.answerRaw);
      break;
    }
    case 'multiple': {
      const m = byKey(p.options);
      opts = sortedJoin(p.options.map((o) => o.text));
      ans = p.correct.map((k) => m[k] ?? k.toLowerCase()).sort().join('|');
      break;
    }
    case 'truefalse': {
      const m = byKey(p.statements);
      opts = sortedJoin(p.statements.map((o) => o.text));
      ans = p.statements.map((o) => `${m[o.key]}=${p.correct[o.key] ? 1 : 0}`).sort().join('|');
      break;
    }
    case 'matching': {
      const l = byKey(p.left);
      const r = byKey(p.right);
      opts = sortedJoin([...p.left.map((o) => o.text), ...p.right.map((o) => o.text)]);
      ans = Object.entries(p.correct).map(([a, b]) => `${l[a] ?? a}>${r[b] ?? b}`).sort().join('|');
      break;
    }
    case 'ordering': {
      const m = byKey(p.items);
      opts = sortedJoin(p.items.map((o) => o.text));
      ans = p.correct.map((k) => m[k] ?? k.toLowerCase()).join('>'); // thứ tự có ý nghĩa
      break;
    }
    case 'fill':
      opts = '';
      ans = p.correct.map(normText).join('|');
      break;
    default:
      opts = normText(q.optionsRaw);
      ans = normText(q.answerRaw);
  }
  return { text, opts, ans, full: hash53(`${text}\u0001${opts}\u0001${ans}`), textOpts: hash53(`${text}\u0001${opts}`), textOnly: hash53(text) };
}

const words = (s: string) => new Set(s.split(' ').filter((w) => w.length > 1));

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  const [small, big] = a.size < b.size ? [a, b] : [b, a];
  for (const w of small) if (big.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

export type DupStatus = 'new' | 'exact' | 'conflict' | 'likely' | 'invalid';

export interface Candidate {
  /** vị trí trong file (0-based) */
  index: number;
  q: ParsedQuestion;
  status: DupStatus;
  /** Lý do ngắn gọn hiển thị cho Admin */
  reason: string;
  /** Câu đã có trong ngân hàng mà câu này trùng/giống */
  match?: { id: string; label: string; text: string; answerRaw: string; optionsRaw: string };
  /** Câu trùng nằm ngay trong file đang nhập (chỉ số) */
  matchInFile?: number;
  similarity?: number;
  /** Mặc định có được thêm hay không */
  include: boolean;
  /** Admin có được phép đổi quyết định hay không */
  canToggle: boolean;
}

export interface ExistingItem {
  id: string;
  label: string; // ví dụ "Câu 12"
  q: ParsedQuestion;
}

export interface DupStats {
  total: number;
  fresh: number;
  exact: number;
  review: number; // conflict + likely
  conflict: number;
  likely: number;
  invalid: number;
}

export const SIMILARITY_THRESHOLD = 0.9;
const MIN_WORDS_FOR_SIMILARITY = 6;

/** Câu không hợp lệ: lỗi nghiêm trọng khi đọc file, thiếu nội dung hoặc thiếu đáp án. */
export function invalidReason(q: ParsedQuestion): string | null {
  if (!q.text.trim()) return 'Thiếu nội dung câu hỏi';
  const err = q.issues.find((i) => i.severity === 'error');
  if (err) return err.message;
  if (!q.answerRaw.trim()) return 'Thiếu đáp án đúng';
  return null;
}

/** Phân loại từng câu của file mới so với ngân hàng hiện có và với chính file đó. */
export function classifyIncoming(existing: ExistingItem[], incoming: ParsedQuestion[]): Candidate[] {
  const exKeys = existing.map((e) => ({ item: e, k: questionKeys(e.q), w: null as Set<string> | null }));
  const byFull = new Map<string, number>();
  const byTextOpts = new Map<string, number[]>();
  const byText = new Map<string, number[]>();
  exKeys.forEach((e, i) => {
    if (!byFull.has(e.k.full)) byFull.set(e.k.full, i);
    byTextOpts.set(e.k.textOpts, [...(byTextOpts.get(e.k.textOpts) ?? []), i]);
    byText.set(e.k.textOnly, [...(byText.get(e.k.textOnly) ?? []), i]);
  });
  // chỉ mục từ -> câu để tìm câu gần giống mà không phải so từng cặp
  const inv = new Map<string, number[]>();
  const ensureWords = (i: number) => (exKeys[i].w ??= words(exKeys[i].k.text));
  exKeys.forEach((_, i) => {
    for (const w of ensureWords(i)) inv.set(w, [...(inv.get(w) ?? []), i]);
  });

  const out: Candidate[] = [];
  const seenFull = new Map<string, number>();
  const seenText = new Map<string, number>();
  const matchOf = (i: number) => {
    const e = exKeys[i].item;
    return { id: e.id, label: e.label, text: e.q.text, answerRaw: e.q.answerRaw, optionsRaw: e.q.optionsRaw };
  };

  incoming.forEach((q, index) => {
    const bad = invalidReason(q);
    if (bad) {
      out.push({ index, q, status: 'invalid', reason: bad, include: false, canToggle: false });
      return;
    }
    const k = questionKeys(q);

    const ex = byFull.get(k.full);
    if (ex !== undefined) {
      out.push({ index, q, status: 'exact', reason: `Trùng hoàn toàn với ${exKeys[ex].item.label} trong ngân hàng`, match: matchOf(ex), include: false, canToggle: false });
      seenFull.set(k.full, index);
      return;
    }
    const prev = seenFull.get(k.full);
    if (prev !== undefined) {
      out.push({ index, q, status: 'exact', reason: `Trùng hoàn toàn với dòng ${incoming[prev].row} trong chính file này`, matchInFile: prev, include: false, canToggle: false });
      return;
    }
    seenFull.set(k.full, index);

    // cùng nội dung và phương án nhưng đáp án khác
    const sameOpts = byTextOpts.get(k.textOpts);
    if (sameOpts?.length) {
      out.push({ index, q, status: 'conflict', reason: `Cùng nội dung và phương án với ${exKeys[sameOpts[0]].item.label} nhưng đáp án khác. Không tự ghi đè.`, match: matchOf(sameOpts[0]), include: false, canToggle: true });
      return;
    }
    // cùng nội dung, phương án khác
    const sameText = byText.get(k.textOnly);
    if (sameText?.length) {
      out.push({ index, q, status: 'likely', reason: `Cùng nội dung câu hỏi với ${exKeys[sameText[0]].item.label} nhưng phương án khác`, match: matchOf(sameText[0]), include: false, canToggle: true });
      return;
    }
    const prevText = seenText.get(k.textOnly);
    seenText.set(k.textOnly, index);
    if (prevText !== undefined) {
      out.push({ index, q, status: 'likely', reason: `Cùng nội dung với dòng ${incoming[prevText].row} trong chính file này nhưng phương án hoặc đáp án khác`, matchInFile: prevText, include: false, canToggle: true });
      return;
    }

    // gần giống (khác vài chữ)
    const w = words(k.text);
    if (w.size >= MIN_WORDS_FOR_SIMILARITY) {
      const votes = new Map<number, number>();
      for (const t of w) {
        const list = inv.get(t);
        if (!list || list.length > 300) continue; // bỏ từ quá phổ biến
        for (const i of list) votes.set(i, (votes.get(i) ?? 0) + 1);
      }
      let best = -1;
      let bestSim = 0;
      for (const [i, n] of votes) {
        if (n < w.size * 0.5) continue;
        const sim = jaccard(w, ensureWords(i));
        if (sim > bestSim) (bestSim = sim, (best = i));
      }
      if (best >= 0 && bestSim >= SIMILARITY_THRESHOLD) {
        out.push({ index, q, status: 'likely', reason: `Rất giống ${exKeys[best].item.label} (${Math.round(bestSim * 100)}% từ trùng nhau)`, match: matchOf(best), similarity: bestSim, include: false, canToggle: true });
        return;
      }
    }
    out.push({ index, q, status: 'new', reason: 'Câu mới', include: true, canToggle: true });
  });
  return out;
}

export function dupStats(c: Candidate[]): DupStats {
  const n = (s: DupStatus) => c.filter((x) => x.status === s).length;
  return { total: c.length, fresh: n('new'), exact: n('exact'), conflict: n('conflict'), likely: n('likely'), review: n('conflict') + n('likely'), invalid: n('invalid') };
}
