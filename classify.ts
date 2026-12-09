// Phân tích phần lựa chọn + đáp án chuẩn để nhận diện dạng câu hỏi.
// Nguyên tắc: không suy diễn đáp án. Nếu không chắc chắn thì trả về 'unknown' và gradable = false.

import type { Issue, Opt, Parsed, QuestionType } from './types';

export interface Classification {
  type: QuestionType;
  parsed: Parsed;
  gradable: boolean;
  issues: Issue[];
}

const normKey = (k: string) => k.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
const isDigits = (k: string) => /^\d+$/.test(k);

// ---------------------------------------------------------------- phần lựa chọn

interface RawOpt extends Opt {
  group: number;
}

const LABEL_RE = /^\s*(?:\(\s*([A-Za-z]|\d{1,2})\s*\)|([A-Za-z]|\d{1,2})\s*[.):])(?:\s+(.*))?$/;

export function parseOptionLines(raw: string): { items: RawOpt[]; preamble: boolean } {
  const items: RawOpt[] = [];
  let group = 0;
  let pendingBlank = false;
  let preamble = false;
  for (const line of raw.split('\n')) {
    if (line.trim() === '') {
      pendingBlank = items.length > 0;
      continue;
    }
    const m = LABEL_RE.exec(line);
    if (m) {
      if (pendingBlank) group++;
      pendingBlank = false;
      const lab = m[1] ?? m[2];
      const labelEnd = line.indexOf(lab) + lab.length;
      const labelStr = line.slice(0, line.length - (m[3] ?? '').length).trim() || line.slice(0, labelEnd).trim();
      items.push({ key: normKey(lab), label: labelStr, text: (m[3] ?? '').trim(), group });
    } else if (items.length > 0) {
      const last = items[items.length - 1];
      last.text += (last.text ? '\n' : '') + line.trim();
      pendingBlank = false;
    } else {
      preamble = true;
    }
  }
  return { items, preamble };
}

const strip = (o: RawOpt): Opt => ({ key: o.key, label: o.label, text: o.text });

// ---------------------------------------------------------------- đáp án

const ARROW = /\s*(?:→|➔|➜|⟶|⇒|=>|->)\s*/;
const normAnswer = (a: string) =>
  a
    .replace(/\r\n?/g, '\n')
    .replace(/[–—−]/g, '-')
    .trim();

type Shape = 'ordering' | 'truefalse' | 'matching' | 'multiple' | 'single' | 'text';

const TF_VAL = /^(đúng|dung|đ|true|t|sai|s|false|f)$/i;

function tokens(a: string): string[] {
  return a
    .split(/[;\n]|,(?=\s*[A-Za-z0-9(]\s*[-:=])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function detectShape(ans: string): Shape {
  if (ARROW.test(ans)) {
    const parts = ans.split(ARROW).map((s) => s.trim());
    if (parts.length >= 2 && parts.every((p) => /^\(?\s*[A-Za-z0-9]{1,3}\s*\)?$/.test(p))) return 'ordering';
  }
  const tk = tokens(ans);
  if (tk.length >= 1 && tk.every((t) => /^\(?[A-Za-z0-9]{1,3}\)?\s*[-:=]\s*\S+$/.test(t))) {
    const vals = tk.map((t) => t.split(/[-:=]/).slice(1).join('-').trim());
    if (vals.every((v) => TF_VAL.test(v))) return 'truefalse';
    if (vals.every((v) => /^\(?[A-Za-z0-9]{1,3}\)?$/.test(v))) return 'matching';
  }
  if (/^[A-Za-z]$/.test(ans) || /^[A-Za-z][.)]$/.test(ans)) return 'single';
  if (/^[A-Za-z](?:\s*(?:,|;|&|\+|\s+và\s+)\s*[A-Za-z])+$/i.test(ans)) return 'multiple';
  return 'text';
}

// ---------------------------------------------------------------- điền khuyết

const BLANK_RE = /(?:…|\.{3,}|_{2,}|\[\s*\])+/g;

export function countBlanks(q: string): number {
  return (q.match(BLANK_RE) ?? []).length;
}

function parseFill(question: string, ans: string): { parsed: Parsed; issues: Issue[]; gradable: boolean } {
  const issues: Issue[] = [];
  let blanks = countBlanks(question);
  const parts = ans
    .split(/;|\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (blanks === 0) {
    issues.push({
      severity: 'warning',
      code: 'fill-no-placeholder',
      message: 'Câu điền khuyết nhưng không tìm thấy ký hiệu chỗ trống (……) trong câu hỏi; số ô nhập được lấy theo số giá trị trong đáp án.',
    });
    blanks = parts.length;
  }
  if (parts.length === blanks) {
    return { parsed: { type: 'fill', blankCount: blanks, mode: 'split', correct: parts }, issues, gradable: true };
  }
  for (const d of ['/', '×', ' x ', ',']) {
    const flat = parts.flatMap((p) => p.split(d)).map((s) => s.trim()).filter(Boolean);
    if (flat.length === blanks) {
      issues.push({
        severity: 'info',
        code: 'fill-split',
        message: `Đáp án có ${parts.length} giá trị nhưng câu hỏi có ${blanks} chỗ trống; đã tách đáp án theo ký tự "${d.trim()}" để khớp.`,
      });
      return { parsed: { type: 'fill', blankCount: blanks, mode: 'split', correct: flat }, issues, gradable: true };
    }
  }
  issues.push({
    severity: 'warning',
    code: 'fill-mismatch',
    message: `Câu hỏi có ${blanks} chỗ trống nhưng đáp án có ${parts.length} giá trị và không thể tách khớp. Cần tự đối chiếu đáp án, hệ thống không tự chấm.`,
  });
  return { parsed: { type: 'fill', blankCount: 1, mode: 'whole', correct: [ans] }, issues, gradable: false };
}

// ---------------------------------------------------------------- phân loại chính

function unknownResult(options: Opt[], issues: Issue[], reason: string, severity: 'warning' | 'error' = 'warning'): Classification {
  return {
    type: 'unknown',
    parsed: { type: 'unknown', options },
    gradable: false,
    issues: [...issues, { severity, code: 'unknown-type', message: reason }],
  };
}

function dupKeys(items: Opt[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const i of items) (seen.has(i.key) ? dup : seen).add(i.key);
  return [...dup];
}

function legendFromQuestion(q: string): Opt[] {
  const out: Opt[] = [];
  const re = /(?:^|[\s(,;])([A-Za-z])\s*=\s*([^,;)\n]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) {
    const key = normKey(m[1]);
    if (!out.some((o) => o.key === key)) out.push({ key, label: m[1], text: m[2].trim() });
  }
  return out;
}

export function classify(questionText: string, optionsRaw: string, answerRaw: string): Classification {
  const issues: Issue[] = [];
  const ans = normAnswer(answerRaw);
  const parsedOpts = parseOptionLines(optionsRaw);
  let flat = parsedOpts.items;
  const hasOptionsText = optionsRaw.trim() !== '';

  if (parsedOpts.preamble && flat.length > 0) {
    issues.push({
      severity: 'info',
      code: 'options-preamble',
      message: 'Phần lựa chọn có dòng đầu không có nhãn (A., B., 1., a)…); dòng này không được tính là phương án.',
    });
  }
  if (hasOptionsText && flat.length === 0) {
    issues.push({
      severity: 'warning',
      code: 'options-unlabeled',
      message: 'Có nội dung ở cột lựa chọn nhưng không nhận ra nhãn phương án (A., B., 1., a)…).',
    });
  }

  if (!ans) {
    return unknownResult(flat.map(strip), issues, 'Thiếu đáp án đúng, không thể chấm điểm câu này.', 'error');
  }

  // Không có lựa chọn: ưu tiên điền khuyết
  const hasBlankHint = countBlanks(questionText) > 0 || /^\s*điền/i.test(questionText);
  if (flat.length === 0 && !hasOptionsText && hasBlankHint) {
    const f = parseFill(questionText, ans);
    return { type: 'fill', parsed: f.parsed, gradable: f.gradable, issues: [...issues, ...f.issues] };
  }

  const shape = detectShape(ans);

  // Một số dạng có thể lấy thành phần từ chính nội dung câu hỏi nếu cột lựa chọn trống
  let fromQuestion = false;
  if (flat.length === 0 && ['truefalse', 'ordering', 'matching'].includes(shape)) {
    const lines = questionText.split('\n').slice(1).join('\n');
    const q = parseOptionLines(lines);
    if (q.items.length >= 2) {
      flat = q.items;
      fromQuestion = true;
      issues.push({
        severity: 'info',
        code: 'options-from-question',
        message: 'Cột lựa chọn trống; các thành phần được tách từ nội dung câu hỏi.',
      });
    }
  }

  if (flat.length === 0) {
    if (shape === 'text' && !hasOptionsText) {
      return unknownResult([], issues, 'Không có phương án lựa chọn và không thấy chỗ trống cần điền. Hiển thị nội dung gốc, cần tự đối chiếu đáp án.');
    }
    return unknownResult([], issues, 'Đáp án có dạng chọn/ghép/sắp xếp nhưng không tìm thấy các phương án tương ứng. Cần kiểm tra lại dữ liệu gốc.', 'error');
  }

  const all = flat.map(strip);
  const keys = all.map((o) => o.key);

  // ------------------------------------------------ Single / Multiple
  if (shape === 'single' || shape === 'multiple') {
    const dups = dupKeys(all);
    if (dups.length) {
      return unknownResult(all, issues, `Các phương án bị trùng nhãn (${dups.join(', ')}), không thể chấm tự động.`, 'error');
    }
    if (all.length < 2) issues.push({ severity: 'warning', code: 'few-options', message: 'Chỉ nhận diện được dưới 2 phương án.' });
    if (parsedOpts.items.some((i) => i.group > 0)) {
      issues.push({ severity: 'info', code: 'options-groups', message: 'Phần lựa chọn có dòng trống ngăn cách; đã gộp thành một danh sách.' });
    }
    if (shape === 'single') {
      const k = normKey(ans);
      if (!keys.includes(k)) {
        return unknownResult(all, issues, `Đáp án "${ans}" không nằm trong các phương án (${keys.join(', ')}).`, 'error');
      }
      return { type: 'single', parsed: { type: 'single', options: all, correct: k }, gradable: true, issues };
    }
    const ks = ans.split(/\s*(?:,|;|&|\+|\s+và\s+)\s*/i).map(normKey);
    const missing = ks.filter((k) => !keys.includes(k));
    if (missing.length || new Set(ks).size !== ks.length) {
      return unknownResult(all, issues, `Đáp án "${ans}" chứa nhãn không có trong phương án hoặc bị lặp.`, 'error');
    }
    return { type: 'multiple', parsed: { type: 'multiple', options: all, correct: ks }, gradable: true, issues };
  }

  // ------------------------------------------------ True / False
  if (shape === 'truefalse') {
    const map: Record<string, boolean> = {};
    for (const t of tokens(ans)) {
      const [k, ...rest] = t.split(/[-:=]/);
      const v = rest.join('-').trim().toLowerCase();
      const key = normKey(k);
      if (key in map) {
        return unknownResult(all, issues, `Nhãn "${key}" xuất hiện nhiều lần trong đáp án đúng/sai.`, 'error');
      }
      map[key] = ['đúng', 'dung', 'đ', 'true', 't'].includes(v);
    }
    const dups = dupKeys(all);
    const missingStmt = Object.keys(map).filter((k) => !keys.includes(k));
    const uncovered = keys.filter((k) => !(k in map));
    if (dups.length || missingStmt.length || uncovered.length) {
      return unknownResult(
        all,
        issues,
        `Đáp án đúng/sai không khớp với các nhận định (${[
          missingStmt.length ? `đáp án có nhãn không tồn tại: ${missingStmt.join(', ')}` : '',
          uncovered.length ? `nhận định chưa có đáp án: ${uncovered.join(', ')}` : '',
          dups.length ? `nhãn trùng: ${dups.join(', ')}` : '',
        ].filter(Boolean).join('; ')}).`,
        'error',
      );
    }
    return {
      type: 'truefalse',
      parsed: { type: 'truefalse', statements: all, correct: map, source: fromQuestion ? 'question' : 'options' },
      gradable: true,
      issues,
    };
  }

  // ------------------------------------------------ Ordering
  if (shape === 'ordering') {
    const seq = ans.split(ARROW).map(normKey);
    const dups = dupKeys(all);
    const missing = seq.filter((k) => !keys.includes(k));
    if (dups.length || missing.length || new Set(seq).size !== seq.length) {
      return unknownResult(all, issues, 'Trình tự đáp án chứa nhãn không có trong danh sách hoặc bị lặp.', 'error');
    }
    if (seq.length !== keys.length) {
      return unknownResult(all, issues, `Đáp án sắp xếp chỉ gồm ${seq.length}/${keys.length} thành phần; không thể xác định cách chấm.`, 'error');
    }
    return {
      type: 'ordering',
      parsed: { type: 'ordering', items: all, correct: seq, source: fromQuestion ? 'question' : 'options' },
      gradable: true,
      issues,
    };
  }

  // ------------------------------------------------ Matching
  if (shape === 'matching') {
    const pairs = tokens(ans).map((t) => {
      const [l, ...r] = t.split(/[-:=]/);
      return [normKey(l), normKey(r.join('-'))] as const;
    });
    const lefts = pairs.map((p) => p[0]);
    if (new Set(lefts).size !== lefts.length) {
      return unknownResult(all, issues, 'Một thành phần bên trái được ghép nhiều lần trong đáp án.', 'error');
    }
    const kindL = lefts.every(isDigits) ? 'num' : lefts.every((k) => !isDigits(k)) ? 'alpha' : 'mix';
    const rights = pairs.map((p) => p[1]);
    const kindR = rights.every(isDigits) ? 'num' : rights.every((k) => !isDigits(k)) ? 'alpha' : 'mix';
    let L: RawOpt[] = [];
    let R: RawOpt[] = [];
    if (kindL !== 'mix' && kindR !== 'mix' && kindL !== kindR) {
      L = flat.filter((o) => (kindL === 'num') === isDigits(o.key));
      R = flat.filter((o) => (kindR === 'num') === isDigits(o.key));
    } else if (flat.some((o) => o.group > 0)) {
      L = flat.filter((o) => o.group === 0);
      R = flat.filter((o) => o.group > 0);
    } else {
      L = flat;
    }
    let rightSource: 'options' | 'legend' = 'options';
    let right: Opt[] = R.map(strip);
    if (right.length === 0) {
      right = legendFromQuestion(questionText);
      rightSource = 'legend';
      if (right.length < 2) {
        return unknownResult(all, issues, 'Không tìm thấy danh sách vế phải để ghép cặp (không có trong lựa chọn cũng như chú giải trong câu hỏi).', 'error');
      }
    }
    const left = L.map(strip);
    const dupL = dupKeys(left);
    const dupR = dupKeys(right);
    const badL = lefts.filter((k) => !left.some((o) => o.key === k));
    const badR = rights.filter((k) => !right.some((o) => o.key === k));
    const uncovered = left.filter((o) => !lefts.includes(o.key)).map((o) => o.key);
    if (dupL.length || dupR.length || badL.length || badR.length || uncovered.length) {
      return unknownResult(
        all,
        issues,
        `Đáp án ghép cặp không khớp với danh sách (${[
          badL.length ? `vế trái không tồn tại: ${badL.join(', ')}` : '',
          badR.length ? `vế phải không tồn tại: ${badR.join(', ')}` : '',
          uncovered.length ? `chưa có đáp án cho: ${uncovered.join(', ')}` : '',
          dupL.length || dupR.length ? 'nhãn bị trùng' : '',
        ].filter(Boolean).join('; ')}).`,
        'error',
      );
    }
    if (rightSource === 'legend') {
      issues.push({
        severity: 'info',
        code: 'matching-legend',
        message: 'Vế phải được lấy từ chú giải trong nội dung câu hỏi (ví dụ "C = tiêu chuẩn chính").',
      });
    }
    const correct: Record<string, string> = {};
    for (const [l, r] of pairs) correct[l] = r;
    return {
      type: 'matching',
      parsed: { type: 'matching', left, right, correct, rightSource },
      gradable: true,
      issues,
    };
  }

  // ------------------------------------------------ không nhận diện được
  return unknownResult(all, issues, 'Đáp án không theo định dạng nào đã biết (chọn 1, chọn nhiều, đúng/sai, ghép cặp, sắp xếp). Cần tự đối chiếu.');
}
