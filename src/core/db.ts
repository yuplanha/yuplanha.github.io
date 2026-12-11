// Lưu trữ bằng IndexedDB (thay cho Dexie vì môi trường phát triển không có mạng để cài thêm thư viện).
// Các store attempts / progress đã được tạo sẵn cho các giai đoạn sau (lịch sử thi, đúng/sai, yêu thích).

import type { BankMeta, ImportResult, Question } from './types';
import { computeStats } from './importer';
import { uuid } from './uuid';
import { AppendPlan, ImportRecord, MAX_VERSIONS_PER_BANK, planReplace, recomputeMeta, ReplacePlan, versionOf, VersionRecord } from './bankops';

const DB_NAME = 'on-thi-trac-nghiem';
const DB_VERSION = 2;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      const oldVersion = ev.oldVersion;
      if (!db.objectStoreNames.contains('banks')) db.createObjectStore('banks', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('questions')) {
        const s = db.createObjectStore('questions', { keyPath: 'id' });
        s.createIndex('bankId', 'bankId');
      }
      if (!db.objectStoreNames.contains('attempts')) {
        const s = db.createObjectStore('attempts', { keyPath: 'id' });
        s.createIndex('bankId', 'bankId');
      }
      if (!db.objectStoreNames.contains('progress')) {
        const s = db.createObjectStore('progress', { keyPath: 'id' }); // id = questionId
        s.createIndex('bankId', 'bankId');
      }
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
      // v2: lịch sử nhập, phiên bản ngân hàng, tài liệu Google Drive. Chỉ THÊM store mới, không đụng dữ liệu cũ.
      if (!db.objectStoreNames.contains('imports')) {
        const s = db.createObjectStore('imports', { keyPath: 'id' });
        s.createIndex('bankId', 'bankId');
      }
      if (!db.objectStoreNames.contains('versions')) {
        const s = db.createObjectStore('versions', { keyPath: 'id' });
        s.createIndex('bankId', 'bankId');
      }
      if (!db.objectStoreNames.contains('drive')) db.createObjectStore('drive', { keyPath: 'id' });
      // v2: mỗi câu hỏi cũ được cấp mã UUID nội bộ (id cũ và mọi trường khác giữ nguyên)
      if (oldVersion >= 1 && oldVersion < 2 && req.transaction) {
        const cur = req.transaction.objectStore('questions').openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (!c) return;
          const q = c.value as Question;
          if (!q.uid) c.update({ ...q, uid: uuid() });
          c.continue();
        };
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Cơ sở dữ liệu đang bị chặn bởi một tab khác. Hãy đóng các tab khác của trang này.'));
  });
  return dbPromise;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Giao dịch bị hủy'));
  });

const reqP = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const newId = (p: string) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function metaFrom(
  id: string,
  name: string,
  fileName: string,
  result: ImportResult,
  createdAt: number,
): BankMeta {
  return {
    id,
    name,
    fileName,
    sheetName: result.layout.sheetName,
    createdAt,
    updatedAt: Date.now(),
    questionCount: result.questions.length,
    byType: result.stats.byType,
    needsReview: result.stats.needsReview,
    topics: result.stats.topics,
  };
}

function toQuestions(bankId: string, result: ImportResult, fileName = '', importId?: string): Question[] {
  return result.questions.map((q) => ({ ...q, id: `${bankId}:${q.order}`, bankId, uid: uuid(), source: { fileName, importId } }));
}

/**
 * Chạy một giao dịch ghi. Nếu hàm xử lý ném lỗi ở bất kỳ bước nào thì hủy toàn bộ giao dịch (rollback)
 * và ném lỗi ra ngoài: dữ liệu cũ nguyên vẹn.
 */
export async function runTx<T>(stores: string[], fn: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const db = await openDb();
  const tx = db.transaction(stores, 'readwrite');
  const fin = done(tx);
  fin.catch(() => {});
  let out: T;
  try {
    out = await fn(tx);
  } catch (e) {
    try {
      tx.abort();
    } catch {
      /* đã kết thúc */
    }
    await fin.catch(() => {});
    throw e;
  }
  await fin;
  return out;
}

const getAllByBank = <T,>(tx: IDBTransaction, store: string, bankId: string) =>
  reqP(tx.objectStore(store).index('bankId').getAll(bankId) as IDBRequest<T[]>);

export async function listBanks(): Promise<BankMeta[]> {
  const db = await openDb();
  const all = await reqP(db.transaction('banks').objectStore('banks').getAll() as IDBRequest<BankMeta[]>);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function createBank(name: string, fileName: string, result: ImportResult): Promise<BankMeta> {
  const db = await openDb();
  const id = newId('b');
  const importId = uuid();
  const meta = { ...metaFrom(id, name, fileName, result, Date.now()), version: 1 };
  void db;
  await runTx(['banks', 'questions', 'imports'], async (tx) => {
    tx.objectStore('banks').put(meta);
    const qs = tx.objectStore('questions');
    for (const q of toQuestions(id, result, fileName, importId)) qs.put(q);
    const rec: ImportRecord = {
      id: importId, bankId: id, bankName: name, mode: 'create', at: Date.now(), fileName,
      total: result.stats.total, added: result.questions.length, exact: 0, review: result.stats.needsReview,
      invalid: result.stats.errors, skipped: 0, topicsAdded: [], versionAfter: 1,
    };
    tx.objectStore('imports').put(rec);
  });
  return meta;
}

export interface RelatedCounts {
  attempts: number;
  progress: number;
}

export async function relatedCounts(bankId: string): Promise<RelatedCounts> {
  const db = await openDb();
  const tx = db.transaction(['attempts', 'progress']);
  const [attempts, progress] = await Promise.all([
    reqP(tx.objectStore('attempts').index('bankId').count(bankId)),
    reqP(tx.objectStore('progress').index('bankId').count(bankId)),
  ]);
  return { attempts, progress };
}

async function deleteByBank(tx: IDBTransaction, stores: string[], bankId: string) {
  for (const s of stores) {
    const store = tx.objectStore(s);
    const keys = await reqP(store.index('bankId').getAllKeys(bankId));
    for (const k of keys) store.delete(k);
  }
}

async function snapshotCurrent(tx: IDBTransaction, meta: BankMeta, reason: VersionRecord['reason']): Promise<VersionRecord> {
  const [questions, progress, attempts] = await Promise.all([
    getAllByBank<Question>(tx, 'questions', meta.id),
    getAllByBank<Progress>(tx, 'progress', meta.id),
    getAllByBank<Attempt>(tx, 'attempts', meta.id),
  ]);
  const snap: VersionRecord = { id: uuid(), bankId: meta.id, version: versionOf(meta), at: Date.now(), reason, meta, questions, progress, attempts };
  const vs = tx.objectStore('versions');
  vs.put(snap);
  // chỉ giữ MAX_VERSIONS_PER_BANK bản gần nhất
  const all = (await getAllByBank<VersionRecord>(tx, 'versions', meta.id)).sort((x, y) => y.at - x.at);
  for (const old of all.slice(MAX_VERSIONS_PER_BANK)) vs.delete(old.id);
  return snap;
}

export interface ReplaceOutcome {
  meta: BankMeta;
  report: ReplacePlan['report'];
}

/**
 * Thay thế câu hỏi của ngân hàng bằng file mới, KHÔNG mất dữ liệu: bản cũ được lưu thành một phiên bản có thể khôi phục;
 * tiến độ và bài làm của những câu giống hệt được mang sang; mọi thứ nằm trong một giao dịch (lỗi thì hoàn tác).
 */
export async function replaceBank(bankId: string, fileName: string, result: ImportResult, name?: string): Promise<ReplaceOutcome> {
  return runTx(['banks', 'questions', 'attempts', 'progress', 'versions', 'imports'], async (tx) => {
    const old = await reqP(tx.objectStore('banks').get(bankId) as IDBRequest<BankMeta | undefined>);
    if (!old) throw new Error('Không tìm thấy ngân hàng cần thay thế.');
    const [oq, op, oa] = await Promise.all([
      getAllByBank<Question>(tx, 'questions', bankId),
      getAllByBank<Progress>(tx, 'progress', bankId),
      getAllByBank<Attempt>(tx, 'attempts', bankId),
    ]);
    const plan = planReplace(old, oq, op, oa, result, { fileName, importId: uuid() });
    await snapshotCurrent(tx, old, 'replace');
    await deleteByBank(tx, ['questions', 'attempts', 'progress'], bankId);
    const meta = name ? { ...plan.meta, name } : plan.meta;
    tx.objectStore('banks').put(meta);
    for (const q of plan.questions) tx.objectStore('questions').put(q);
    for (const p of plan.progress) tx.objectStore('progress').put(p);
    for (const a of plan.attempts) tx.objectStore('attempts').put(a);
    tx.objectStore('imports').put(plan.record);
    return { meta, report: plan.report };
  });
}

/** Ghi kế hoạch bổ sung. Chỉ THÊM câu mới; câu cũ, tiến độ và lịch sử không bị chạm tới. Lỗi giữa chừng thì hoàn tác toàn bộ. */
export async function appendQuestions(plan: AppendPlan): Promise<BankMeta> {
  return runTx(['banks', 'questions', 'imports'], async (tx) => {
    const cur = await reqP(tx.objectStore('banks').get(plan.meta.id) as IDBRequest<BankMeta | undefined>);
    if (!cur) throw new Error('Ngân hàng không còn tồn tại.');
    if (versionOf(cur) !== plan.baseVersion) throw new Error('Ngân hàng vừa được thay đổi ở nơi khác (tab hoặc thiết bị khác). Hãy mở lại và thử nhập lần nữa.');
    const qs = tx.objectStore('questions');
    for (const q of plan.questions) qs.add(q); // add: nếu trùng id thì lỗi, không bao giờ ghi đè câu cũ
    tx.objectStore('banks').put(plan.meta);
    tx.objectStore('imports').put(plan.record);
    return plan.meta;
  });
}

export async function listImports(bankId?: string): Promise<ImportRecord[]> {
  const db = await openDb();
  const store = db.transaction('imports').objectStore('imports');
  const all = await reqP((bankId ? store.index('bankId').getAll(bankId) : store.getAll()) as IDBRequest<ImportRecord[]>);
  return all.sort((a, b) => b.at - a.at);
}

export type VersionInfo = Pick<VersionRecord, 'id' | 'bankId' | 'version' | 'at' | 'reason'> & { questionCount: number; fileName: string };

export async function listVersions(bankId: string): Promise<VersionInfo[]> {
  const db = await openDb();
  const all = await reqP(db.transaction('versions').objectStore('versions').index('bankId').getAll(bankId) as IDBRequest<VersionRecord[]>);
  return all
    .sort((a, b) => b.at - a.at)
    .map((v) => ({ id: v.id, bankId: v.bankId, version: v.version, at: v.at, reason: v.reason, questionCount: v.questions.length, fileName: v.meta.fileName }));
}

/** Khôi phục một phiên bản cũ. Trạng thái hiện tại được chụp lại trước nên việc khôi phục cũng hoàn tác được. */
export async function restoreVersion(versionId: string): Promise<BankMeta> {
  return runTx(['banks', 'questions', 'attempts', 'progress', 'versions', 'imports'], async (tx) => {
    const snap = await reqP(tx.objectStore('versions').get(versionId) as IDBRequest<VersionRecord | undefined>);
    if (!snap) throw new Error('Không tìm thấy phiên bản này.');
    const cur = await reqP(tx.objectStore('banks').get(snap.bankId) as IDBRequest<BankMeta | undefined>);
    if (!cur) throw new Error('Ngân hàng không còn tồn tại.');
    await snapshotCurrent(tx, cur, 'restore');
    await deleteByBank(tx, ['questions', 'attempts', 'progress'], snap.bankId);
    const version = versionOf(cur) + 1;
    const meta = recomputeMeta({ ...snap.meta, version, updatedAt: Date.now() }, snap.questions);
    tx.objectStore('banks').put(meta);
    for (const q of snap.questions) tx.objectStore('questions').put(q);
    for (const p of snap.progress) tx.objectStore('progress').put(p);
    for (const a of snap.attempts) tx.objectStore('attempts').put(a);
    tx.objectStore('imports').put({
      id: uuid(), bankId: snap.bankId, bankName: meta.name, mode: 'restore', at: Date.now(), fileName: snap.meta.fileName,
      total: snap.questions.length, added: snap.questions.length, exact: 0, review: 0, invalid: 0, skipped: 0, topicsAdded: [],
      versionAfter: version, note: `Khôi phục phiên bản ${snap.version}.`,
    } satisfies ImportRecord);
    return meta;
  });
}

export async function deleteBank(bankId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['banks', 'questions', 'attempts', 'progress', 'versions', 'imports'], 'readwrite');
  const work = (async () => {
    await deleteByBank(tx, ['questions', 'attempts', 'progress', 'versions', 'imports'], bankId);
    tx.objectStore('banks').delete(bankId);
  })();
  await Promise.all([work, done(tx)]);
}

export async function getQuestions(bankId: string): Promise<Question[]> {
  const db = await openDb();
  const qs = await reqP(db.transaction('questions').objectStore('questions').index('bankId').getAll(bankId) as IDBRequest<Question[]>);
  return qs.sort((a, b) => a.order - b.order);
}

export async function renameBank(bankId: string, name: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('banks', 'readwrite');
  const store = tx.objectStore('banks');
  const m = await reqP(store.get(bankId) as IDBRequest<BankMeta | undefined>);
  if (m) store.put({ ...m, name, updatedAt: Date.now() });
  await done(tx);
}

/** Đổi chủ đề cho nhiều câu: mapping từ tên cũ -> tên mới (dùng khi đổi tên hoặc gộp nhóm). */
export async function remapTopics(bankId: string, mapping: Record<string, string>): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['banks', 'questions'], 'readwrite');
  const qStore = tx.objectStore('questions');
  const qs = await reqP(qStore.index('bankId').getAll(bankId) as IDBRequest<Question[]>);
  for (const q of qs) {
    const nt = mapping[q.topic];
    if (nt !== undefined && nt !== q.topic) qStore.put({ ...q, topic: nt });
  }
  const bStore = tx.objectStore('banks');
  const m = await reqP(bStore.get(bankId) as IDBRequest<BankMeta | undefined>);
  if (m) {
    const counts = new Map<string, number>();
    for (const q of qs) counts.set(mapping[q.topic] ?? q.topic, (counts.get(mapping[q.topic] ?? q.topic) ?? 0) + 1);
    bStore.put({
      ...m,
      updatedAt: Date.now(),
      topics: [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    });
  }
  await done(tx);
}

/** Đặt lại chủ đề về giá trị tự động nhận diện ban đầu. */
export async function resetTopics(bankId: string): Promise<void> {
  const qs = await getQuestions(bankId);
  const db = await openDb();
  const tx = db.transaction(['banks', 'questions'], 'readwrite');
  const qStore = tx.objectStore('questions');
  for (const q of qs) if (q.topic !== q.topicAuto) qStore.put({ ...q, topic: q.topicAuto });
  const bStore = tx.objectStore('banks');
  const m = await reqP(bStore.get(bankId) as IDBRequest<BankMeta | undefined>);
  if (m) {
    const stats = computeStats(
      qs.map((q) => ({ ...q, topic: q.topicAuto })),
      [],
    );
    bStore.put({ ...m, updatedAt: Date.now(), topics: stats.topics });
  }
  await done(tx);
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  const r = await reqP(db.transaction('kv').objectStore('kv').get(key) as IDBRequest<{ key: string; value: T } | undefined>);
  return r?.value;
}

export async function kvSet<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put({ key, value });
  await done(tx);
}

// ------------------------------------------------------------------ bài làm và tiến độ (Giai đoạn 2)

import type { Attempt, Progress, ProgressMap } from './exam';

export async function saveAttempt(a: Attempt): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('attempts', 'readwrite');
  tx.objectStore('attempts').put(a);
  await done(tx);
}

export async function getAttempt(id: string): Promise<Attempt | undefined> {
  const db = await openDb();
  return reqP(db.transaction('attempts').objectStore('attempts').get(id) as IDBRequest<Attempt | undefined>);
}

export async function listAttempts(bankId?: string): Promise<Attempt[]> {
  const db = await openDb();
  const store = db.transaction('attempts').objectStore('attempts');
  const all = await reqP((bankId ? store.index('bankId').getAll(bankId) : store.getAll()) as IDBRequest<Attempt[]>);
  return all.sort((a, b) => b.startedAt - a.startedAt);
}

export async function deleteAttempt(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('attempts', 'readwrite');
  tx.objectStore('attempts').delete(id);
  await done(tx);
}

export async function getProgressMap(bankId: string): Promise<ProgressMap> {
  const db = await openDb();
  const list = await reqP(db.transaction('progress').objectStore('progress').index('bankId').getAll(bankId) as IDBRequest<Progress[]>);
  return Object.fromEntries(list.map((p) => [p.id, p]));
}

export async function putProgress(list: Progress[]): Promise<void> {
  if (list.length === 0) return;
  const db = await openDb();
  const tx = db.transaction('progress', 'readwrite');
  for (const p of list) tx.objectStore('progress').put(p);
  await done(tx);
}

// ------------------------------------------------------------------ Giai đoạn 3-4: sao lưu, khôi phục, dọn dữ liệu

import type { ImportPlan, RawData } from './backup';
import { SETTING_KEYS } from './backup';

/** Đọc toàn bộ dữ liệu hiện có (dùng cho sao lưu và để lập kế hoạch khôi phục). */
export async function readAllRaw(): Promise<RawData> {
  const db = await openDb();
  const tx = db.transaction(['banks', 'questions', 'attempts', 'progress', 'kv', 'imports', 'drive']);
  const [banks, questions, attempts, progress, imports, drive] = await Promise.all([
    reqP(tx.objectStore('banks').getAll() as IDBRequest<BankMeta[]>),
    reqP(tx.objectStore('questions').getAll() as IDBRequest<Question[]>),
    reqP(tx.objectStore('attempts').getAll() as IDBRequest<Attempt[]>),
    reqP(tx.objectStore('progress').getAll() as IDBRequest<Progress[]>),
    reqP(tx.objectStore('imports').getAll() as IDBRequest<ImportRecord[]>),
    reqP(tx.objectStore('drive').getAll() as IDBRequest<DriveResource[]>),
  ]);
  const settings: Record<string, unknown> = {};
  for (const k of SETTING_KEYS) {
    const r = await reqP(tx.objectStore('kv').get(k) as IDBRequest<{ key: string; value: unknown } | undefined>);
    if (r) settings[k] = r.value;
  }
  return { banks, questions, attempts, progress, settings, imports, drive };
}

/** Ghi kế hoạch khôi phục trong một giao dịch duy nhất: lỗi giữa chừng thì không thay đổi gì. */
export async function applyImportPlan(plan: ImportPlan): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['banks', 'questions', 'attempts', 'progress', 'kv', 'imports', 'versions', 'drive'], 'readwrite');
  if (plan.clearFirst) for (const s of ['banks', 'questions', 'attempts', 'progress', 'imports', 'versions', 'drive']) tx.objectStore(s).clear();
  for (const r of plan.imports) tx.objectStore('imports').put(r);
  for (const r of plan.drive) tx.objectStore('drive').put(r);
  for (const b of plan.banks) tx.objectStore('banks').put(b);
  for (const q of plan.questions) tx.objectStore('questions').put(q);
  for (const a of plan.attempts) tx.objectStore('attempts').put(a);
  for (const p of plan.progress) tx.objectStore('progress').put(p);
  for (const [key, value] of Object.entries(plan.settings)) tx.objectStore('kv').put({ key, value });
  await done(tx);
}

/** Xóa lịch sử làm bài (giữ nguyên đúng/sai/yêu thích). bankId rỗng: mọi ngân hàng. */
export async function clearAttempts(bankId?: string): Promise<number> {
  const db = await openDb();
  const tx = db.transaction('attempts', 'readwrite');
  const store = tx.objectStore('attempts');
  const keys = await reqP((bankId ? store.index('bankId').getAllKeys(bankId) : store.getAllKeys()) as IDBRequest<IDBValidKey[]>);
  for (const k of keys) store.delete(k);
  await done(tx);
  return keys.length;
}

/** Đặt lại tiến độ đúng/sai/cần ôn. keepFavorites: giữ lại dấu yêu thích. */
export async function resetProgress(bankId: string | undefined, keepFavorites: boolean): Promise<number> {
  const db = await openDb();
  const tx = db.transaction('progress', 'readwrite');
  const store = tx.objectStore('progress');
  const list = await reqP((bankId ? store.index('bankId').getAll(bankId) : store.getAll()) as IDBRequest<Progress[]>);
  for (const p of list) {
    if (keepFavorites && p.favorite) store.put({ id: p.id, bankId: p.bankId, attempts: 0, correct: 0, wrong: 0, manual: 0, last: null, lastAt: 0, favorite: true, inReview: false } as Progress);
    else store.delete(p.id);
  }
  await done(tx);
  return list.length;
}

/** Xóa mọi dữ liệu của ứng dụng trong trình duyệt này. */
export async function wipeAll(): Promise<void> {
  const db = await openDb();
  const stores = ['banks', 'questions', 'attempts', 'progress', 'kv', 'imports', 'versions', 'drive'];
  const tx = db.transaction(stores, 'readwrite');
  for (const s of stores) tx.objectStore(s).clear();
  await done(tx);
}

export interface StorageCounts {
  banks: number;
  questions: number;
  attempts: number;
  progress: number;
}

export async function storageCounts(): Promise<StorageCounts> {
  const db = await openDb();
  const tx = db.transaction(['banks', 'questions', 'attempts', 'progress']);
  const [banks, questions, attempts, progress] = await Promise.all(['banks', 'questions', 'attempts', 'progress'].map((s) => reqP(tx.objectStore(s).count())));
  return { banks, questions, attempts, progress };
}

// ------------------------------------------------------------------ Thư viện Google Drive (kho cục bộ)

import type { DriveResource } from './drive';

export async function driveList(): Promise<DriveResource[]> {
  const db = await openDb();
  return reqP(db.transaction('drive').objectStore('drive').getAll() as IDBRequest<DriveResource[]>);
}

export async function drivePutMany(list: DriveResource[]): Promise<void> {
  await runTx(['drive'], async (tx) => {
    for (const r of list) tx.objectStore('drive').put(r);
  });
}

export async function driveDelete(id: string): Promise<void> {
  await runTx(['drive'], async (tx) => {
    tx.objectStore('drive').delete(id);
  });
}

export async function listImportsRaw(): Promise<ImportRecord[]> {
  return listImports();
}

// ------------------------------------------------------------------ nối với Supabase (chỉ thêm dữ liệu, không xóa/ghi đè)

import type { LocalPort } from './cloudSync';
import type { DriveRepository } from './drive';

export async function getBankMeta(id: string): Promise<BankMeta | undefined> {
  const db = await openDb();
  return reqP(db.transaction('banks').objectStore('banks').get(id) as IDBRequest<BankMeta | undefined>);
}

/** Ghi nhớ mã ngân hàng tương ứng trên Supabase. Chỉ đổi trường remoteId, không đụng phiên bản hay nội dung. */
export async function setRemoteId(id: string, remoteId: string): Promise<void> {
  await runTx(['banks'], async (tx) => {
    const s = tx.objectStore('banks');
    const m = await reqP(s.get(id) as IDBRequest<BankMeta | undefined>);
    if (m) s.put({ ...m, remoteId });
  });
}

/** Đánh dấu ngân hàng là của một người dùng (ngân hàng cá nhân). */
export async function setBankOwner(id: string, ownerId: string): Promise<void> {
  await runTx(['banks'], async (tx) => {
    const s = tx.objectStore('banks');
    const m = await reqP(s.get(id) as IDBRequest<BankMeta | undefined>);
    if (m) s.put({ ...m, ownerId, sharing: m.sharing ?? 'private' });
  });
}

/** Lưu ngân hàng tải từ Supabase thành một ngân hàng MỚI trong máy (không bao giờ ghi đè ngân hàng có sẵn). */
export async function saveDownloadedBank(meta: BankMeta, questions: Question[]): Promise<BankMeta> {
  await runTx(['banks', 'questions', 'imports'], async (tx) => {
    const exists = await reqP(tx.objectStore('banks').get(meta.id) as IDBRequest<BankMeta | undefined>);
    if (exists) throw new Error('Mã ngân hàng đã tồn tại trong máy.');
    tx.objectStore('banks').add(meta);
    for (const q of questions) tx.objectStore('questions').add(q);
    tx.objectStore('imports').put({
      id: uuid(), bankId: meta.id, bankName: meta.name, mode: 'create', at: Date.now(), fileName: meta.fileName,
      total: questions.length, added: questions.length, exact: 0, review: 0, invalid: 0, skipped: 0, topicsAdded: [],
      versionAfter: meta.version ?? 1, note: 'Tải từ Supabase',
    } satisfies ImportRecord);
  });
  return meta;
}

/** Làm mới bộ nhớ đệm của ngân hàng đã liên kết cloud: thay câu hỏi, giữ nguyên mã ngân hàng, tiến độ và bài làm. */
export async function overwriteCachedBank(meta: BankMeta, questions: Question[]): Promise<void> {
  await runTx(['banks', 'questions'], async (tx) => {
    await deleteByBank(tx, ['questions'], meta.id);
    tx.objectStore('banks').put(meta);
    for (const q of questions) tx.objectStore('questions').put(q);
  });
}

export const localPort: LocalPort = {
  overwriteCached: overwriteCachedBank,
  deleteBank,
  getMeta: getBankMeta,
  listBanks,
  getQuestions,
  setRemoteId,
  saveDownloaded: saveDownloadedBank,
};

export const localDriveRepo: DriveRepository = {
  list: driveList,
  put: (r) => drivePutMany([r]),
  putMany: drivePutMany,
  remove: driveDelete,
};
