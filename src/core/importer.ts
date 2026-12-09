// Nhận diện sheet/cột, đọc từng dòng, phân loại và kiểm tra dữ liệu.

import { classify } from './classify';
import { deriveTopic, groupTopics } from './topics';
import {
  ColumnMap,
  ColumnRole,
  FlatIssue,
  ImportResult,
  ImportStats,
  Issue,
  ParsedQuestion,
  QuestionType,
  SheetData,
  SheetLayout,
  TYPE_ORDER,
  WorkbookData,
} from './types';
import { ImportError } from './xlsx';

export const normText = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, ' ')
    .trim();

function roleOf(header: string): ColumnRole | null {
  const h = normText(header);
  if (!h) return null;
  if (/^(stt|so thu tu|so tt|tt|no|#|id|ma cau|so cau|cau so)$/.test(h)) return 'stt';
  if (/lua chon|phuong an|option|choice/.test(h)) return 'options';
  if (/^(dap an|dap an dung|dap an chuan|dap an dung nhat|correct|correct answer|answer|key|ket qua)$/.test(h) || /dap an dung/.test(h))
    return 'answer';
  if (/giai thich|loi giai|explanation|huong dan giai/.test(h)) return 'explanation';
  if (/trich dan|tai lieu|nguon|tham khao|source|reference/.test(h)) return 'citation';
  if (/^(chu de|nhom|chuong|bai|topic|category|phan|nhom chu de)$/.test(h) || /chu de/.test(h)) return 'topic';
  if (/cau hoi|noi dung|question|de bai|^de$/.test(h)) return 'question';
  return null;
}

export function mapHeaders(headers: string[]): Partial<ColumnMap> {
  const map: Partial<ColumnMap> = {};
  headers.forEach((h, i) => {
    const r = roleOf(h);
    if (r && map[r] === undefined) map[r] = i;
  });
  return map;
}

const isValidMap = (m: Partial<ColumnMap>): m is ColumnMap => m.question !== undefined && m.answer !== undefined;

function scanSheet(sheet: SheetData): { headerRow: number; map: ColumnMap; headers: string[]; score: number } | null {
  const limit = Math.min(sheet.rows.length, 15);
  let best: { headerRow: number; map: ColumnMap; headers: string[]; score: number } | null = null;
  for (let r = 0; r < limit; r++) {
    const headers = sheet.rows[r] ?? [];
    const map = mapHeaders(headers);
    if (!isValidMap(map)) continue;
    const score = Object.keys(map).length;
    if (!best || score > best.score) best = { headerRow: r + 1, map, headers, score };
  }
  return best;
}

export interface LayoutDetection {
  layout: SheetLayout | null;
  /** Nếu không nhận diện được tự động: sheet gợi ý và các tiêu đề để người dùng ánh xạ tay */
  fallbackSheet: string;
}

export function detectLayout(wb: WorkbookData): LayoutDetection {
  const preferred = wb.sheets.find((s) => normText(s.name) === 'cau hoi');
  if (preferred) {
    const sc = scanSheet(preferred);
    if (sc) {
      return {
        layout: { sheetName: preferred.name, headerRow: sc.headerRow, columns: sc.map, headers: sc.headers, method: 'sheet-name' },
        fallbackSheet: preferred.name,
      };
    }
  }
  let best: { sheet: SheetData; sc: NonNullable<ReturnType<typeof scanSheet>> } | null = null;
  for (const s of wb.sheets) {
    const sc = scanSheet(s);
    if (!sc) continue;
    if (!best || sc.score > best.sc.score || (sc.score === best.sc.score && s.rows.length > best.sheet.rows.length)) best = { sheet: s, sc };
  }
  if (best) {
    return {
      layout: {
        sheetName: best.sheet.name,
        headerRow: best.sc.headerRow,
        columns: best.sc.map,
        headers: best.sc.headers,
        method: 'header-scan',
      },
      fallbackSheet: best.sheet.name,
    };
  }
  const biggest = [...wb.sheets].sort((a, b) => b.rows.length - a.rows.length)[0];
  return { layout: null, fallbackSheet: (preferred ?? biggest).name };
}

export function manualLayout(sheet: SheetData, headerRow: number, columns: ColumnMap): SheetLayout {
  return { sheetName: sheet.name, headerRow, columns, headers: sheet.rows[headerRow - 1] ?? [], method: 'manual' };
}

function hashStr(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const cell = (row: string[], i: number | undefined) => (i === undefined ? '' : (row[i] ?? '').trim());

export function parseSheet(sheet: SheetData, layout: SheetLayout): ImportResult {
  const cols = layout.columns;
  const fileIssues: Issue[] = [];
  const questions: ParsedQuestion[] = [];
  let empty = 0;
  let rowsRead = 0;
  const firstSttRow = new Map<number, number>();

  for (let r = layout.headerRow; r < sheet.rows.length; r++) {
    const row = sheet.rows[r] ?? [];
    const used = [cols.stt, cols.question, cols.options, cols.answer, cols.explanation, cols.citation, cols.topic];
    if (used.every((i) => cell(row, i) === '')) {
      empty++;
      continue;
    }
    rowsRead++;
    const text = cell(row, cols.question);
    const optionsRaw = cell(row, cols.options);
    const answerRaw = cell(row, cols.answer);
    const explanation = cell(row, cols.explanation);
    const citation = cell(row, cols.citation);
    const sttRaw = cell(row, cols.stt);
    const issues: Issue[] = [];

    let stt: number | null = null;
    const sm = /^\D*(\d+)\D*$/.exec(sttRaw);
    if (sm) stt = parseInt(sm[1], 10);
    if (cols.stt === undefined) {
      stt = questions.length + 1;
    } else if (stt === null) {
      issues.push({
        severity: 'warning',
        code: 'stt-invalid',
        message: sttRaw ? `STT "${sttRaw}" không phải số.` : 'Thiếu STT.',
      });
      stt = questions.length + 1;
    } else if (firstSttRow.has(stt)) {
      issues.push({
        severity: 'warning',
        code: 'stt-duplicate',
        message: `Trùng STT ${stt} (đã xuất hiện ở dòng ${firstSttRow.get(stt)}).`,
      });
    } else {
      firstSttRow.set(stt, r + 1);
    }

    let type: QuestionType;
    let c: ReturnType<typeof classify>;
    if (!text) {
      issues.push({ severity: 'error', code: 'missing-question', message: 'Thiếu nội dung câu hỏi.' });
    }
    c = classify(text, optionsRaw, answerRaw);
    type = c.type;
    issues.push(...c.issues);
    if (!explanation) issues.push({ severity: 'info', code: 'missing-explanation', message: 'Không có giải thích.' });
    if (!citation) issues.push({ severity: 'info', code: 'missing-citation', message: 'Không có trích dẫn tài liệu.' });

    const gradable = c.gradable && !!text;
    const topicCol = cell(row, cols.topic);
    questions.push({
      order: questions.length,
      stt,
      sttRaw,
      row: r + 1,
      text,
      optionsRaw,
      answerRaw,
      explanation,
      citation,
      type,
      parsed: c.parsed,
      gradable,
      topic: topicCol,
      topicAuto: topicCol,
      issues,
      hash: hashStr([text, optionsRaw, answerRaw].join('\u0001')),
    });
  }

  if (questions.length === 0) {
    throw new ImportError(
      'no-rows',
      `Không tìm thấy dòng dữ liệu nào bên dưới dòng tiêu đề (dòng ${layout.headerRow}) của sheet "${layout.sheetName}".`,
      'Kiểm tra lại sheet đã chọn hoặc dòng tiêu đề.',
    );
  }
  if (cols.stt === undefined) {
    fileIssues.push({ severity: 'info', code: 'no-stt-column', message: 'Không có cột STT; hệ thống đánh số theo thứ tự dòng.' });
  }
  if (cols.options === undefined) {
    fileIssues.push({
      severity: 'warning',
      code: 'no-options-column',
      message: 'Không nhận diện được cột lựa chọn đáp án; chỉ các câu điền khuyết mới nhận diện được.',
    });
  }

  // Chủ đề
  const hasTopicCol = cols.topic !== undefined && questions.some((q) => q.topic);
  if (hasTopicCol) {
    for (const q of questions) {
      if (!q.topic) q.topic = q.topicAuto = 'Chưa phân nhóm';
    }
  } else {
    const names = groupTopics(questions.map((q) => deriveTopic(q.citation)));
    questions.forEach((q, i) => {
      q.topic = q.topicAuto = names[i];
    });
    if (names.every((n) => n === 'Chưa phân nhóm')) {
      fileIssues.push({
        severity: 'info',
        code: 'no-topics',
        message: 'Không có cột chủ đề và không suy ra được chủ đề từ trích dẫn tài liệu; bạn có thể tự đặt nhóm trong trang Ngân hàng câu hỏi.',
      });
    }
  }

  const issues: FlatIssue[] = [];
  for (const q of questions) for (const i of q.issues) issues.push({ ...i, row: q.row, stt: q.stt, order: q.order });

  return {
    layout,
    questions,
    rowsRead,
    emptyRowsSkipped: empty,
    fileIssues,
    issues,
    stats: computeStats(questions, issues),
  };
}

export function computeStats(questions: ParsedQuestion[], issues: { severity: string; order: number }[]): ImportStats {
  const byType = Object.fromEntries(TYPE_ORDER.map((t) => [t, 0])) as Record<QuestionType, number>;
  const topics = new Map<string, number>();
  let gradable = 0;
  for (const q of questions) {
    byType[q.type]++;
    if (q.gradable) gradable++;
    topics.set(q.topic, (topics.get(q.topic) ?? 0) + 1);
  }
  const reviewOrders = new Set<number>();
  let errors = 0;
  let warnings = 0;
  let infos = 0;
  for (const i of issues) {
    if (i.severity === 'error') errors++;
    else if (i.severity === 'warning') warnings++;
    else infos++;
    if (i.severity !== 'info') reviewOrders.add(i.order);
  }
  return {
    total: questions.length,
    byType,
    gradable,
    needsReview: questions.filter((q) => !q.gradable || reviewOrders.has(q.order)).length,
    errors,
    warnings,
    infos,
    topics: [...topics.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
  };
}

/** Phân tích toàn bộ workbook (đã đọc) và trả về kết quả hoặc yêu cầu ánh xạ thủ công. */
export function analyzeWorkbook(wb: WorkbookData): { result?: ImportResult; detection: LayoutDetection } {
  const detection = detectLayout(wb);
  if (!detection.layout) return { detection };
  const sheet = wb.sheets.find((s) => s.name === detection.layout!.sheetName)!;
  return { result: parseSheet(sheet, detection.layout), detection };
}
