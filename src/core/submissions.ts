// Thư viện cộng đồng: kiểm tra biểu mẫu và truy cập bảng drive_submissions qua RPC an toàn.
import { validateDriveUrl } from './drive';
import type { Cloud } from './supabase';

export type SubType = 'excel' | 'sheet' | 'pdf' | 'word' | 'slides' | 'folder' | 'other';
export const SUB_LABEL: Record<SubType, string> = { excel: 'Excel', sheet: 'Google Sheets', pdf: 'PDF', word: 'Word', slides: 'PowerPoint', folder: 'Thư mục', other: 'Khác' };
export const SUB_TYPES = Object.keys(SUB_LABEL) as SubType[];
export type SubStatus = 'pending' | 'approved' | 'rejected';
export const STATUS_LABEL: Record<SubStatus, string> = { pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Bị từ chối' };

export interface SubDraft {
  title: string; description: string; topic: string; type: SubType; url: string; name: string; email: string; confirm: boolean; hp: string;
}
export const EMPTY_SUB: SubDraft = { title: '', description: '', topic: '', type: 'other', url: '', name: '', email: '', confirm: false, hp: '' };

export function checkSubmission(d: SubDraft): Partial<Record<keyof SubDraft, string>> {
  const e: Partial<Record<keyof SubDraft, string>> = {};
  if (!d.title.trim()) e.title = 'Chưa nhập tên tài liệu.';
  else if (d.title.trim().length > 200) e.title = 'Tên tối đa 200 ký tự.';
  if (d.description.length > 1000) e.description = 'Mô tả tối đa 1000 ký tự.';
  const u = validateDriveUrl(d.url);
  if (!u.ok) e.url = u.error;
  if (d.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email.trim())) e.email = 'Email chưa đúng định dạng.';
  if (!d.confirm) e.confirm = 'Hãy xác nhận bạn có quyền chia sẻ tài liệu này.';
  return e;
}

export interface Submission {
  id: string; title: string; description: string | null; topic: string | null; resource_type: SubType; drive_url: string;
  submitter_name: string | null; submitter_email: string | null; status: SubStatus; created_at: string; reviewed_at: string | null; rejection_reason: string | null;
}

export class SubmissionRepository {
  constructor(private cloud: Cloud) {}
  async submit(d: SubDraft): Promise<void> {
    const u = validateDriveUrl(d.url);
    if (!u.ok) throw new Error(u.error);
    await this.cloud.rest('/rpc/submit_drive_resource', {
      method: 'POST',
      body: JSON.stringify({ p_title: d.title, p_description: d.description, p_topic: d.topic, p_type: d.type, p_url: u.url, p_name: d.name, p_email: d.email, p_hp: d.hp }),
    });
  }
  list(status: SubStatus): Promise<Submission[]> {
    return this.cloud.restAll<Submission>(`/drive_submissions?status=eq.${status}&select=*&order=created_at.desc`);
  }
  async review(id: string, approve: boolean, reason?: string): Promise<void> {
    await this.cloud.rest('/rpc/review_drive_submission', { method: 'POST', body: JSON.stringify({ p_id: id, p_approve: approve, p_reason: reason ?? null }) });
  }
  async update(id: string, f: Partial<Pick<Submission, 'title' | 'description' | 'topic' | 'resource_type'>>): Promise<void> {
    await this.cloud.rest(`/drive_submissions?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(f) });
  }
  async remove(id: string): Promise<void> {
    await this.cloud.rest(`/drive_submissions?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  }
}
