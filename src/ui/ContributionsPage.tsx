// Admin: Quản lý đóng góp cộng đồng (duyệt / từ chối từng câu hoặc hàng loạt).
import { useCallback, useEffect, useState } from 'react';
import { Badge } from './common';
import { cloud } from '../core/supabase';
import { RemoteBankRepository } from '../core/repos';
import { CONTRIB_LABEL, SharingRepository, SubmissionRow, SubmittedQuestionRow } from '../core/sharing';

interface Stats { requests: number; pending: number; approvedQ: number; rejectedQ: number }

export function ContributionsPage({ toast }: { toast: (m: string) => void }) {
  const repo = new SharingRepository(cloud);
  const [subs, setSubs] = useState<SubmissionRow[]>([]);
  const [stats, setStats] = useState<Stats>({ requests: 0, pending: 0, approvedQ: 0, rejectedQ: 0 });
  const [open, setOpen] = useState<string | null>(null);
  const [items, setItems] = useState<SubmittedQuestionRow[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [banks, setBanks] = useState<{ id: string; name: string }[]>([]);
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [allowDup, setAllowDup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const list = await new SharingRepository(cloud).listSubmissions();
      setSubs(list);
      const all = await cloud.restAll<{ status: string }>('/submitted_questions?select=status', 1000);
      setStats({ requests: list.length, pending: list.filter((s) => s.status === 'pending').length, approvedQ: all.filter((x) => x.status === 'approved').length, rejectedQ: all.filter((x) => x.status === 'rejected').length });
      const bl = (await new RemoteBankRepository(cloud).listBanks()).filter((b) => !b.ownerId);
      setBanks(bl.map((b) => ({ id: b.id, name: b.name })));
      setTarget((t) => t || bl[0]?.id || '');
      setErr('');
    } catch (e) { setErr(String((e as Error).message ?? e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const openSub = async (id: string) => {
    if (open === id) return setOpen(null);
    setOpen(id); setSel(new Set());
    try { setItems(await repo.listSubmitted(id)); } catch (e) { setErr(String((e as Error).message)); }
  };
  const act = async (sub: string, approve: string[], reject: string[]) => {
    setBusy(true); setErr('');
    try {
      const r = await repo.review({ submission: sub, approve, reject, reason, target: target || null, allowDuplicates: allowDup });
      toast(`Đã xử lý: duyệt ${r.approved}${r.duplicates_skipped ? `, bỏ qua ${r.duplicates_skipped} câu trùng` : ''}. Trạng thái: ${CONTRIB_LABEL[r.status]}.`);
      setItems(await repo.listSubmitted(sub)); setSel(new Set());
      await load();
    } catch (e) { setErr(String((e as Error).message ?? e)); }
    setBusy(false);
  };
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="page" data-testid="contrib-admin">
      <section className="hero"><div><p className="eyebrow">Admin</p><h1>Quản lý đóng góp cộng đồng</h1><p className="muted lead">Duyệt câu hỏi người dùng gửi vào Ngân hàng chung. Câu được duyệt được sao chép sang ngân hàng chung; ngân hàng cá nhân của người gửi không bị đụng tới.</p></div></section>
      <div className="stat-grid" data-testid="contrib-stats">
        <div className="panel"><div className="muted small">Tổng yêu cầu</div><strong data-testid="st-requests">{stats.requests}</strong></div>
        <div className="panel"><div className="muted small">Đang chờ duyệt</div><strong data-testid="st-pending">{stats.pending}</strong></div>
        <div className="panel"><div className="muted small">Câu đã duyệt</div><strong data-testid="st-approved">{stats.approvedQ}</strong></div>
        <div className="panel"><div className="muted small">Câu bị từ chối</div><strong data-testid="st-rejected">{stats.rejectedQ}</strong></div>
      </div>
      {err && <p className="callout bad" role="alert">{err}</p>}
      {!subs.length && <p className="muted">Chưa có yêu cầu đóng góp nào.</p>}
      {subs.map((s) => (
        <section key={s.id} className="panel" data-testid="contrib-sub" data-status={s.status}>
          <div className="row-between">
            <div><strong>{s.bank_name}</strong> <Badge tone={s.status === 'approved' ? 'good' : s.status === 'rejected' ? 'bad' : s.status === 'partially_approved' ? 'info' : 'warn'}>{CONTRIB_LABEL[s.status]}</Badge>
              <div className="muted small">Người gửi: {s.contributor_email ?? '(ẩn)'} · {new Date(s.created_at).toLocaleString('vi-VN')}{s.note ? ` · Ghi chú: ${s.note}` : ''}</div></div>
            <button className="btn small" data-testid="contrib-view" onClick={() => void openSub(s.id)}>{open === s.id ? 'Thu gọn' : 'Xem câu hỏi'}</button>
          </div>
          {open === s.id && (
            <div data-testid="contrib-detail">
              <div className="form-grid">
                <label>Ngân hàng chung đích<select data-testid="contrib-target" value={target} onChange={(e) => setTarget(e.target.value)}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
                <label>Lý do (khi từ chối)<input type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="contrib-reason" /></label>
              </div>
              <label className="radio"><input type="checkbox" data-testid="contrib-allowdup" checked={allowDup} onChange={(e) => setAllowDup(e.target.checked)} /> Cho phép duyệt cả câu trùng (mặc định bỏ qua câu trùng)</label>
              <div className="row-between">
                <span className="small">Đã chọn {sel.size}/{items.length}</span>
                <span>
                  <button className="btn small" onClick={() => setSel(new Set(items.filter((x) => x.status === 'pending').map((x) => x.id)))}>Chọn các câu chờ duyệt</button>{' '}
                  <button className="btn small primary" disabled={busy || !sel.size} data-testid="contrib-approve" onClick={() => void act(s.id, [...sel], [])}>Duyệt câu đã chọn</button>{' '}
                  <button className="btn small danger-outline" disabled={busy || !sel.size} data-testid="contrib-reject" onClick={() => void act(s.id, [], [...sel])}>Từ chối câu đã chọn</button>
                </span>
              </div>
              <div className="contrib-list">
                {items.map((q) => (
                  <div key={q.id} className="contrib-row" data-testid="contrib-q" data-status={q.status}>
                    <input type="checkbox" disabled={q.status !== 'pending'} checked={sel.has(q.id)} onChange={() => toggle(q.id)} aria-label={`Chọn câu ${q.position + 1}`} />
                    <div className="small">
                      <strong>{q.position + 1}. {String(q.body.text ?? '')}</strong>{' '}
                      {q.duplicate_of && <Badge tone="warn">Trùng câu đã có</Badge>}{' '}
                      <Badge tone={q.status === 'approved' ? 'good' : q.status === 'rejected' ? 'bad' : 'neutral'}>{q.status === 'approved' ? 'Đã duyệt' : q.status === 'rejected' ? 'Từ chối' : 'Chờ duyệt'}</Badge>
                      {q.body.optionsRaw ? <pre className="plain-pre">{String(q.body.optionsRaw)}</pre> : null}
                      <div>Đáp án: <strong>{String(q.body.answerRaw ?? '')}</strong></div>
                      {q.body.explanation ? <div className="muted">Giải thích: {String(q.body.explanation)}</div> : null}
                      {q.rejection_reason ? <div className="muted">Lý do: {q.rejection_reason}</div> : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
