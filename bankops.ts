// Kế hoạch thay đổi một ngân hàng câu hỏi: bổ sung (append) và thay thế (replace). Toàn bộ là hàm thuần, kiểm thử được trong Node.
// db.ts ghi kế hoạch vào IndexedDB trong một giao dịch duy nhất (lỗi thì hoàn tác toàn bộ).

import { mergeProgress } from './backup';
import { Candidate, DupStats, dupStats, questionKeys } from './dedupe';
import { computeStats } from './importer';
import type { Attempt, Progress } from './exam';
import { NO_TOPIC } from './topics';
import { uuid } from './uuid';
import { BankMeta, dispNo, ImportResult, Question } from './types';

// ------------------------------------------------------------------ lịch sử nhập và phiên bản

export type ImportMode = 'create' | 'append' | 'replace' | 'restore';

export interface ImportRecord {
  id: string;
  bankId: string;
  bankName: string;
  mode: ImportMode;
  at: number;
  fileName: string;
  /** số câu trong file */
  total: number;
  /** số câu thực sự được thêm vào ngân hàng */
  added: number;
  exact: number;
  review: number;
  invalid: number;
  /** số câu cần kiểm tra mà Admin quyết định không thêm */
  skipped: number;
  /** chủ đề mới được tạo bởi lần nhập này */
  topicsAdded: string[];
  versionAfter: number;
  note?: string;
}

export interface VersionRecord {
  id: string;
  bankId: string;
  /** phiên bản của ngân hàng tại thời điểm chụp (trước khi thay đổi) */
  version: number;
  at: number;
  reason: 'replace' | 'restore';
  meta: BankMeta;
  questions: Question[];
  progress: Progress[];
  attempts: Attempt[];
}

export const MAX_VERSIONS_PER_BANK = 5;
export const versionOf = (m: BankMeta) => m.version ?? 1;

// ------------------------------------------------------------------ tiện ích

export interface TopicChoice {
  /** auto: dùng chủ đề tự nhận diện (thiếu thì lấy theo tên file); existing/new: gán toàn bộ câu mới vào một chủ đề */
  mode: 'auto' | 'existing' | 'new';
  value: string;
}

export function topicFromFileName(fileName: string): string {
  const s = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s || NO_TOPIC;
}

export function resolveTopic(q: { topic: string }, choice: TopicChoice, fileName: string): string {
  if (choice.mode !== 'auto' && choice.value.trim()) return choice.value.trim();
  return q.topic && q.topic !== NO_TOPIC ? q.topic : topicFromFileName(fileName);
}

/** Tính lại thống kê của ngân hàng từ danh sách câu hỏi đầy đủ. */
export function recomputeMeta(meta: BankMeta, questions: Question[], patch: Partial<BankMeta> = {}): BankMeta {
  const flat = questions.flatMap((q) => q.issues.map((i) => ({ severity: i.severity, order: q.order })));
  const st = computeStats(questions, flat);
  return { ...meta, questionCount: st.total, byType: st.byType, needsReview: st.needsReview, topics: st.topics, ...patch };
}

// ------------------------------------------------------------------ bổ sung

export interface AppendPlan {
  baseVersion: number;
  questions: Question[];
  meta: BankMeta;
  record: ImportRecord;
  newTopics: string[];
}

export interface AppendOptions {
  fileName: string;
  importId: string;
  topic: TopicChoice;
  now?: number;
  newUuid?: () => string;
}

/**
 * Lập kế hoạch thêm các câu đã chọn. Không đụng tới câu cũ: id, uid, order, nội dung giữ nguyên.
 * Câu mới nhận order, id và số thứ tự hiển thị tiếp nối; STT gốc trong file được giữ nguyên ở `stt`.
 * Chỉ nhận câu 'new', hoặc 'conflict'/'likely' khi Admin đã chọn thêm. Câu trùng hoàn toàn và câu không hợp lệ không bao giờ được thêm.
 */
export function planAppend(meta: BankMeta, existing: Question[], candidates: Candidate[], selected: ReadonlySet<number>, opts: AppendOptions): AppendPlan {
  const now = opts.now ?? Date.now();
  const gen = opts.newUuid ?? uuid;
  const chosen = candidates.filter((c) => (c.status === 'new' || ((c.status === 'conflict' || c.status === 'likely') && c.canToggle)) && selected.has(c.index));

  let nextOrder = existing.reduce((m, q) => Math.max(m, q.order), -1) + 1;
  let nextNo = existing.reduce((m, q) => Math.max(m, dispNo(q)), 0) + 1;
  const takenIds = new Set(existing.map((q) => q.id));
  const knownTopics = new Set(existing.map((q) => q.topic));
  const newTopics: string[] = [];
  const out: Question[] = [];

  for (const c of chosen) {
    let id = `${meta.id}:${nextOrder}`;
    while (takenIds.has(id)) id = `${meta.id}:${++nextOrder}`;
    takenIds.add(id);
    const topic = resolveTopic(c.q, opts.topic, opts.fileName);
    if (!knownTopics.has(topic)) (knownTopics.add(topic), newTopics.push(topic));
    out.push({
      ...c.q,
      id,
      bankId: meta.id,
      order: nextOrder++,
      uid: gen(),
      displayNo: nextNo++,
      topic,
      topicAuto: topic,
      source: { fileName: opts.fileName, importId: opts.importId },
    });
  }

  const stats = dupStats(candidates);
  const version = versionOf(meta) + 1;
  const all = [...existing, ...out];
  const nextMeta = recomputeMeta(meta, all, { updatedAt: now, version });
  const record: ImportRecord = {
    id: opts.importId,
    bankId: meta.id,
    bankName: meta.name,
    mode: 'append',
    at: now,
    fileName: opts.fileName,
    total: stats.total,
    added: out.length,
    exact: stats.exact,
    review: stats.review,
    invalid: stats.invalid,
    skipped: stats.review - chosen.filter((c) => c.status === 'conflict' || c.status === 'likely').length,
    topicsAdded: newTopics,
    versionAfter: version,
  };
  return { baseVersion: versionOf(meta), questions: out, meta: nextMeta, record, newTopics };
}

export interface AppendSummary extends DupStats {
  willAdd: number;
  newTopics: string[];
  firstNo: number | null;
  lastNo: number | null;
}

/** Số liệu xem trước nhanh khi Admin tick/bỏ tick từng câu. */
export function appendSummary(meta: BankMeta, existing: Question[], candidates: Candidate[], selected: ReadonlySet<number>, opts: AppendOptions): AppendSummary {
  const plan = planAppend(meta, existing, candidates, selected, opts);
  const nums = plan.questions.map((q) => q.displayNo!);
  return { ...dupStats(candidates), willAdd: plan.questions.length, newTopics: plan.newTopics, firstNo: nums.length ? nums[0] : null, lastNo: nums.length ? nums[nums.length - 1] : null };
}

// ------------------------------------------------------------------ thay thế

export interface ReplacePlan {
  newVersion: number;
  questions: Question[];
  progress: Progress[];
  attempts: Attempt[];
  /** id bài làm đang dở không thể tiếp tục (có câu không còn trong ngân hàng mới) nên bị bỏ */
  droppedAttemptIds: string[];
  meta: BankMeta;
  record: ImportRecord;
  report: {
    matched: number; // câu cũ có mặt trong file mới (giữ lại tiến độ)
    removed: number; // câu cũ không còn trong file mới
    added: number; // câu chỉ có ở file mới
    progressKept: number;
    attemptsKept: number;
    attemptsDropped: number;
  };
}

/**
 * Thay toàn bộ câu hỏi bằng file mới nhưng cố giữ dữ liệu cá nhân: câu nào có nội dung, phương án, đáp án giống hệt câu cũ
 * thì mang theo uid, tiến độ (đúng/sai/yêu thích) và các tham chiếu trong bài làm. Id câu mới có dạng `bank:v<n>:<order>` nên không bao giờ
 * trùng với id cũ còn sót trong bài làm. Bài đã nộp được giữ (kết quả đã lưu sẵn); bài đang làm dở có câu bị loại sẽ bị bỏ.
 */
export function planReplace(
  meta: BankMeta,
  oldQuestions: Question[],
  oldProgress: Progress[],
  oldAttempts: Attempt[],
  result: ImportResult,
  opts: { fileName: string; importId: string; now?: number; newUuid?: () => string },
): ReplacePlan {
  const now = opts.now ?? Date.now();
  const gen = opts.newUuid ?? uuid;
  const version = versionOf(meta) + 1;

  const oldByFp = new Map<string, Question>();
  for (const q of oldQuestions) {
    const k = questionKeys(q).full;
    if (!oldByFp.has(k)) oldByFp.set(k, q);
  }
  const idMap = new Map<string, string>(); // id cũ -> id mới
  const oldFpOf = new Map<string, string>();
  for (const q of oldQuestions) oldFpOf.set(q.id, questionKeys(q).full);

  const questions: Question[] = [];
  const newByFp = new Map<string, Question>();
  result.questions.forEach((pq, i) => {
    const k = questionKeys(pq).full;
    const match = oldByFp.get(k);
    const q: Question = {
      ...pq,
      order: i,
      id: `${meta.id}:v${version}:${i}`,
      bankId: meta.id,
      uid: match?.uid ?? gen(),
      source: { fileName: opts.fileName, importId: opts.importId },
    };
    questions.push(q);
    if (!newByFp.has(k)) newByFp.set(k, q);
  });
  for (const q of oldQuestions) {
    const n = newByFp.get(oldFpOf.get(q.id)!);
    if (n) idMap.set(q.id, n.id);
  }

  const progressById = new Map<string, Progress>();
  for (const p of oldProgress) {
    const nid = idMap.get(p.id);
    if (!nid) continue;
    const np = { ...p, id: nid, bankId: meta.id };
    const prev = progressById.get(nid);
    progressById.set(nid, prev ? mergeProgress(prev, np) : np);
  }

  const attempts: Attempt[] = [];
  const dropped: string[] = [];
  for (const a of oldAttempts) {
    const remapped = a.slots.map((s) => ({ ...s, qid: idMap.get(s.qid) ?? s.qid }));
    if (a.status === 'in-progress' && a.slots.some((s) => !idMap.has(s.qid))) {
      dropped.push(a.id);
      continue;
    }
    attempts.push({ ...a, slots: remapped });
  }

  const matched = idMap.size;
  const nextMeta = recomputeMeta(meta, questions, {
    fileName: opts.fileName,
    sheetName: result.layout.sheetName,
    updatedAt: now,
    version,
  });
  const record: ImportRecord = {
    id: opts.importId,
    bankId: meta.id,
    bankName: meta.name,
    mode: 'replace',
    at: now,
    fileName: opts.fileName,
    total: result.stats.total,
    added: questions.length,
    exact: 0,
    review: result.stats.needsReview,
    invalid: result.stats.errors,
    skipped: 0,
    topicsAdded: [],
    versionAfter: version,
    note: `Thay ${oldQuestions.length} câu cũ; giữ tiến độ của ${progressById.size} câu; bản cũ lưu thành phiên bản ${versionOf(meta)}.`,
  };
  return {
    newVersion: version,
    questions,
    progress: [...progressById.values()],
    attempts,
    droppedAttemptIds: dropped,
    meta: nextMeta,
    record,
    report: {
      matched,
      removed: oldQuestions.length - new Set(oldQuestions.filter((q) => idMap.has(q.id)).map((q) => q.id)).size,
      added: questions.filter((q) => !oldByFp.has(questionKeys(q).full)).length,
      progressKept: progressById.size,
      attemptsKept: attempts.length,
      attemptsDropped: dropped.length,
    },
  };
}
