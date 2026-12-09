// Sao lưu và khôi phục dữ liệu học tập. Toàn bộ logic ở đây là hàm thuần (không đụng IndexedDB)
// nên kiểm thử được trong Node; db.ts chỉ việc đọc dữ liệu vào và ghi kế hoạch ra.

import type { Attempt, Progress } from './exam';
import type { BankMeta, Question } from './types';

export const APP_TAG = 'on-thi-trac-nghiem';
import type { ImportRecord } from './bankops';
import { DriveResource, sanitizeResource } from './drive';

export const BACKUP_FORMAT = 1;
/** Các thiết lập cá nhân được sao lưu (khóa trong kho kv). */
export const SETTING_KEYS = ['lastConfig'] as const;

export interface BackupBank {
  meta: BankMeta;
  /** Dấu vân tay nội dung câu hỏi lúc xuất, dùng để nhận ra ngân hàng có còn giống bản trong máy hay không. */
  signature: string;
  questions: Question[];
}

export interface BackupFile {
  app: typeof APP_TAG;
  format: number;
  exportedAt: string;
  banks: BackupBank[];
  attempts: Attempt[];
  progress: Progress[];
  settings: Record<string, unknown>;
  /** lịch sử nhập câu hỏi (tùy chọn, bản sao lưu cũ không có) */
  imports?: ImportRecord[];
  /** tài liệu Google Drive (tùy chọn; chỉ có khi sao lưu toàn bộ) */
  drive?: DriveResource[];
}

export interface RawData {
  banks: BankMeta[];
  questions: Question[];
  attempts: Attempt[];
  progress: Progress[];
  settings: Record<string, unknown>;
  imports?: ImportRecord[];
  drive?: DriveResource[];
}

/** FNV-1a 32 bit trên phần nội dung gốc của câu hỏi (không gồm chủ đề vì người dùng có thể đổi nhóm). */
export function fingerprint(questions: Question[]): string {
  let h = 0x811c9dc5;
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    h ^= 0x1f;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  const sorted = [...questions].sort((a, b) => a.order - b.order);
  for (const q of sorted) {
    feed(String(q.order));
    feed(q.text);
    feed(q.optionsRaw);
    feed(q.answerRaw);
  }
  return `${sorted.length}-${h.toString(16).padStart(8, '0')}`;
}

// ------------------------------------------------------------------ xuất

export function buildBackup(raw: RawData, bankIds?: string[], now = new Date()): BackupFile {
  const want = bankIds ? new Set(bankIds) : null;
  const banks = raw.banks.filter((b) => !want || want.has(b.id));
  const ids = new Set(banks.map((b) => b.id));
  const settings: Record<string, unknown> = {};
  for (const k of SETTING_KEYS) if (raw.settings[k] !== undefined) settings[k] = raw.settings[k];
  return {
    app: APP_TAG,
    format: BACKUP_FORMAT,
    exportedAt: now.toISOString(),
    banks: banks.map((meta) => {
      const questions = raw.questions.filter((q) => q.bankId === meta.id).sort((a, b) => a.order - b.order);
      return { meta, signature: fingerprint(questions), questions };
    }),
    attempts: raw.attempts.filter((a) => ids.has(a.bankId)),
    progress: raw.progress.filter((p) => ids.has(p.bankId)),
    settings,
    imports: (raw.imports ?? []).filter((r) => ids.has(r.bankId)),
    ...(want ? {} : { drive: raw.drive ?? [] }),
  };
}

export const backupFileName = (now = new Date()) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `on-thi-trac-nghiem-sao-luu-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json`;
};

// ------------------------------------------------------------------ đọc và kiểm tra file

export type ParseResult =
  | { ok: true; backup: BackupFile; warnings: string[] }
  | { ok: false; error: string; hint: string };

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === 'string';

export function parseBackup(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'File này không phải là bản sao lưu hợp lệ (không đọc được dưới dạng JSON).', hint: 'Hãy chọn đúng file .json do chức năng "Tải bản sao lưu" tạo ra. Nếu file Excel câu hỏi, hãy nhập ở trang Tổng quan.' };
  }
  if (!isObj(raw) || raw.app !== APP_TAG) {
    return { ok: false, error: 'File JSON này không phải bản sao lưu của ứng dụng Ôn thi trắc nghiệm.', hint: 'Chỉ nhập được file do chính ứng dụng này tạo ra.' };
  }
  if (typeof raw.format !== 'number' || raw.format < 1) {
    return { ok: false, error: 'Bản sao lưu thiếu thông tin phiên bản định dạng.', hint: 'File có thể đã bị chỉnh sửa. Hãy dùng bản sao lưu gốc.' };
  }
  if (raw.format > BACKUP_FORMAT) {
    return { ok: false, error: `Bản sao lưu dùng định dạng mới hơn (${raw.format}) so với ứng dụng này (${BACKUP_FORMAT}).`, hint: 'Hãy mở bằng phiên bản ứng dụng mới hơn.' };
  }
  if (!Array.isArray(raw.banks)) {
    return { ok: false, error: 'Bản sao lưu không có danh sách ngân hàng câu hỏi.', hint: 'File có thể đã bị chỉnh sửa hoặc bị cắt dở. Hãy dùng bản sao lưu gốc.' };
  }

  const warnings: string[] = [];
  const banks: BackupBank[] = [];
  let badBanks = 0;
  let badQuestions = 0;
  for (const b of raw.banks) {
    const meta = isObj(b) && isObj(b.meta) ? b.meta : null;
    if (!isObj(b) || !meta || !isStr(meta.id) || !isStr(meta.name) || !Array.isArray(b.questions)) {
      badBanks++;
      continue;
    }
    const bankId = meta.id;
    const questions: Question[] = [];
    for (const q of b.questions) {
      if (isObj(q) && isStr(q.id) && q.bankId === bankId && isStr(q.text) && typeof q.order === 'number' && isObj(q.parsed) && isStr(q.parsed.type) && isStr(q.type)) {
        questions.push(q as unknown as Question);
      } else badQuestions++;
    }
    if (questions.length === 0) {
      badBanks++;
      continue;
    }
    const sig = fingerprint(questions);
    if (isStr(b.signature) && b.signature !== sig) warnings.push(`Nội dung câu hỏi của "${meta.name}" không khớp dấu vân tay ghi trong file (có thể file đã bị chỉnh sửa).`);
    banks.push({ meta: { ...(meta as unknown as BankMeta), questionCount: questions.length }, signature: sig, questions });
  }
  if (badBanks) warnings.push(`Bỏ qua ${badBanks} ngân hàng bị hỏng hoặc không có câu hỏi hợp lệ.`);
  if (badQuestions) warnings.push(`Bỏ qua ${badQuestions} câu hỏi có cấu trúc không hợp lệ.`);
  if (banks.length === 0) {
    return { ok: false, error: 'Bản sao lưu không chứa ngân hàng câu hỏi hợp lệ nào.', hint: 'File có thể bị hỏng. Hãy dùng bản sao lưu khác.' };
  }

  const qids = new Map(banks.map((b) => [b.meta.id, new Set(b.questions.map((q) => q.id))]));
  const attempts: Attempt[] = [];
  let badAttempts = 0;
  for (const a of Array.isArray(raw.attempts) ? raw.attempts : []) {
    if (isObj(a) && isStr(a.id) && isStr(a.bankId) && qids.has(a.bankId) && Array.isArray(a.slots) && Array.isArray(a.answers) && a.answers.length === a.slots.length && (a.status === 'submitted' || a.status === 'in-progress')) {
      attempts.push(a as unknown as Attempt);
    } else badAttempts++;
  }
  if (badAttempts) warnings.push(`Bỏ qua ${badAttempts} bài làm không hợp lệ hoặc thuộc ngân hàng không có trong file.`);

  const progress: Progress[] = [];
  let badProgress = 0;
  for (const p of Array.isArray(raw.progress) ? raw.progress : []) {
    if (isObj(p) && isStr(p.id) && isStr(p.bankId) && qids.get(p.bankId)?.has(p.id)) progress.push(p as unknown as Progress);
    else badProgress++;
  }
  if (badProgress) warnings.push(`Bỏ qua ${badProgress} bản ghi tiến độ không khớp với câu hỏi nào.`);

  const settings: Record<string, unknown> = {};
  if (isObj(raw.settings)) for (const k of SETTING_KEYS) if (raw.settings[k] !== undefined) settings[k] = raw.settings[k];

  const imports: ImportRecord[] = [];
  for (const r of Array.isArray(raw.imports) ? raw.imports : []) {
    if (isObj(r) && isStr(r.id) && isStr(r.bankId) && qids.has(r.bankId) && typeof r.at === 'number' && isStr(r.mode)) imports.push(r as unknown as ImportRecord);
  }
  const drive: DriveResource[] = [];
  let badDrive = 0;
  for (const r of Array.isArray(raw.drive) ? raw.drive : []) {
    const ok = sanitizeResource(r);
    if (ok) drive.push(ok);
    else badDrive++;
  }
  if (badDrive) warnings.push(`Bỏ qua ${badDrive} tài liệu Google Drive có liên kết không hợp lệ.`);

  return {
    ok: true,
    warnings,
    backup: { app: APP_TAG, format: raw.format, exportedAt: isStr(raw.exportedAt) ? raw.exportedAt : '', banks, attempts, progress, settings, imports, drive },
  };
}

// ------------------------------------------------------------------ kế hoạch nhập

export type ImportMode = 'merge' | 'replace';
export type BankAction = 'add' | 'merge' | 'copy';

export interface BankReport {
  name: string;
  action: BankAction;
  questions: number;
  attempts: number;
  progress: number;
}

export interface ImportPlan {
  mode: ImportMode;
  /** true: xóa sạch dữ liệu hiện có trước khi ghi */
  clearFirst: boolean;
  banks: BankMeta[];
  questions: Question[];
  attempts: Attempt[];
  progress: Progress[];
  settings: Record<string, unknown>;
  report: BankReport[];
  imports: ImportRecord[];
  drive: DriveResource[];
}

export interface LocalState {
  banks: BankMeta[];
  /** bankId -> dấu vân tay câu hỏi hiện có trong máy */
  signatures: Record<string, string>;
  attemptIds: Set<string>;
  importIds: Set<string>;
  driveIds: Set<string>;
  progress: Record<string, Progress>;
  settings: Record<string, unknown>;
}

export function localStateFrom(raw: RawData): LocalState {
  const sig: Record<string, string> = {};
  for (const b of raw.banks) sig[b.id] = fingerprint(raw.questions.filter((q) => q.bankId === b.id));
  return {
    banks: raw.banks,
    signatures: sig,
    attemptIds: new Set(raw.attempts.map((a) => a.id)),
    importIds: new Set((raw.imports ?? []).map((r) => r.id)),
    driveIds: new Set((raw.drive ?? []).map((r) => r.id)),
    progress: Object.fromEntries(raw.progress.map((p) => [p.id, p])),
    settings: raw.settings,
  };
}

/** Gộp hai bản ghi tiến độ của cùng một câu: số lượt lấy giá trị lớn hơn (tránh cộng đôi khi cùng một lịch sử). */
export function mergeProgress(a: Progress, b: Progress): Progress {
  const newer = b.lastAt > a.lastAt ? b : a;
  const clearedAt = Math.max(a.clearedAt ?? 0, b.clearedAt ?? 0);
  return {
    ...a,
    attempts: Math.max(a.attempts, b.attempts),
    correct: Math.max(a.correct, b.correct),
    wrong: Math.max(a.wrong, b.wrong),
    manual: Math.max(a.manual, b.manual),
    last: newer.last,
    lastAt: newer.lastAt,
    favorite: a.favorite || b.favorite,
    inReview: a.inReview || b.inReview,
    ...(clearedAt ? { clearedAt } : {}),
  };
}

export function planImport(backup: BackupFile, local: LocalState, mode: ImportMode, genId: (prefix: string) => string, now = Date.now()): ImportPlan {
  const plan: ImportPlan = { mode, clearFirst: mode === 'replace', banks: [], questions: [], attempts: [], progress: [], settings: {}, report: [], imports: [], drive: [] };

  for (const bb of backup.banks) {
    const id = bb.meta.id;
    const attempts = backup.attempts.filter((a) => a.bankId === id);
    const progress = backup.progress.filter((p) => p.bankId === id);
    const exists = mode === 'merge' && local.banks.some((b) => b.id === id);

    if (!exists) {
      plan.banks.push(bb.meta);
      plan.questions.push(...bb.questions);
      plan.attempts.push(...attempts);
      plan.progress.push(...progress);
      plan.imports.push(...(backup.imports ?? []).filter((r) => r.bankId === id && !local.importIds.has(r.id)));
      plan.report.push({ name: bb.meta.name, action: 'add', questions: bb.questions.length, attempts: attempts.length, progress: progress.length });
    } else if (local.signatures[id] === bb.signature) {
      // cùng một bộ câu hỏi: chỉ bổ sung dữ liệu học tập, không đụng tới câu hỏi
      const newAttempts = attempts.filter((a) => !local.attemptIds.has(a.id));
      const merged = progress.map((p) => (local.progress[p.id] ? mergeProgress(local.progress[p.id], p) : p));
      plan.attempts.push(...newAttempts);
      plan.progress.push(...merged);
      plan.imports.push(...(backup.imports ?? []).filter((r) => r.bankId === id && !local.importIds.has(r.id)));
      plan.report.push({ name: bb.meta.name, action: 'merge', questions: 0, attempts: newAttempts.length, progress: merged.length });
    } else {
      // cùng mã nhưng câu hỏi trong máy đã khác: nhập thành một ngân hàng mới để không làm sai lệch tiến độ
      const nid = genId('b');
      const meta: BankMeta = { ...bb.meta, id: nid, name: `${bb.meta.name} (khôi phục)`, updatedAt: now };
      const qid = (old: string) => nid + old.slice(id.length);
      plan.banks.push(meta);
      plan.questions.push(...bb.questions.map((q) => ({ ...q, id: qid(q.id), bankId: nid })));
      plan.attempts.push(...attempts.map((a) => ({ ...a, id: genId('a'), bankId: nid, slots: a.slots.map((s) => ({ ...s, qid: qid(s.qid) })) })));
      plan.progress.push(...progress.map((p) => ({ ...p, id: qid(p.id), bankId: nid })));
      plan.report.push({ name: meta.name, action: 'copy', questions: bb.questions.length, attempts: attempts.length, progress: progress.length });
    }
  }

  plan.drive = (backup.drive ?? []).filter((r) => mode === 'replace' || !local.driveIds.has(r.id));

  for (const k of SETTING_KEYS) {
    if (backup.settings[k] === undefined) continue;
    if (mode === 'replace' || local.settings[k] === undefined) plan.settings[k] = backup.settings[k];
  }
  return plan;
}

export const ACTION_LABEL: Record<BankAction, string> = {
  add: 'Thêm mới',
  merge: 'Bổ sung lịch sử và tiến độ',
  copy: 'Nhập thành ngân hàng mới (nội dung khác bản trong máy)',
};
