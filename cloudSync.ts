// Chuyển dữ liệu giữa máy này và Supabase. Nguyên tắc an toàn:
//  - Chỉ THÊM, không xóa, không ghi đè, không thay thế ngân hàng ở cả hai phía.
//  - Có thể chạy lại (resumable): lần sau chỉ gửi những câu còn thiếu.
//  - Kiểm tra lại số câu ở hai bên sau khi xong và báo kết quả thật.

import { uuid } from './uuid';
import { recomputeMeta } from './bankops';
import { BankMeta, Question } from './types';
import { displayNumbers, questionToRow, RemoteBankRepository } from './repos';

export interface LocalPort {
  getMeta(id: string): Promise<BankMeta | undefined>;
  listBanks(): Promise<BankMeta[]>;
  getQuestions(id: string): Promise<Question[]>;
  setRemoteId(id: string, remoteId: string): Promise<void>;
  saveDownloaded(meta: BankMeta, questions: Question[]): Promise<BankMeta>;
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
  const nums = displayNumbers(qs);
  let remoteId = meta.remoteId;
  let createdBank = false;
  if (remoteId && !(await remote.getBank(remoteId))) remoteId = undefined; // ngân hàng đã bị gỡ trên cloud: tạo lại
  if (!remoteId) {
    remoteId = uuid();
    await remote.createBank({ id: remoteId, name: meta.name, file_name: meta.fileName, description: meta.description ?? null, version: meta.version ?? 1 });
    await local.setRemoteId(localId, remoteId); // lưu ngay để nếu gián đoạn thì lần sau chạy tiếp, không tạo bản thứ hai
    createdBank = true;
  } else if (meta.remoteId !== remoteId) {
    await local.setRemoteId(localId, remoteId);
  }
  const have = createdBank ? new Set<string>() : await remote.remoteUids(remoteId);
  const rows = qs.map((q, i) => ({ q, row: questionToRow(q, remoteId!, nums[i]) })).filter((x) => !have.has(x.row.id));
  let done = 0;
  onProgress?.(0, rows.length);
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH).map((x) => x.row);
    await remote.insertQuestions(chunk);
    done += chunk.length;
    onProgress?.(done, rows.length);
  }
  const remoteCount = await remote.countQuestions(remoteId);
  if (rows.length) {
    await remote.touchBank(remoteId, meta.version ?? 1).catch(() => {});
    await remote.logImport({ id: uuid(), bank_id: remoteId, mode: createdBank ? 'create' : 'append', file_name: meta.fileName, total: qs.length, added: rows.length, version_after: meta.version ?? 1, note: 'Đẩy từ trình duyệt' }).catch(() => {});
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
  const qs = await remote.getQuestions(remoteId, id);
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
  };
  const meta = await local.saveDownloaded(recomputeMeta(base, qs), qs);
  return { meta, total: qs.length };
}
