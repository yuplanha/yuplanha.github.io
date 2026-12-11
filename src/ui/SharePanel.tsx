// Cài đặt chia sẻ của ngân hàng CÁ NHÂN: 3 lựa chọn dạng thẻ; mặc định "Chỉ mình tôi".
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Badge, ConfirmDialog } from './common';
import { Icon } from './icons';
import { cloud } from '../core/supabase';
import { CONTRIB_LABEL, MODE_LABEL, SharingMode, SharingRepository, shareUrl, SubmissionRow } from '../core/sharing';
import type { BankMeta, Question } from '../core/types';
import { ContributeDialog } from './ContributeDialog';

const CARDS: { mode: SharingMode; title: string; desc: string }[] = [
  { mode: 'private', title: 'Chỉ mình tôi', desc: 'Chỉ tài khoản của bạn xem và làm bài. Đây là lựa chọn mặc định.' },
  { mode: 'public_submission', title: 'Đóng góp vào Ngân hàng chung', desc: 'Gửi một số hoặc toàn bộ câu hỏi cho Admin xem xét. Câu được duyệt sẽ được SAO CHÉP vào ngân hàng chung; ngân hàng của bạn vẫn là của bạn.' },
  { mode: 'link', title: 'Chia sẻ bằng liên kết', desc: 'Ai có liên kết đều xem và làm bài được (không sửa được). Ngân hàng không xuất hiện trong danh sách chung. Bạn có thể thu hồi bất cứ lúc nào.' },
];

export function SharePanel({ bank, questions, toast, onUploadFirst }: { bank: BankMeta; questions: Question[]; toast: (m: string) => void; onUploadFirst: () => Promise<void> }) {
  const [mode, setMode] = useState<SharingMode>('private');
  const [token, setToken] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [contrib, setContrib] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<SharingMode | null>(null);
  const [subs, setSubs] = useState<SubmissionRow[]>([]);
  const repo = new SharingRepository(cloud);
  const rid = bank.remoteId;

  const load = useCallback(async () => {
    if (!rid) return;
    try {
      const st = await new SharingRepository(cloud).getState(rid);
      if (st) { setMode(st.mode); setToken(st.token); }
      setSubs((await new SharingRepository(cloud).listSubmissions()).slice(0, 5));
      setErr('');
    } catch (e) { setErr(String((e as Error).message ?? e)); }
    setLoaded(true);
  }, [rid, bank.name]);
  useEffect(() => { setLoaded(false); void load(); }, [load]);

  const apply = async (m: SharingMode, regenerate = false) => {
    if (!rid) return;
    setBusy(true); setErr('');
    try {
      const t = await repo.setSharing(rid, m, regenerate);
      setMode(m); setToken(t);
      toast(m === 'link' ? (regenerate ? 'Đã tạo liên kết mới; liên kết cũ không còn dùng được.' : 'Đã bật chia sẻ bằng liên kết.') : m === 'private' ? 'Ngân hàng đã trở về chế độ riêng tư. Mọi liên kết cũ đã bị thu hồi.' : 'Đã chọn đóng góp vào Ngân hàng chung.');
    } catch (e) { setErr(String((e as Error).message ?? e)); }
    setBusy(false);
  };
  const choose = (m: SharingMode) => {
    if (m === mode || busy) return;
    if (mode === 'link') return setConfirmRevoke(m); // rời chế độ liên kết = thu hồi liên kết
    void apply(m);
  };

  if (!rid)
    return (
      <section className="panel share-panel" data-testid="share-panel">
        <h3>Bạn muốn chia sẻ ngân hàng câu hỏi này như thế nào?</h3>
        <p className="muted small">Ngân hàng này mới chỉ nằm trong máy, chưa được lưu lên tài khoản của bạn nên chưa thể chia sẻ.</p>
        <button className="btn small" data-testid="share-upload" onClick={() => void onUploadFirst().then(load)}>Lưu lên tài khoản của tôi</button>
      </section>
    );

  const url = token ? shareUrl(token) : '';
  return (
    <section className="panel share-panel" data-testid="share-panel">
      <h3>Bạn muốn chia sẻ ngân hàng câu hỏi này như thế nào?</h3>
      {!loaded && <p className="muted small">Đang tải cài đặt…</p>}
      <div className="share-cards" role="radiogroup" aria-label="Chế độ chia sẻ">
        {CARDS.map((c) => (
          <label key={c.mode} className={`share-card ${mode === c.mode ? 'on' : ''}`} data-testid={`mode-${c.mode}`}>
            <input type="radio" name="share-mode" checked={mode === c.mode} disabled={busy || !loaded} onChange={() => choose(c.mode)} />
            <span><strong>{c.title}</strong><span className="muted small block">{c.desc}</span></span>
          </label>
        ))}
      </div>
      {err && <p className="callout bad small" role="alert" data-testid="share-err">{err}</p>}

      {mode === 'link' && token && (
        <div className="share-link" data-testid="link-panel">
          <p className="small">Liên kết chia sẻ (chỉ xem và làm bài):</p>
          <div className="share-link-row">
            <input readOnly value={url} aria-label="Liên kết chia sẻ" data-testid="link-url" onFocus={(e) => e.currentTarget.select()} />
            <button className="btn small" data-testid="link-copy" onClick={() => { void navigator.clipboard?.writeText(url).then(() => toast('Đã sao chép liên kết.'), () => toast('Không sao chép được, hãy chọn và sao chép thủ công.')); }}>Sao chép</button>
          </div>
          <div className="share-link-row">
            <button className="btn small" disabled={busy} data-testid="link-regen" onClick={() => void apply('link', true)}>Tạo liên kết mới (thu hồi liên kết cũ)</button>
            <button className="btn small danger-outline" disabled={busy} data-testid="link-off" onClick={() => setConfirmRevoke('private')}>Tắt chia sẻ</button>
          </div>
          <p className="muted small">Người nhận không thấy đáp án trong dữ liệu tải về; đáp án chỉ hiện khi họ nộp bài. Người nhận không sửa hay xóa được ngân hàng của bạn.</p>
        </div>
      )}

      {mode === 'public_submission' && (
        <div className="share-contrib" data-testid="contrib-panel">
          <button className="btn primary" data-testid="contrib-open" onClick={() => setContrib(true)}><Icon name="upload" size={16} /> Chọn câu hỏi để gửi đóng góp</button>
          <p className="muted small">Câu hỏi gửi đi là một bản sao tại thời điểm gửi. Sửa ngân hàng của bạn sau đó không làm thay đổi câu đã được duyệt, và câu chung đã có sẽ không bị ghi đè.</p>
        </div>
      )}

      {subs.length > 0 && (
        <div className="share-subs" data-testid="my-subs">
          <p className="small"><strong>Yêu cầu đóng góp gần đây của bạn</strong></p>
          <ul className="plain">
            {subs.map((s) => (
              <li key={s.id} data-testid="my-sub" data-status={s.status}>
                <Badge tone={s.status === 'approved' ? 'good' : s.status === 'rejected' ? 'bad' : s.status === 'partially_approved' ? 'info' : 'warn'}>{CONTRIB_LABEL[s.status]}</Badge>{' '}
                {s.bank_name} · {new Date(s.created_at).toLocaleDateString('vi-VN')}
                {s.rejection_reason ? <span className="muted small"> · Lý do: {s.rejection_reason}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {contrib && createPortal(<ContributeDialog bank={bank} questions={questions} onClose={() => setContrib(false)} onSent={() => { setContrib(false); void load(); }} />, document.body)}
      {confirmRevoke && createPortal(
        <ConfirmDialog title="Thu hồi liên kết chia sẻ?" confirmLabel="Thu hồi" danger onClose={() => setConfirmRevoke(null)} onConfirm={() => { const m = confirmRevoke; setConfirmRevoke(null); void apply(m); }}>
          <p>Liên kết hiện tại sẽ <strong>ngừng hoạt động ngay</strong>. Những người đã có liên kết sẽ không mở được ngân hàng này nữa (bản đã lưu trên máy họ sẽ bị gỡ khi họ mở lại ứng dụng). Chuyển sang: <strong>{MODE_LABEL[confirmRevoke]}</strong>.</p>
        </ConfirmDialog>, document.body)}
    </section>
  );
}
