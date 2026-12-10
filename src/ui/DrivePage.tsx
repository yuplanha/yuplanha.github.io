import { useEffect, useMemo, useState } from 'react';
import { Badge, ConfirmDialog, Dialog, Empty } from './common';
import { Icon } from './icons';
import { checkDraft, DriveDraft, DriveFilter, DriveKind, DriveRepository, DriveResource, filterResources, KIND_LABEL, KINDS, moveResource, topicsOf, validateDriveUrl } from '../core/drive';
import { uuid } from '../core/uuid';
import { ADMIN_ONLY_MSG, useRole } from './role';
import { CommunityShare } from './CommunityShare';
import { useCloud } from './cloudHook';

const fmt = (t: number) => new Date(t).toLocaleDateString('vi-VN');
const EMPTY: DriveDraft = { title: '', description: '', topic: '', resourceType: 'auto', driveUrl: '', isPublished: true };

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function DrivePage({ toast, onChanged, repo, source }: { toast: (m: string) => void; onChanged?: () => void; repo: DriveRepository; source: 'local' | 'cloud' }) {
  const { isAdmin } = useRole();
  const [all, setAll] = useState<DriveResource[] | null>(null);
  const [error, setError] = useState('');
  const [f, setF] = useState<DriveFilter>({ q: '', topic: '', type: '', publishedOnly: true });
  const cs = useCloud();
  const [sharing, setSharing] = useState(false);
  const [editing, setEditing] = useState<{ id?: string; draft: DriveDraft } | null>(null);
  const [deleting, setDeleting] = useState<DriveResource | null>(null);

  const load = async () => {
    try {
      setAll(await repo.list());
    } catch (e) {
      setError('Không đọc được danh sách tài liệu: ' + String((e as Error).message));
    }
  };
  useEffect(() => {
    load();
  }, []);

  const publishedOnly = !isAdmin;
  const shown = useMemo(() => (all ? filterResources(all, { ...f, publishedOnly }) : []), [all, f, publishedOnly]);
  const topics = useMemo(() => topicsOf((all ?? []).filter((r) => isAdmin || r.isPublished)), [all, isAdmin]);
  const guard = (fn: () => void) => (isAdmin ? fn() : toast(ADMIN_ONLY_MSG));

  const save = async (id: string | undefined, d: DriveDraft) => {
    const c = checkDraft(d);
    if (!c.ok) return c.errors;
    const now = Date.now();
    const old = id ? all?.find((r) => r.id === id) : undefined;
    const order = old ? old.displayOrder : Math.max(-1, ...(all ?? []).map((r) => r.displayOrder)) + 1;
    try {
      await repo.putMany([{ ...c.value, id: old?.id ?? uuid(), createdAt: old?.createdAt ?? now, updatedAt: now, displayOrder: order }]);
    } catch (e) {
      return { title: (e as Error).message } as Partial<Record<keyof DriveDraft, string>>;
    }
    await load();
    onChanged?.();
    toast(old ? 'Đã cập nhật tài liệu.' : 'Đã thêm tài liệu.');
    return null;
  };

  const move = async (id: string, dir: -1 | 1) => {
    const next = moveResource(all ?? [], id, dir);
    try {
      await repo.putMany(next);
    } catch (e) {
      toast((e as Error).message);
      return;
    }
    await load();
    onChanged?.();
  };

  const togglePublish = async (r: DriveResource) => {
    try {
      await repo.put({ ...r, isPublished: !r.isPublished, updatedAt: Date.now() });
    } catch (e) {
      toast((e as Error).message);
      return;
    }
    await load();
    onChanged?.();
    toast(r.isPublished ? 'Đã ẩn tài liệu khỏi người dùng.' : 'Đã công khai tài liệu.');
  };

  return (
    <div className="page" data-testid="drive-page">
      <section className="hero">
        <div>
          <p className="eyebrow">Thư viện</p>
          <h1>Thư viện tài liệu cộng đồng</h1>
          <p className="muted lead">Tài liệu do Admin và cộng đồng chia sẻ (tài liệu cộng đồng được Admin kiểm duyệt). Bấm "Mở" để xem trên Google Drive trong thẻ mới.</p>
        </div>
        <div className="hero-actions">
          <button className="btn primary big" onClick={() => (cs.configured ? setSharing(true) : toast('Cần kết nối Supabase để gửi tài liệu cho cộng đồng.'))} data-testid="share-open">+ CHIA SẺ TÀI LIỆU CỦA BẠN</button>
        </div>
        {isAdmin && (
          <div className="hero-actions">
            <button className="btn primary" onClick={() => setEditing({ draft: EMPTY })} data-testid="drive-add">
              <Icon name="filePlus" size={16} /> Thêm tài liệu
            </button>
          </div>
        )}
      </section>

      <div className="callout info small" data-testid="drive-notice">
        <Icon name="info" />
        <div>
          Trang này chỉ lưu và mở <strong>liên kết</strong>. Để người khác xem được, tài liệu trên Google Drive phải được chia sẻ ở chế độ phù hợp
          (ví dụ "Bất kỳ ai có đường liên kết đều xem được"); nếu không, Google sẽ yêu cầu xin quyền truy cập. Ứng dụng không đọc nội dung tài liệu và không bao giờ hỏi mật khẩu Google của bạn.
          {source === 'cloud' ? (
            <>Danh sách đang lấy từ <strong data-testid="drive-source">Supabase (dùng chung nhiều thiết bị)</strong>.</>
          ) : (
            <>Danh sách hiện lưu <strong data-testid="drive-source">trong trình duyệt này</strong>; để dùng chung nhiều thiết bị hãy kết nối và đăng nhập Supabase (trang "Kết nối Supabase").</>
          )}
        </div>
      </div>

      {error && <p className="callout bad">{error}</p>}
      <section className="panel filters">
        <label className="search">
          <Icon name="search" size={16} />
          <input id="drive-search" type="search" placeholder="Tìm theo tiêu đề, mô tả, chủ đề…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        </label>
        <label className="inline-field">
          <span className="small muted">Chủ đề</span>
          <select id="drive-topic" value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })}>
            <option value="">Tất cả</option>
            {topics.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        <label className="inline-field">
          <span className="small muted">Loại</span>
          <select id="drive-type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as DriveKind | '' })}>
            <option value="">Tất cả</option>
            {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </label>
      </section>

      {all === null ? (
        <div className="spinner" role="progressbar" aria-label="Đang tải" />
      ) : shown.length === 0 ? (
        <Empty title={all.length === 0 ? 'Chưa có tài liệu nào' : 'Không có tài liệu phù hợp'} icon="book">
          {all.length === 0 ? (isAdmin ? 'Bấm "Thêm tài liệu" để dán liên kết Google Drive đầu tiên.' : 'Admin chưa công khai tài liệu nào.') : 'Thử đổi từ khóa hoặc bộ lọc.'}
        </Empty>
      ) : (
        <ul className="drive-grid" data-testid="drive-list">
          {shown.map((r, i) => {
            const v = validateDriveUrl(r.driveUrl);
            return (
              <li key={r.id} className="drive-card panel" data-testid="drive-card" data-published={r.isPublished}>
                <div className="drive-head">
                  <Badge tone="accent">{KIND_LABEL[r.resourceType]}</Badge>
                  {r.topic && <Badge>{r.topic}</Badge>}
                  {isAdmin && <Badge tone={r.isPublished ? 'good' : 'warn'}>{r.isPublished ? 'Công khai' : 'Đang ẩn'}</Badge>}
                </div>
                <h3>{r.title}</h3>
                {r.description && <p className="muted small">{r.description}</p>}
                <p className="muted small">Cập nhật {fmt(r.updatedAt)}</p>
                <div className="drive-actions">
                  {v.ok ? (
                    <a className="btn primary small" href={r.driveUrl} target="_blank" rel="noopener noreferrer" data-testid="drive-open">
                      Mở trên Drive
                    </a>
                  ) : (
                    <span className="small callout bad">Liên kết không hợp lệ</span>
                  )}
                  <button className="btn small" data-testid="drive-copy" onClick={async () => toast((await copyText(r.driveUrl)) ? 'Đã sao chép liên kết.' : 'Không sao chép được, hãy bôi đen và sao chép thủ công.')}>
                    Sao chép liên kết
                  </button>
                </div>
                {isAdmin && (
                  <div className="drive-actions admin">
                    <button className="btn small" onClick={() => setEditing({ id: r.id, draft: { title: r.title, description: r.description, topic: r.topic, resourceType: r.resourceType, driveUrl: r.driveUrl, isPublished: r.isPublished } })} data-testid="drive-edit">Sửa</button>
                    <button className="btn small" onClick={() => togglePublish(r)} data-testid="drive-toggle">{r.isPublished ? 'Ẩn' : 'Công khai'}</button>
                    <button className="btn small" disabled={i === 0 || !!f.q || !!f.topic || !!f.type} onClick={() => move(r.id, -1)} aria-label="Lên" data-testid="drive-up">↑</button>
                    <button className="btn small" disabled={i === shown.length - 1 || !!f.q || !!f.topic || !!f.type} onClick={() => move(r.id, 1)} aria-label="Xuống" data-testid="drive-down">↓</button>
                    <button className="btn small danger-outline" onClick={() => guard(() => setDeleting(r))} data-testid="drive-delete">Xóa</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {sharing && <CommunityShare onClose={() => setSharing(false)} onDone={() => undefined} />}
      {editing && <DriveForm key={editing.id ?? 'new'} initial={editing.draft} isEdit={!!editing.id} topics={topics} onClose={() => setEditing(null)} onSave={async (d) => {
        const errs = await save(editing.id, d);
        if (!errs) setEditing(null);
        return errs;
      }} />}
      {deleting && (
        <ConfirmDialog title="Xóa tài liệu?" confirmLabel="Xóa" danger onConfirm={async () => { try { await repo.remove(deleting.id); await load(); onChanged?.(); toast('Đã xóa tài liệu.'); } catch (e) { toast((e as Error).message); } setDeleting(null); }} onClose={() => setDeleting(null)}>
          <p>Xóa "<strong>{deleting.title}</strong>" khỏi thư viện. File gốc trên Google Drive không bị ảnh hưởng. Nếu chỉ muốn tạm ẩn, hãy dùng nút "Ẩn".</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function DriveForm({ initial, isEdit, topics, onClose, onSave }: { initial: DriveDraft; isEdit: boolean; topics: string[]; onClose: () => void; onSave: (d: DriveDraft) => Promise<Partial<Record<keyof DriveDraft, string>> | null> }) {
  const [d, setD] = useState(initial);
  const [errs, setErrs] = useState<Partial<Record<keyof DriveDraft, string>>>({});
  const [busy, setBusy] = useState(false);
  const live = d.driveUrl.trim() ? validateDriveUrl(d.driveUrl) : null;
  const set = (p: Partial<DriveDraft>) => setD({ ...d, ...p });
  return (
    <Dialog
      title={isEdit ? 'Sửa tài liệu' : 'Thêm tài liệu Google Drive'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Hủy</button>
          <button
            className="btn primary"
            disabled={busy}
            data-testid="drive-save"
            onClick={async () => {
              setBusy(true);
              try {
                setErrs((await onSave(d)) ?? {});
              } finally {
                setBusy(false);
              }
            }}
          >
            {isEdit ? 'Lưu thay đổi' : 'Thêm'}
          </button>
        </>
      }
    >
      <div className="form-grid one">
        <label>
          Tiêu đề *
          <input id="drive-title" type="text" value={d.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
          {errs.title && <span className="field-err">{errs.title}</span>}
        </label>
        <label>
          Liên kết Google Drive *
          <input id="drive-url" type="url" inputMode="url" placeholder="https://drive.google.com/file/d/…" value={d.driveUrl} onChange={(e) => set({ driveUrl: e.target.value })} />
          {live && live.ok && <span className="small" data-testid="url-ok">Hợp lệ: {KIND_LABEL[live.kind]}</span>}
          {(errs.driveUrl || (live && !live.ok)) && <span className="field-err" data-testid="url-err">{errs.driveUrl ?? (live && !live.ok ? live.error : '')}</span>}
        </label>
        <label>
          Mô tả
          <textarea id="drive-desc" rows={3} maxLength={1000} value={d.description} onChange={(e) => set({ description: e.target.value })} />
        </label>
        <label>
          Chủ đề
          <input id="drive-topic-input" type="text" list="drive-topics" value={d.topic} maxLength={80} onChange={(e) => set({ topic: e.target.value })} />
          <datalist id="drive-topics">{topics.map((t) => <option key={t} value={t} />)}</datalist>
        </label>
        <label>
          Loại tài liệu
          <select id="drive-kind" value={d.resourceType} onChange={(e) => set({ resourceType: e.target.value as DriveDraft['resourceType'] })}>
            <option value="auto">Tự nhận diện từ liên kết</option>
            {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </label>
        <label className="radio">
          <input id="drive-published" type="checkbox" checked={d.isPublished} onChange={(e) => set({ isPublished: e.target.checked })} />
          <span>Công khai cho người dùng (bỏ chọn để ẩn)</span>
        </label>
      </div>
    </Dialog>
  );
}
