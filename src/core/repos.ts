// Các "kho dữ liệu" (repository): cùng một giao diện, hai nơi lưu (trên máy = IndexedDB, đám mây = Supabase).
// Mã ở đây KHÔNG BAO GIỜ xóa hay ghi đè dữ liệu có sẵn trên Supabase: chỉ thêm các dòng còn thiếu (ignore-duplicates).

import { Cloud, CloudError } from './supabase';
import { hash53, questionKeys } from './dedupe';
import type { DriveRepository, DriveResource, DriveRow } from './drive';
import { fromRow, toRow } from './drive';
import { BankMeta, dispNo, Question } from './types';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ------------------------------------------------------------------ Drive

export class RemoteDriveRepository implements DriveRepository {
  constructor(private cloud: Cloud) {}

  async list(): Promise<DriveResource[]> {
    // RLS quyết định người dùng thường chỉ thấy tài liệu công khai
    const rows = await this.cloud.restAll<DriveRow>('/drive_resources?select=*&order=display_order.asc,updated_at.desc');
    return rows.map(fromRow);
  }

  /** Thêm mới hoặc cập nhật (chỉ Admin theo RLS). */
  async putMany(rs: DriveResource[]): Promise<void> {
    if (!rs.length) return;
    await this.cloud.rest('/drive_resources?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rs.map(toRow)),
    });
  }

  async put(r: DriveResource): Promise<void> {
    await this.putMany([r]);
  }

  async remove(id: string): Promise<void> {
    const gone = await this.cloud.rest<unknown[]>(`/drive_resources?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
    if (!gone.length) throw new CloudError('Không xóa được (không có quyền hoặc tài liệu không còn tồn tại).', 403);
  }

  /** Chỉ thêm tài liệu chưa có trên Supabase; không ghi đè tài liệu đã có. Trả về số dòng gửi đi. */
  async insertMissing(rs: DriveResource[]): Promise<number> {
    if (!rs.length) return 0;
    await this.cloud.rest('/drive_resources?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(rs.map(toRow)),
    });
    return rs.length;
  }
}

// ------------------------------------------------------------------ Ngân hàng câu hỏi

export interface BankSummary {
  id: string;
  name: string;
  fileName: string;
  version: number;
  questionCount: number;
  updatedAt: number;
}

export interface QuestionBankRepository {
  listBanks(): Promise<BankSummary[]>;
  getQuestions(bankId: string): Promise<Question[]>;
}

export interface BankRow {
  id: string;
  name: string;
  file_name: string | null;
  description: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface QuestionRow {
  id: string;
  bank_id: string;
  sort_order: number;
  display_no: number;
  source_stt: number | null;
  source_file: string | null;
  import_id: string | null;
  topic: string | null;
  question_type: string;
  body: Record<string, unknown>;
  content_hash: string | null;
}

/** display_no phải duy nhất trong ngân hàng; nếu số hiển thị cục bộ bị trùng (file gốc có STT trùng) thì dùng thứ tự 1..n. */
export function displayNumbers(qs: Question[]): number[] {
  const nums = qs.map((q) => dispNo(q));
  return new Set(nums).size === nums.length ? nums : qs.map((q) => q.order + 1);
}

export function questionToRow(q: Question, remoteBankId: string, displayNo: number): QuestionRow {
  const { id: _id, bankId: _b, uid, ...body } = q as Question & { uid?: string };
  void _id;
  void _b;
  if (!uid || !UUID_RE.test(uid)) throw new Error(`Câu ${dispNo(q)} chưa có mã nội bộ hợp lệ.`);
  return {
    id: uid,
    bank_id: remoteBankId,
    sort_order: q.order,
    display_no: displayNo,
    source_stt: q.stt ?? null,
    source_file: q.source?.fileName ?? null,
    import_id: q.source?.importId && UUID_RE.test(q.source.importId) ? q.source.importId : null,
    topic: q.topic ?? null,
    question_type: q.type,
    body: body as unknown as Record<string, unknown>,
    content_hash: hash53(questionKeys(q).full),
  };
}

export function rowToQuestion(r: QuestionRow, localBankId: string): Question {
  const b = r.body as Partial<Question>;
  if (!b || typeof b.text !== 'string' || !b.parsed || typeof b.type !== 'string') throw new Error('Một câu hỏi trên Supabase có cấu trúc không hợp lệ.');
  return {
    ...(b as Question),
    id: `${localBankId}:${r.sort_order}`,
    bankId: localBankId,
    order: r.sort_order,
    uid: r.id,
    displayNo: r.display_no,
    stt: r.source_stt,
    topic: r.topic ?? (b.topic as string) ?? '',
    source: { fileName: r.source_file ?? 'Supabase', importId: r.import_id ?? undefined },
  };
}

export const bankToSummary = (b: BankRow, questionCount: number): BankSummary => ({
  id: b.id,
  name: b.name,
  fileName: b.file_name ?? '',
  version: b.version,
  questionCount,
  updatedAt: Date.parse(b.updated_at),
});

export class RemoteBankRepository implements QuestionBankRepository {
  constructor(private cloud: Cloud) {}

  async listBanks(): Promise<BankSummary[]> {
    const rows = await this.cloud.restAll<BankRow>('/question_banks?select=*&order=updated_at.desc');
    const out: BankSummary[] = [];
    for (const r of rows) out.push(bankToSummary(r, await this.countQuestions(r.id)));
    return out;
  }

  async getBank(id: string): Promise<BankRow | undefined> {
    const rows = await this.cloud.rest<BankRow[]>(`/question_banks?id=eq.${encodeURIComponent(id)}&select=*`);
    return rows[0];
  }

  countQuestions(bankId: string): Promise<number> {
    return this.cloud.restCount(`/questions?bank_id=eq.${encodeURIComponent(bankId)}&select=id`);
  }

  async remoteUids(bankId: string): Promise<Set<string>> {
    const rows = await this.cloud.restAll<{ id: string }>(`/questions?bank_id=eq.${encodeURIComponent(bankId)}&select=id&order=sort_order.asc`);
    return new Set(rows.map((r) => r.id));
  }

  async getQuestions(bankId: string, localBankId = bankId): Promise<Question[]> {
    const rows = await this.cloud.restAll<QuestionRow>(`/questions?bank_id=eq.${encodeURIComponent(bankId)}&select=*&order=sort_order.asc`, 200);
    return rows.map((r) => rowToQuestion(r, localBankId));
  }

  async createBank(row: Omit<BankRow, 'created_at' | 'updated_at'>): Promise<void> {
    await this.cloud.rest('/question_banks', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(row) });
  }

  /** Chỉ THÊM các dòng chưa có theo mã nội bộ; không bao giờ ghi đè. */
  async insertQuestions(rows: QuestionRow[]): Promise<void> {
    if (!rows.length) return;
    await this.cloud.rest('/questions?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(rows) });
  }

  async touchBank(id: string, version: number): Promise<void> {
    await this.cloud.rest(`/question_banks?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ version, updated_at: new Date().toISOString() }) });
  }

  async logImport(row: { id: string; bank_id: string; mode: string; file_name: string; total: number; added: number; version_after: number; note?: string }): Promise<void> {
    await this.cloud.rest('/import_history', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(row) });
  }
}

export type { BankMeta };
