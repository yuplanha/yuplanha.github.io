// Gửi đóng góp vào Ngân hàng chung: chọn câu, xem trước (kèm cảnh báo trùng), xác nhận quyền, gửi chờ Admin duyệt.
import { useEffect, useMemo, useState } from 'react';
import { Badge, Dialog } from './common';
import { cloud } from '../core/supabase';
import { questionToContribution, SharingRepository } from '../core/sharing';
import type { BankMeta, Question } from '../core/types';

const MAX = 500;

export function ContributeDialog({ bank, questions, onClose, onSent }: { bank: BankMeta; questions: Question[]; onClose: () => void; onSent: () => void }) {
  const usable = useMemo(() => questions.filter((q) => !q.locked), [questions]);
  const hashes = useMemo(() => usable.map((q) => questionToContribution(q).content_hash), [usable]);
  const [sel, setSel] = useState<Set<number>>(() => new Set(usable.slice(0, MAX).map((_, i) => i)));
  const [dups, setDups] = useState<Set<string>>(new Set());
  const [dupLoaded, setDupLoaded] = useState(false);
  const [name, setName] = useState(bank.name);
  const [note, setNote] = useState('');
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState('');
  const [done, setDone] = useState<{ total: number; duplicates: number } | null>(null);

  useEffect(() => {
    let live = true;
    new SharingRepository(cloud).duplicates([...new Set(hashes)]).then((d) => live && (setDups(d), setDupLoaded(true))).catch((e) => live && (setFail('Không kiểm tra được câu trùng: ' + (e as Error).message), setDupLoaded(true)));
    return () => { live = false; };
  }, [hashes]);

  const chosen = [...sel].sort((a, b) => a - b);
  const dupChosen = chosen.filter((i) => dups.has(hashes[i])).length;
  const toggle = (i: number) => setSel((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });

  const send = async () => {
    setBusy(true); setFail('');
    try {
      const r = await new SharingRepository(cloud).submit(name.trim() || bank.name, note.trim(), chosen.map((i) => usable[i]));
      setDone({ total: r.total, duplicates: r.duplicates });
    } catch (e) { setFail((e as Error).message); }
    setBusy(false);
  };

  if (done)
    return (
      <Dialog title="Đã gửi đóng góp" onClose={onSent} footer={<button className="btn primary" data-testid="contrib-close" onClick={onSent}>Đóng</button>}>
        <p className="callout good" data-testid="contrib-thanks">Cảm ơn bạn! Đã gửi {done.total} câu hỏi, trạng thái <strong>Đang chờ duyệt</strong>. Câu hỏi chỉ xuất hiện trong ngân hàng chung sau khi Admin duyệt.{done.duplicates ? ` Có ${done.duplicates} câu có thể trùng với câu đã có, Admin sẽ quyết định cách xử lý.` : ''}</p>
      </Dialog>
    );

  return (
    <Dialog
      wide
      title="Đóng góp vào Ngân hàng chung"
      onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Hủy</button><button className="btn primary" data-testid="contrib-send" disabled={busy || !ok || !chosen.length || chosen.length > MAX} onClick={() => void send()}>Gửi {chosen.length} câu cho Admin</button></>}
    >
      <div className="form-grid one">
        <label>Tên ngân hàng đóng góp<input type="text" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Ghi chú cho Admin (không bắt buộc)<textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <div className="row-between">
          <span className="small" data-testid="contrib-count">Đã chọn <strong>{chosen.length}</strong>/{usable.length} câu{dupLoaded ? ` · ${dupChosen} câu có thể trùng ngân hàng chung` : ' · đang kiểm tra trùng…'}</span>
          <span>
            <button className="btn small" data-testid="contrib-all" onClick={() => setSel(new Set(usable.slice(0, MAX).map((_, i) => i)))}>Chọn tất cả</button>{' '}
            <button className="btn small" data-testid="contrib-none" onClick={() => setSel(new Set())}>Bỏ chọn</button>{' '}
            <button className="btn small" data-testid="contrib-nodup" onClick={() => setSel(new Set(usable.map((_, i) => i).filter((i) => !dups.has(hashes[i])).slice(0, MAX)))}>Bỏ câu trùng</button>
          </span>
        </div>
        {usable.length > MAX && <p className="callout warn small">Mỗi lần gửi tối đa {MAX} câu; hãy gửi thành nhiều lần.</p>}
        <div className="contrib-list" data-testid="contrib-list">
          {usable.map((q, i) => (
            <label key={q.id} className="contrib-row">
              <input type="checkbox" checked={sel.has(i)} onChange={() => toggle(i)} aria-label={`Chọn câu ${i + 1}`} />
              <span className="small">{i + 1}. {q.text.slice(0, 160)}{q.text.length > 160 ? '…' : ''} {dups.has(hashes[i]) && <Badge tone="warn">Có thể trùng</Badge>}</span>
            </label>
          ))}
        </div>
        <label className="radio"><input type="checkbox" data-testid="contrib-confirm" checked={ok} onChange={(e) => setOk(e.target.checked)} /> Tôi xác nhận có quyền chia sẻ nội dung này, và đồng ý để Admin xem xét, chỉnh sửa hoặc từ chối.</label>
        {fail && <p className="callout bad" role="alert" data-testid="contrib-fail">{fail}</p>}
      </div>
    </Dialog>
  );
}
