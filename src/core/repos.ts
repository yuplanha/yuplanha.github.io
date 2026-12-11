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
  published?: boolean;
  ownerId?: string | null;
  sharing?: 'private' | 'public_submission' | 'link';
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
  is_published?: boolean;
  owner_id?: string | null;
  sharing_mode?: 'private' | 'public_submission' | 'link';
  share_token?: string | null;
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

export function rowToQuestion(r: QuestionRow, localBankId: string, locked = false): Question {
  const b = r.body as Partial<Question>;
  if (!b || typeof b.text !== 'string' || !b.parsed || typeof b.type !== 'string') throw new Error('Một câu hỏi trên Supabase có cấu trúc không hợp lệ.');
  const bq = b as Question;
  if (locked) {
    // đáp án đã bị máy chủ gỡ: đặt giá trị rỗng đúng kiểu để giao diện không lỗi; đáp án thật chỉ lấy khi chấm bài
    const empty: Record<string, unknown> = { single: '', multiple: [], truefalse: {}, matching: {}, ordering: [], fill: [] };
    if (bq.parsed.type in empty) bq.parsed = { ...bq.parsed, correct: empty[bq.parsed.type] } as Question['parsed'];
    bq.answerRaw = ''; bq.explanation = ''; bq.citation = '';
  }
  return {
    ...bq,
    id: `${localBankId}:${r.sort_order}`,
    bankId: localBankId,
    order: r.sort_order,
    uid: r.id,
    ...(locked ? { locked: true } : {}),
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
  published: !!b.is_published,
  ownerId: b.owner_id ?? null,
  sharing: b.sharing_mode ?? 'private',
});

export interface RevealedAnswer { correct: unknown; answerRaw?: string; explanation?: string; citation?: string }

/** Ghép đáp án lấy từ máy chủ vào câu hỏi (chỉ trong bộ nhớ). */
export function applyReveal(q: Question, a: RevealedAnswer): Question {
  const parsed = a.correct === null || a.correct === undefined ? q.parsed : ({ ...q.parsed, correct: a.correct } as Question['parsed']);
  return { ...q, parsed, answerRaw: a.answerRaw ?? q.answerRaw, explanation: a.explanation ?? q.explanation, citation: a.citation ?? q.citation, locked: false };
}

export class RemoteBankRepository implements QuestionBankRepository {
  constructor(private cloud: Cloud) {}

  /** Admin đọc bảng gốc; khách/người dùng chỉ đọc view công khai (không có đáp án). */
  private get qt(): 'questions' | 'public_questions' {
    return this.cloud.getState().role === 'admin' ? 'questions' : 'public_questions';
  }

  async reveal(ids: string[]): Promise<Map<string, RevealedAnswer>> {
    const out = new Map<string, RevealedAnswer>();
    for (let i = 0; i < ids.length; i += 300) {
      const rows = await this.cloud.rest<{ id: string; answer: RevealedAnswer }[]>('/rpc/reveal_answers', { method: 'POST', body: JSON.stringify({ ids: ids.slice(i, i + 300) }) });
      for (const r of rows) out.set(r.id, r.answer);
    }
    return out;
  }

  /** Xóa ngân hàng theo UUID (câu hỏi xóa theo nhờ khóa ngoại ON DELETE CASCADE). Báo lỗi nếu máy chủ không xóa dòng nào (thiếu quyền). */
  async deleteBank(id: string): Promise<void> {
    const rows = await this.cloud.rest<{ id: string }[]>(`/question_banks?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
    if (!rows.length) throw new Error('Supabase không xóa ngân hàng này (không tìm thấy hoặc bạn không có quyền Admin).');
  }

  async setPublished(id: string, published: boolean): Promise<void> {
    await this.cloud.rest(`/question_banks?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ is_published: published }) });
  }

  async listBanks(): Promise<BankSummary[]> {
    const rows = await this.cloud.restAll<BankRow>('/question_banks?select=*&order=updated_at.desc');
    const out: BankSummary[] = [];
    for (const r of rows) out.push(bankToSummary(r, await this.countQuestions(r.id, !!r.owner_id)));
    return out;
  }

  async getBank(id: string): Promise<BankRow | undefined> {
    const rows = await this.cloud.rest<BankRow[]>(`/question_banks?id=eq.${encodeURIComponent(id)}&select=*`);
    return rows[0];
  }

  /** Ngân hàng cá nhân của chính mình đọc từ bảng gốc (RLS chỉ cho chủ sở hữu); ngân hàng chung theo vai trò. */
  private tbl(personal?: boolean): 'questions' | 'public_questions' {
    return personal ? 'questions' : this.qt;
  }

  countQuestions(bankId: string, personal = false): Promise<number> {
    return this.cloud.restCount(`/${this.tbl(personal)}?bank_id=eq.${encodeURIComponent(bankId)}&select=id`);
  }

  async remoteUids(bankId: string, personal = false): Promise<Set<string>> {
    const rows = await this.cloud.restAll<{ id: string }>(`/${this.tbl(personal)}?bank_id=eq.${encodeURIComponent(bankId)}&select=id&order=sort_order.asc`);
    return new Set(rows.map((r) => r.id));
  }

  async getQuestions(bankId: string, localBankId = bankId, personal = false): Promise<Question[]> {
    const t = this.tbl(personal);
    const rows = await this.cloud.restAll<QuestionRow>(`/${t}?bank_id=eq.${encodeURIComponent(bankId)}&select=*&order=sort_order.asc`, 200);
    const locked = t === 'public_questions';
    return rows.map((r) => rowToQuestion(r, localBankId, locked));
  }

  async createBank(row: Omit<BankRow, 'created_at' | 'updated_at'>): Promise<void> {
    await this.cloud.rest('/question_banks', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(row) });
  }

  /** Chỉ THÊM các dòng chưa có theo mã nội bộ; không bao giờ ghi đè. */
  async insertQuestions(rows: QuestionRow[]): Promise<void> {
    if (!rows.length) return;
    await this.cloud.rest('/questions?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(rows) });
  }

  /** Dùng riêng cho Thay thế ngân hàng (Admin): ghi đè nội dung các câu có cùng mã. */
  async upsertQuestions(rows: QuestionRow[]): Promise<void> {
    if (!rows.length) return;
    await this.cloud.rest('/questions?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) });
  }

  async deleteQuestions(bankId: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    await this.cloud.rest(`/questions?bank_id=eq.${encodeURIComponent(bankId)}&id=in.(${ids.map(encodeURIComponent).join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  }

  async deleteAllQuestions(bankId: string): Promise<void> {
    await this.cloud.rest(`/questions?bank_id=eq.${encodeURIComponent(bankId)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  }

  async touchBank(id: string, version: number): Promise<void> {
    await this.cloud.rest(`/question_banks?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ version, updated_at: new Date().toISOString() }) });
  }

  async logImport(row: { id: string; bank_id: string; mode: string; file_name: string; total: number; added: number; version_after: number; note?: string }): Promise<void> {
    await this.cloud.rest('/import_history', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(row) });
  }
}

export type { BankMeta };
