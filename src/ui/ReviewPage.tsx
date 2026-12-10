import { useCallback, useEffect, useState } from 'react';
import { Badge, Empty } from './common';
import { cloud } from '../core/supabase';
import { STATUS_LABEL, SUB_LABEL, SUB_TYPES, SubStatus, Submission, SubmissionRepository, SubType } from '../core/submissions';

const TONE = { pending: 'warn', approved: 'good', rejected: 'bad' } as const;

export function ReviewPage({ toast, onChanged }: { toast: (m: string) => void; onChanged: () => void }) {
  const repo = new SubmissionRepository(cloud);
  const [tab, setTab] = useState<SubStatus>('pending');
  const [list, setList] = useState<Submission[] | null>(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState<string | null>(null);
  const [draft, setDraft] = useState({ title: '', description: '', topic: '', resource_type: 'other' as SubType });
  const load = useCallback(async () => {
    try { setErr(''); setList(await repo.list(tab)); } catch (e) { setErr((e as Error).message); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  useEffect(() => { setList(null); void load(); }, [load]);
  const act = async (fn: () => Promise<void>, ok: string) => {
    try { await fn(); toast(ok); await load(); onChanged(); } catch (e) { toast((e as Error).message); }
  };
  return (
    <div className="page" data-testid="review-page">
      <section className="hero"><div><p className="eyebrow">Admin</p><h1>Duyệt tài liệu cộng đồng</h1><p className="muted lead">Tài liệu do khách và người dùng gửi. Chỉ tài liệu đã duyệt mới hiện trong thư viện công khai.</p></div></section>
      <div className="row-end" style={{ justifyContent: 'flex-start', gap: 8 }}>
        {(['pending', 'approved', 'rejected'] as SubStatus[]).map((s) => <button key={s} className={`btn ${tab === s ? 'primary' : ''}`} onClick={() => setTab(s)} data-testid={'tab-' + s}>{STATUS_LABEL[s]}</button>)}
      </div>
      {err && <p className="callout bad" role="alert">{err}</p>}
      {list && list.length === 0 && <Empty title="Không có tài liệu nào ở mục này" />}
      <ul className="issue-list" data-testid="sub-list">
        {(list ?? []).map((s) => (
          <li key={s.id} data-testid="sub-item" style={{ display: 'block' }}>
            {edit === s.id ? (
              <div className="form-grid one">
                <label>Tên<input type="text" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
                <label>Chủ đề<input type="text" value={draft.topic} onChange={(e) => setDraft({ ...draft, topic: e.target.value })} /></label>
                <label>Loại<select value={draft.resource_type} onChange={(e) => setDraft({ ...draft, resource_type: e.target.value as SubType })}>{SUB_TYPES.map((t) => <option key={t} value={t}>{SUB_LABEL[t]}</option>)}</select></label>
                <label>Mô tả<textarea rows={2} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
                <div className="row-end"><button className="btn" onClick={() => setEdit(null)}>Hủy</button><button className="btn primary" onClick={() => act(async () => { await repo.update(s.id, draft); setEdit(null); }, 'Đã lưu chỉnh sửa.')}>Lưu</button></div>
              </div>
            ) : (
              <>
                <strong>{s.title}</strong> <Badge tone={TONE[s.status]}>{STATUS_LABEL[s.status]}</Badge> <Badge tone="neutral">{SUB_LABEL[s.resource_type]}</Badge>
                <div className="muted small">{s.topic ? s.topic + ' · ' : ''}{new Date(s.created_at).toLocaleString('vi-VN')} · Người gửi: {s.submitter_name || 'ẩn danh'}{s.submitter_email ? ` <${s.submitter_email}>` : ''}</div>
                {s.description && <p className="small">{s.description}</p>}
                {s.rejection_reason && <p className="small">Lý do từ chối: {s.rejection_reason}</p>}
                <div className="row-end" style={{ justifyContent: 'flex-start', gap: 6, flexWrap: 'wrap' }}>
                  <a className="btn small" href={s.drive_url} target="_blank" rel="noopener noreferrer">Mở link</a>
                  {s.status !== 'approved' && <button className="btn small primary" data-testid="approve" onClick={() => act(() => repo.review(s.id, true), 'Đã duyệt và công khai.')}>Duyệt</button>}
                  {s.status === 'pending' && <button className="btn small" data-testid="reject" onClick={() => { const r = window.prompt('Lý do từ chối (không bắt buộc):') ; if (r !== null) void act(() => repo.review(s.id, false, r), 'Đã từ chối.'); }}>Từ chối</button>}
                  <button className="btn small" onClick={() => { setEdit(s.id); setDraft({ title: s.title, description: s.description ?? '', topic: s.topic ?? '', resource_type: s.resource_type }); }}>Sửa</button>
                  <button className="btn small danger-outline" data-testid="sub-delete" onClick={() => { if (window.confirm('Xóa vĩnh viễn tài liệu này khỏi danh sách gửi?')) void act(() => repo.remove(s.id), 'Đã xóa.'); }}>Xóa</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
