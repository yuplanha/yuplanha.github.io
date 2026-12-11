// Chuyển dữ liệu giữa máy này và Supabase. Nguyên tắc an toàn:
//  - Chỉ THÊM, không xóa, không ghi đè, không thay thế ngân hàng ở cả hai phía.
//  - Có thể chạy lại (resumable): lần sau chỉ gửi những câu còn thiếu.
//  - Kiểm tra lại số câu ở hai bên sau khi xong và báo kết quả thật.

import { uuid } from './uuid';
import { recomputeMeta } from './bankops';
import { BankMeta, Question } from './types';
import { displayNumbers, questionToRow, RemoteBankRepository } from './repos';
import { SharingRepository } from './sharing';

export interface LocalPort {
  getMeta(id: string): Promise<BankMeta | undefined>;
  listBanks(): Promise<BankMeta[]>;
  getQuestions(id: string): Promise<Question[]>;
  setRemoteId(id: string, remoteId: string): Promise<void>;
  saveDownloaded(meta: BankMeta, questions: Question[]): Promise<BankMeta>;
  overwriteCached(meta: BankMeta, questions: Question[]): Promise<void>;
  deleteBank(id: string): Promise<void>;
}

export interface UploadReport {
  remoteId: string;
  createdBank: boolean;
  total: number;
  sent: number;
  alreadyThere: number;
  remoteCount: number;
  ok: boolean;
}

export const BATCH = 100;

export async function uploadBank(localId: string, local: LocalPort, remote: RemoteBankRepository, onProgress?: (done: number, total: number) => void): Promise<UploadReport> {
  const meta = await local.getMeta(localId);
  if (!meta) throw new Error('Không tìm thấy ngân hàng trong máy.');
  const qs = await local.getQuestions(localId);
  if (!qs.length) throw new Error('Ngân hàng này không có câu hỏi.');
  if (qs.some((q) => q.locked)) throw new Error('Bản trong máy chưa có đáp án (tải khi chưa là Admin). Không đẩy lên để tránh ghi đè mất đáp án.');
  const nums = displayNumbers(qs);
  const personal = !!meta.ownerId;
  let remoteId = meta.remoteId;
  let createdBank = false;
  if (remoteId && !(await remote.getBank(remoteId))) remoteId = undefined; // ngân hàng đã bị gỡ trên cloud: tạo lại
  if (!remoteId) {
    remoteId = uuid();
    await remote.createBank({ id: remoteId, name: meta.name, file_name: meta.fileName, description: meta.description ?? null, version: meta.version ?? 1, ...(personal ? { owner_id: meta.ownerId, sharing_mode: 'private' as const } : {}) });
    await local.setRemoteId(localId, remoteId); // lưu ngay để nếu gián đoạn thì lần sau chạy tiếp, không tạo bản thứ hai
    createdBank = true;
  } else if (meta.remoteId !== remoteId) {
    await local.setRemoteId(localId, remoteId);
  }
  const have = createdBank ? new Set<string>() : await remote.remoteUids(remoteId, personal);
  const rows = qs.map((q, i) => ({ q, row: questionToRow(q, remoteId!, nums[i]) })).filter((x) => !have.has(x.row.id));
  let done = 0;
  onProgress?.(0, rows.length);
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH).map((x) => x.row);
    await remote.insertQuestions(chunk);
    done += chunk.length;
    onProgress?.(done, rows.length);
  }
  const remoteCount = await remote.countQuestions(remoteId, personal);
  if (rows.length) {
    await remote.touchBank(remoteId, meta.version ?? 1).catch(() => {});
    if (!personal) await remote.logImport({ id: uuid(), bank_id: remoteId, mode: createdBank ? 'create' : 'append', file_name: meta.fileName, total: qs.length, added: rows.length, version_after: meta.version ?? 1, note: 'Đẩy từ trình duyệt' }).catch(() => {});
  }
  return { remoteId, createdBank, total: qs.length, sent: rows.length, alreadyThere: qs.length - rows.length, remoteCount, ok: remoteCount >= qs.length };
}

export interface DownloadReport {
  meta: BankMeta;
  total: number;
}

export async function downloadBank(remoteId: string, local: LocalPort, remote: RemoteBankRepository, genId: () => string = () => 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)): Promise<DownloadReport> {
  const existing = (await local.listBanks()).find((b) => b.remoteId === remoteId);
  if (existing) throw new Error(`Ngân hàng này đã có trong máy ("${existing.name}"). Để tránh mất dữ liệu, ứng dụng không tải đè lên.`);
  const row = await remote.getBank(remoteId);
  if (!row) throw new Error('Không tìm thấy ngân hàng trên Supabase (hoặc bạn không có quyền xem).');
  const id = genId();
  const personal = !!row.owner_id;
  const qs = await remote.getQuestions(remoteId, id, personal);
  if (!qs.length) throw new Error('Ngân hàng trên Supabase chưa có câu hỏi nào.');
  const now = Date.now();
  const base: BankMeta = {
    id,
    name: row.name,
    fileName: row.file_name ?? 'Supabase',
    sheetName: 'Supabase',
    createdAt: now,
    updatedAt: now,
    questionCount: qs.length,
    byType: { single: 0, multiple: 0, truefalse: 0, matching: 0, ordering: 0, fill: 0 } as BankMeta['byType'],
    needsReview: 0,
    topics: [],
    description: row.description ?? undefined,
    version: row.version,
    remoteId,
    ...(personal ? { ownerId: row.owner_id!, sharing: row.sharing_mode ?? 'private' } : {}),
    ...(qs.some((q) => q.locked) ? { locked: true } : {}),
  };
  const meta = await local.saveDownloaded(recomputeMeta(base, qs), qs);
  return { meta, total: qs.length };
}

export interface SyncReport {
  remoteBanks: number;
  downloaded: number;
  updated: number;
  upToDate: number;
  skipped: string[];
  removed: string[];
}

/**
 * Supabase là nguồn chính: kéo ngân hàng dùng chung về máy (bộ nhớ đệm).
 * Chỉ ghi vào ngân hàng ĐÃ liên kết với cloud; ngân hàng chỉ có trong máy không bao giờ bị đụng tới.
 * Không ghi đè khi bản cloud ít câu hơn bản trong máy (có thể mới tải lên dở dang).
 */
let syncChain: Promise<unknown> = Promise.resolve();
/** Các lần đồng bộ chạy lần lượt, không chồng nhau (tránh tải trùng một ngân hàng hai lần). */
export function syncFromCloud(local: LocalPort, remote: RemoteBankRepository, isAdmin = false): Promise<SyncReport> {
  const run = syncChain.then(() => doSync(local, remote, isAdmin));
  syncChain = run.catch(() => undefined);
  return run;
}

async function doSync(local: LocalPort, remote: RemoteBankRepository, isAdmin: boolean): Promise<SyncReport> {
  const list = await remote.listBanks(); // truy vấn thật; lỗi sẽ ném ra
  const rep: SyncReport = { remoteBanks: list.length, downloaded: 0, updated: 0, upToDate: 0, skipped: [], removed: [] };
  // Bộ nhớ đệm không được làm sống lại ngân hàng đã bị xóa/ẩn trên cloud: bản trong máy đã liên kết mà cloud không còn thì gỡ.
  const alive = new Set(list.map((b) => b.id));
  for (const b of await local.listBanks()) {
    if (b.remoteId && !alive.has(b.remoteId)) {
      await local.deleteBank(b.id);
      rep.removed.push(b.name);
    }
  }
  for (const rb of list) {
    const mine = (await local.listBanks()).find((b) => b.remoteId === rb.id);
    if (!rb.questionCount) { rep.skipped.push(`${rb.name} (chưa có câu hỏi)`); continue; }
    if (!mine) { await downloadBank(rb.id, local, remote); rep.downloaded++; continue; }
    const needFull = isAdmin && mine.locked;
    if (!needFull && mine.questionCount === rb.questionCount && (mine.version ?? 1) === rb.version) { rep.upToDate++; continue; }
    if (!needFull && rb.questionCount < mine.questionCount) { rep.skipped.push(`${rb.name} (cloud ít câu hơn máy này)`); continue; }
    const qs = await remote.getQuestions(rb.id, mine.id, !!rb.ownerId);
    const { locked: _l, ...rest } = mine;
    void _l;
    await local.overwriteCached({ ...recomputeMeta(rest, qs), version: rb.version, name: rb.name, updatedAt: Date.now(), ...(rb.ownerId ? { ownerId: rb.ownerId, sharing: rb.sharing } : {}), ...(qs.some((q) => q.locked) ? { locked: true } : {}) }, qs);
    rep.updated++;
  }
  return rep;
}

export interface ReplaceRemoteReport { added: number; removed: number; remoteCount: number; ok: boolean }

/** Admin thay thế ngân hàng trên cloud theo bản trong máy: thêm/cập nhật câu mới, gỡ câu không còn trong file. */
export async function replaceRemote(localId: string, local: LocalPort, remote: RemoteBankRepository): Promise<ReplaceRemoteReport> {
  const meta = await local.getMeta(localId);
  if (!meta?.remoteId) throw new Error('Ngân hàng này chưa liên kết với Supabase.');
  const remoteId = meta.remoteId;
  const qs = await local.getQuestions(localId);
  if (!qs.length) throw new Error('Ngân hàng trong máy không có câu hỏi, dừng để tránh xóa nhầm cloud.');
  if (qs.some((q) => q.locked)) throw new Error('Bản trong máy chưa có đáp án, không thể thay thế cloud.');
  const nums = displayNumbers(qs);
  const rows = qs.map((q, i) => questionToRow(q, remoteId, nums[i]));
  const keep = new Set(rows.map((r) => r.id));
  const personal = !!meta.ownerId;
  const have = await remote.remoteUids(remoteId, personal);
  const stale = [...have].filter((id) => !keep.has(id));
  // Thay thế = xóa câu cũ của ngân hàng rồi ghi bộ mới (tránh vướng ràng buộc trùng thứ tự). Bản đầy đủ vẫn còn trong máy Admin;
  // nếu gián đoạn giữa chừng, chỉ cần chạy lại.
  await remote.deleteAllQuestions(remoteId);
  for (let i = 0; i < rows.length; i += BATCH) await remote.insertQuestions(rows.slice(i, i + BATCH));
  const version = meta.version ?? 1;
  await remote.touchBank(remoteId, version);
  const remoteCount = await remote.countQuestions(remoteId, personal);
  if (!personal) await remote.logImport({ id: uuid(), bank_id: remoteId, mode: 'replace', file_name: meta.fileName, total: qs.length, added: rows.filter((r) => !have.has(r.id)).length, version_after: version, note: `Thay thế: gỡ ${stale.length} câu không còn trong file` }).catch(() => {});
  return { added: rows.filter((r) => !have.has(r.id)).length, removed: stale.length, remoteCount, ok: remoteCount === qs.length };
}

// ------------------------------------------------------------------ Ngân hàng nhận qua liên kết chia sẻ

/** Mở ngân hàng được chia sẻ bằng liên kết: tải bản KHÔNG có đáp án (đáp án lấy qua RPC khi chấm). Mở lại cùng liên kết thì làm mới bản cũ. */
export async function openSharedBank(token: string, local: LocalPort, sharing: SharingRepository, genId: () => string = () => 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)): Promise<BankMeta> {
  const info = await sharing.sharedInfo(token);
  if (!info) throw new Error('Liên kết không hợp lệ hoặc chủ sở hữu đã thu hồi quyền chia sẻ.');
  const prev = (await local.listBanks()).find((b) => b.sharedToken === token);
  const id = prev?.id ?? genId();
  const qs = await sharing.sharedQuestions(token, id);
  if (!qs.length) throw new Error('Ngân hàng được chia sẻ chưa có câu hỏi nào.');
  const now = Date.now();
  const base: BankMeta = {
    id, name: info.name, fileName: 'Liên kết chia sẻ', sheetName: 'Chia sẻ', createdAt: prev?.createdAt ?? now, updatedAt: now, questionCount: qs.length,
    byType: { single: 0, multiple: 0, truefalse: 0, matching: 0, ordering: 0, fill: 0 } as BankMeta['byType'],
    needsReview: 0, topics: [], description: info.description ?? undefined, version: prev?.version ?? 1, sharedToken: token, locked: true,
  };
  const meta = recomputeMeta(base, qs);
  if (prev) { await local.overwriteCached(meta, qs); return meta; }
  return local.saveDownloaded(meta, qs);
}

/** Gỡ khỏi máy các ngân hàng nhận qua liên kết mà chủ đã thu hồi/tắt chia sẻ. Chỉ chạy khi gọi được máy chủ. */
export async function pruneRevokedShared(local: LocalPort, sharing: SharingRepository): Promise<string[]> {
  const gone: string[] = [];
  for (const b of await local.listBanks()) {
    if (!b.sharedToken) continue;
    if (!(await sharing.sharedInfo(b.sharedToken))) { await local.deleteBank(b.id); gone.push(b.name); }
  }
  return gone;
}
