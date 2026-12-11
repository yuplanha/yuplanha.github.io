// Chia sẻ ngân hàng câu hỏi cá nhân: 3 chế độ (chỉ mình tôi / đóng góp vào ngân hàng chung / chia sẻ bằng liên kết).
// Mọi quyền được máy chủ (RLS + RPC) kiểm tra; mã ở đây chỉ gọi RPC, không tự quyết định quyền.

import { Cloud } from './supabase';
import { hash53, questionKeys } from './dedupe';
import { Question } from './types';
import { QuestionRow, RevealedAnswer, rowToQuestion } from './repos';

export type SharingMode = 'private' | 'public_submission' | 'link';
export type ContribStatus = 'pending' | 'approved' | 'rejected' | 'partially_approved';

export const MODE_LABEL: Record<SharingMode, string> = {
  private: 'Chỉ mình tôi',
  public_submission: 'Đóng góp vào Ngân hàng chung',
  link: 'Chia sẻ bằng liên kết',
};
export const CONTRIB_LABEL: Record<ContribStatus, string> = {
  pending: 'Đang chờ duyệt',
  approved: 'Đã duyệt',
  rejected: 'Bị từ chối',
  partially_approved: 'Duyệt một phần',
};

export const shareUrl = (token: string): string => {
  const base = typeof location !== 'undefined' ? location.href.split('#')[0] : 'https://yuplanha.github.io/';
  return `${base}#chia-se/${token}`;
};
export const tokenFromHash = (hash: string): string | null => {
  const m = /^#?chia-se\/([0-9a-f]{32,128})$/i.exec(hash);
  return m ? m[1].toLowerCase() : null;
};

export interface ContribQuestion { topic: string | null; question_type: string; body: Record<string, unknown>; content_hash: string }

/** Bản sao đầy đủ của câu hỏi để gửi đóng góp (không kèm id nội bộ/ngân hàng cá nhân). */
export function questionToContribution(q: Question): ContribQuestion {
  const { id: _i, bankId: _b, uid: _u, locked: _l, ...body } = q as Question & { uid?: string };
  void _i; void _b; void _u; void _l;
  return { topic: q.topic ?? null, question_type: q.type, body: body as unknown as Record<string, unknown>, content_hash: hash53(questionKeys(q).full) };
}

export interface SubmissionRow {
  id: string; owner_id: string; contributor_email: string | null; bank_name: string; note: string | null;
  status: ContribStatus; target_bank_id: string | null; rejection_reason: string | null; created_at: string; reviewed_at: string | null;
}
export interface SubmittedQuestionRow {
  id: string; submission_id: string; position: number; topic: string | null; question_type: string; body: Record<string, any>;
  content_hash: string | null; duplicate_of: string | null; status: 'pending' | 'approved' | 'rejected'; rejection_reason: string | null;
}

export class SharingRepository {
  constructor(private cloud: Cloud) {}

  /** Đổi chế độ chia sẻ. Trả về token khi chọn "link", null cho chế độ khác (token cũ bị thu hồi). */
  async setSharing(bankId: string, mode: SharingMode, regenerate = false): Promise<string | null> {
    const t = await this.cloud.rest<string | null>('/rpc/set_bank_sharing', { method: 'POST', body: JSON.stringify({ p_bank: bankId, p_mode: mode, p_regenerate: regenerate }) });
    return t ?? null;
  }

  async getState(bankId: string): Promise<{ mode: SharingMode; token: string | null } | undefined> {
    const r = await this.cloud.rest<{ sharing_mode: SharingMode; share_token: string | null }[]>(`/question_banks?id=eq.${encodeURIComponent(bankId)}&select=sharing_mode,share_token`);
    return r[0] ? { mode: r[0].sharing_mode, token: r[0].share_token } : undefined;
  }

  // ---- Người nhận liên kết
  async sharedInfo(token: string): Promise<{ id: string; name: string; description: string | null; question_count: number } | undefined> {
    const r = await this.cloud.rest<{ id: string; name: string; description: string | null; question_count: number }[]>('/rpc/shared_bank_info', { method: 'POST', body: JSON.stringify({ p_token: token }) });
    return r[0];
  }
  async sharedQuestions(token: string, localBankId: string): Promise<Question[]> {
    const out: Question[] = [];
    for (let off = 0; ; off += 500) {
      const rows = await this.cloud.rest<QuestionRow[]>('/rpc/shared_questions', { method: 'POST', body: JSON.stringify({ p_token: token, p_offset: off, p_limit: 500 }) });
      for (const r of rows) out.push(rowToQuestion(r, localBankId, true));
      if (rows.length < 500) break;
    }
    return out;
  }
  async revealShared(token: string, ids: string[]): Promise<Map<string, RevealedAnswer>> {
    const out = new Map<string, RevealedAnswer>();
    for (let i = 0; i < ids.length; i += 300) {
      const rows = await this.cloud.rest<{ id: string; answer: RevealedAnswer }[]>('/rpc/reveal_shared_answers', { method: 'POST', body: JSON.stringify({ p_token: token, ids: ids.slice(i, i + 300) }) });
      for (const r of rows) out.set(r.id, r.answer);
    }
    return out;
  }

  // ---- Đóng góp
  async duplicates(hashes: string[]): Promise<Set<string>> {
    const out = new Set<string>();
    for (let i = 0; i < hashes.length; i += 500) {
      const rows = await this.cloud.rest<{ content_hash: string }[]>('/rpc/contribution_duplicates', { method: 'POST', body: JSON.stringify({ p_hashes: hashes.slice(i, i + 500) }) });
      rows.forEach((r) => out.add(r.content_hash));
    }
    return out;
  }
  async submit(bankName: string, note: string, qs: Question[]): Promise<{ submissionId: string; total: number; duplicates: number }> {
    if (!qs.length) throw new Error('Hãy chọn ít nhất 1 câu hỏi.');
    if (qs.length > 500) throw new Error('Mỗi lần chỉ gửi tối đa 500 câu.');
    if (qs.some((q) => q.locked)) throw new Error('Câu hỏi chưa có đáp án đầy đủ, không thể đóng góp.');
    const r = await this.cloud.rest<{ submission_id: string; total: number; duplicates: number }[]>('/rpc/submit_bank_contribution', {
      method: 'POST',
      body: JSON.stringify({ p_bank_name: bankName, p_note: note, p_questions: qs.map(questionToContribution) }),
    });
    return { submissionId: r[0].submission_id, total: r[0].total, duplicates: r[0].duplicates };
  }
  listSubmissions(): Promise<SubmissionRow[]> {
    return this.cloud.restAll<SubmissionRow>('/bank_submissions?select=*&order=created_at.desc');
  }
  listSubmitted(submissionId: string): Promise<SubmittedQuestionRow[]> {
    return this.cloud.restAll<SubmittedQuestionRow>(`/submitted_questions?submission_id=eq.${encodeURIComponent(submissionId)}&select=*&order=position.asc`, 200);
  }
  async review(p: { submission: string; approve: string[]; reject: string[]; reason: string; target: string | null; allowDuplicates: boolean }): Promise<{ approved: number; duplicates_skipped: number; status: ContribStatus }> {
    return this.cloud.rest('/rpc/review_contribution', {
      method: 'POST',
      body: JSON.stringify({ p_submission: p.submission, p_approve: p.approve, p_reject: p.reject, p_reason: p.reason, p_target: p.target, p_allow_duplicates: p.allowDuplicates }),
    });
  }
}
