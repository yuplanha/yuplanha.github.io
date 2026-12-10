import { useState } from 'react';
import { Dialog } from './common';
import { cloud } from '../core/supabase';
import { checkSubmission, EMPTY_SUB, SUB_LABEL, SUB_TYPES, SubDraft, SubmissionRepository, SubType } from '../core/submissions';

export const THANKS = 'Cảm ơn bạn đã đóng góp tài liệu cho yuplanha! Tài liệu đang chờ Admin kiểm duyệt trước khi được công khai.';

export function CommunityShare({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [d, setD] = useState<SubDraft>(EMPTY_SUB);
  const [errs, setErrs] = useState<Partial<Record<keyof SubDraft, string>>>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [fail, setFail] = useState('');
  const set = (p: Partial<SubDraft>) => setD({ ...d, ...p });
  const send = async () => {
    const e = checkSubmission(d);
    setErrs(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    setFail('');
    try {
      await new SubmissionRepository(cloud).submit(d);
      setSent(true);
      onDone();
    } catch (x) {
      setFail((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (sent)
    return (
      <Dialog title="Đã nhận tài liệu" onClose={onClose} footer={<button className="btn primary" onClick={onClose} data-testid="share-close">Đóng</button>}>
        <p className="callout good" data-testid="share-thanks">{THANKS}</p>
      </Dialog>
    );
  return (
    <Dialog
      title="Chia sẻ tài liệu của bạn"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Hủy</button>
          <button className="btn primary" disabled={busy} onClick={send} data-testid="share-send">Gửi tài liệu</button>
        </>
      }
    >
      <div className="form-grid one">
        <label>Tên tài liệu *<input id="sh-title" type="text" maxLength={200} value={d.title} onChange={(e) => set({ title: e.target.value })} />{errs.title && <span className="field-err">{errs.title}</span>}</label>
        <label>Link Google Drive *<input id="sh-url" type="url" inputMode="url" placeholder="https://drive.google.com/…" value={d.url} onChange={(e) => set({ url: e.target.value })} />{errs.url && <span className="field-err" data-testid="share-url-err">{errs.url}</span>}</label>
        <p className="muted small">Trên Google Drive: bấm <strong>Chia sẻ → Quyền truy cập chung → Bất kỳ ai có đường liên kết → Người xem</strong>. Chỉ cần quyền xem, không cần quyền chỉnh sửa và đừng gửi mật khẩu Google cho bất kỳ ai.</p>
        <label>Loại tài liệu<select id="sh-type" value={d.type} onChange={(e) => set({ type: e.target.value as SubType })}>{SUB_TYPES.map((t) => <option key={t} value={t}>{SUB_LABEL[t]}</option>)}</select></label>
        <label>Môn học / chủ đề<input id="sh-topic" type="text" maxLength={100} value={d.topic} onChange={(e) => set({ topic: e.target.value })} /></label>
        <label>Mô tả<textarea id="sh-desc" rows={3} maxLength={1000} value={d.description} onChange={(e) => set({ description: e.target.value })} />{errs.description && <span className="field-err">{errs.description}</span>}</label>
        <label>Tên người chia sẻ (không bắt buộc)<input id="sh-name" type="text" maxLength={100} value={d.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label>Email liên hệ (không bắt buộc, chỉ Admin thấy)<input id="sh-email" type="email" maxLength={200} value={d.email} onChange={(e) => set({ email: e.target.value })} />{errs.email && <span className="field-err">{errs.email}</span>}</label>
        {/* ô bẫy bot: người thật không thấy */}
        <input aria-hidden="true" tabIndex={-1} autoComplete="off" value={d.hp} onChange={(e) => set({ hp: e.target.value })} style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, opacity: 0 }} />
        <label className="radio"><input id="sh-confirm" type="checkbox" checked={d.confirm} onChange={(e) => set({ confirm: e.target.checked })} /> Tôi xác nhận mình có quyền chia sẻ tài liệu này.</label>
        {errs.confirm && <span className="field-err">{errs.confirm}</span>}
        {fail && <p className="callout bad" role="alert" data-testid="share-fail">{fail}</p>}
      </div>
    </Dialog>
  );
}
