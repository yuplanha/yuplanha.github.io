import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog, Dialog } from './common';
import { Icon } from './icons';
import { applyImportPlan, clearAttempts, readAllRaw, resetProgress, storageCounts, StorageCounts, wipeAll } from '../core/db';
import { ACTION_LABEL, BackupFile, backupFileName, buildBackup, ImportMode, localStateFrom, parseBackup, planImport, RawData } from '../core/backup';
import { BankMeta } from '../core/types';

const newId = (p: string) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtBytes = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

type Cleanup = null | { kind: 'attempts' | 'progress' | 'wipe' };
type Notice = { tone: 'good' | 'bad'; text: string };

export function DataPage({
  banks,
  activeId,
  onChanged,
  toast,
}: {
  banks: BankMeta[];
  activeId: string | null;
  /** affectedBank: ngân hàng bị đổi dữ liệu (undefined = tất cả) */
  onChanged: (opts: { dropAttempts?: boolean; bankId?: string }) => Promise<void>;
  toast: (text: string, tone?: 'good' | 'bad') => void;
}) {
  const [counts, setCounts] = useState<StorageCounts | null>(null);
  const [usage, setUsage] = useState<string>('');
  const [exportScope, setExportScope] = useState<string>('all');
  const [cleanScope, setCleanScope] = useState<string>('all');
  const [keepFavs, setKeepFavs] = useState(true);
  const [cleanup, setCleanup] = useState<Cleanup>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [restore, setRestore] = useState<{ backup: BackupFile; warnings: string[]; fileName: string; local: RawData } | null>(null);
  const [mode, setMode] = useState<ImportMode>('merge');
  const fileRef = useRef<HTMLInputElement>(null);

  const loadCounts = useCallback(async () => {
    setCounts(await storageCounts());
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.usage) setUsage(fmtBytes(est.usage));
    } catch {
      /* không hỗ trợ */
    }
  }, []);
  useEffect(() => {
    void loadCounts();
  }, [loadCounts, banks]);

  // phạm vi đã chọn có thể không còn tồn tại sau khi xóa ngân hàng
  const scopeOk = (s: string) => s === 'all' || banks.some((b) => b.id === s);
  const eScope = scopeOk(exportScope) ? exportScope : 'all';
  const cScope = scopeOk(cleanScope) ? cleanScope : 'all';
  const cBank = cScope === 'all' ? undefined : cScope;
  const cName = cScope === 'all' ? 'tất cả ngân hàng' : `ngân hàng "${banks.find((b) => b.id === cScope)?.name}"`;

  // ------------------------------------------------ xuất
  const doExport = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const raw = await readAllRaw();
      const file = buildBackup(raw, eScope === 'all' ? undefined : [eScope]);
      const json = JSON.stringify(file);
      const blob = new Blob([json], { type: 'application/json' });
      const filename = backupFileName();
      // Khi chạy trong trang Artifact của Claude, việc lưu file đi qua khả năng "downloads"; mở file trực tiếp thì tải bằng liên kết thường.
      const claude = (window as unknown as { claude?: { use?: (n: string) => Promise<{ save: (r: { filename: string; data: Blob }) => Promise<unknown> } | null> } }).claude;
      const host = claude?.use ? await claude.use('downloads').catch(() => null) : null;
      if (host) {
        try {
          await host.save({ filename, data: blob });
        } catch (e) {
          const code = (e as { code?: string })?.code;
          if (code === 'declined') {
            setNotice({ tone: 'bad', text: 'Bạn đã hủy việc lưu file sao lưu. Chưa có file nào được lưu.' });
            return;
          }
          throw new Error(code === 'host_unavailable' ? 'Ứng dụng này không lưu được file; hãy mở trang bằng trình duyệt hoặc máy tính.' : String((e as Error)?.message ?? e));
        }
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }
      const nq = file.banks.reduce((x, b) => x + b.questions.length, 0);
      setNotice({ tone: 'good', text: `Đã tạo bản sao lưu ${fmtBytes(blob.size)}: ${file.banks.length} ngân hàng, ${nq} câu hỏi, ${file.attempts.length} bài làm, ${file.progress.length} bản ghi tiến độ.` });
    } catch (e) {
      setNotice({ tone: 'bad', text: 'Không tạo được bản sao lưu: ' + String((e as Error)?.message ?? e) });
    } finally {
      setBusy(false);
    }
  };

  // ------------------------------------------------ nhập
  const pickFile = async (f: File | undefined) => {
    if (!f) return;
    setNotice(null);
    setBusy(true);
    try {
      const text = await f.text();
      const r = parseBackup(text);
      if (!r.ok) {
        setNotice({ tone: 'bad', text: `${r.error} ${r.hint}` });
        return;
      }
      setMode('merge');
      setRestore({ backup: r.backup, warnings: r.warnings, fileName: f.name, local: await readAllRaw() });
    } catch (e) {
      setNotice({ tone: 'bad', text: 'Không đọc được file: ' + String((e as Error)?.message ?? e) });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const plan = useMemo(() => (restore ? planImport(restore.backup, localStateFrom(restore.local), mode, newId) : null), [restore, mode]);

  const confirmRestore = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      await applyImportPlan(plan);
      await onChanged({ dropAttempts: plan.clearFirst });
      await loadCounts();
      const na = plan.attempts.length;
      toast(`Đã khôi phục: ${plan.banks.length} ngân hàng mới, ${na} bài làm, ${plan.progress.length} bản ghi tiến độ.`);
      setRestore(null);
    } catch (e) {
      setNotice({ tone: 'bad', text: 'Khôi phục thất bại, dữ liệu hiện có không bị thay đổi: ' + String((e as Error)?.message ?? e) });
      setRestore(null);
    } finally {
      setBusy(false);
    }
  };

  // ------------------------------------------------ dọn dữ liệu
  const runCleanup = async () => {
    if (!cleanup) return;
    setBusy(true);
    try {
      if (cleanup.kind === 'attempts') {
        const n = await clearAttempts(cBank);
        await onChanged({ dropAttempts: true, bankId: cBank });
        toast(`Đã xóa ${n} bài làm khỏi lịch sử.`);
      } else if (cleanup.kind === 'progress') {
        const n = await resetProgress(cBank, keepFavs);
        await onChanged({ bankId: cBank });
        toast(`Đã đặt lại tiến độ của ${n} câu hỏi.`);
      } else {
        await wipeAll();
        await onChanged({ dropAttempts: true });
        toast('Đã xóa toàn bộ dữ liệu của ứng dụng trong trình duyệt này.');
      }
      await loadCounts();
      setCleanup(null);
      setTyped('');
    } catch (e) {
      setNotice({ tone: 'bad', text: 'Không xóa được: ' + String((e as Error)?.message ?? e) });
      setCleanup(null);
    } finally {
      setBusy(false);
    }
  };

  const scopeSelect = (value: string, set: (v: string) => void, id: string) => (
    <select id={id} value={value} onChange={(e) => set(e.target.value)} aria-label="Phạm vi">
      <option value="all">Tất cả ngân hàng ({banks.length})</option>
      {banks.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
          {b.id === activeId ? ' (đang dùng)' : ''}
        </option>
      ))}
    </select>
  );

  return (
    <div className="page" data-testid="data-page">
      <section className="hero">
        <div>
          <p className="eyebrow">Quản lý dữ liệu</p>
          <h1>Sao lưu, khôi phục và dọn dữ liệu</h1>
          <p className="muted lead">Mọi dữ liệu chỉ nằm trong trình duyệt này, không được gửi đi đâu. Hãy sao lưu thường xuyên, nhất là trước khi xóa dữ liệu trình duyệt hoặc đổi máy.</p>
        </div>
      </section>

      {notice && (
        <div className={`callout ${notice.tone === 'good' ? 'good' : 'bad'}`} role="status" data-testid="data-notice">
          <Icon name={notice.tone === 'good' ? 'check' : 'alert'} />
          <div>{notice.text}</div>
        </div>
      )}

      <div className="stat-grid" data-testid="data-counts">
        <div className="stat">
          <span className="stat-num">{counts?.banks ?? '…'}</span>
          <span className="stat-label">ngân hàng câu hỏi</span>
        </div>
        <div className="stat">
          <span className="stat-num">{counts?.questions ?? '…'}</span>
          <span className="stat-label">câu hỏi</span>
        </div>
        <div className="stat">
          <span className="stat-num" data-testid="cnt-attempts">{counts?.attempts ?? '…'}</span>
          <span className="stat-label">bài làm trong lịch sử</span>
        </div>
        <div className="stat">
          <span className="stat-num" data-testid="cnt-progress">{counts?.progress ?? '…'}</span>
          <span className="stat-label">bản ghi tiến độ (đúng/sai/yêu thích)</span>
        </div>
        {usage && (
          <div className="stat">
            <span className="stat-num small-num">{usage}</span>
            <span className="stat-label">dung lượng trình duyệt đang dùng</span>
          </div>
        )}
      </div>

      <section className="panel" data-testid="export-panel">
        <h3>Sao lưu dữ liệu học tập</h3>
        <p className="muted small">
          Tạo một file .json gồm ngân hàng câu hỏi (đúng nguyên văn như đã nhập), lịch sử làm bài, tiến độ đúng/sai, câu yêu thích và thiết lập đề gần nhất. File Excel gốc của bạn không bị ảnh hưởng.
        </p>
        <div className="row-wrap">
          <label className="inline-field">
            <span className="small muted">Phạm vi</span>
            {scopeSelect(eScope, setExportScope, 'export-scope')}
          </label>
          <button className="btn primary" disabled={busy || banks.length === 0} onClick={doExport} data-testid="export-btn">
            <Icon name="download" size={16} /> Tải bản sao lưu
          </button>
        </div>
        {banks.length === 0 && <p className="muted small">Chưa có dữ liệu để sao lưu.</p>}
      </section>

      <section className="panel" data-testid="import-panel">
        <h3>Khôi phục từ bản sao lưu</h3>
        <p className="muted small">Chọn file .json đã sao lưu trước đó. Bạn sẽ được xem trước nội dung và chọn cách khôi phục trước khi có gì thay đổi.</p>
        <label className="btn inline-btn">
          <Icon name="upload" size={16} /> Chọn file sao lưu
          <input ref={fileRef} id="backup-input" type="file" accept=".json,application/json" className="sr-only" onChange={(e) => void pickFile(e.target.files?.[0])} />
        </label>
      </section>

      <section className="panel" data-testid="clean-panel">
        <h3>Xóa lịch sử và tiến độ</h3>
        <p className="muted small">Không xóa câu hỏi. Muốn xóa hoặc thay ngân hàng câu hỏi, dùng các nút ở trang Ngân hàng câu hỏi (có cảnh báo trước khi xóa).</p>
        <label className="inline-field">
          <span className="small muted">Áp dụng cho</span>
          {scopeSelect(cScope, setCleanScope, 'clean-scope')}
        </label>
        <div className="clean-actions">
          <div>
            <strong>Xóa lịch sử làm bài</strong>
            <p className="muted small">Xóa danh sách các bài đã làm và đang làm dở. Giữ nguyên đúng/sai từng câu và câu yêu thích.</p>
            <button className="btn danger-outline" disabled={banks.length === 0} onClick={() => setCleanup({ kind: 'attempts' })} data-testid="clear-attempts">
              <Icon name="trash" size={15} /> Xóa lịch sử
            </button>
          </div>
          <div>
            <strong>Đặt lại tiến độ ôn tập</strong>
            <p className="muted small">Xóa kết quả đúng/sai từng câu, danh sách cần ôn. Các câu trở về trạng thái "chưa làm".</p>
            <button className="btn danger-outline" disabled={banks.length === 0} onClick={() => setCleanup({ kind: 'progress' })} data-testid="clear-progress">
              <Icon name="refresh" size={15} /> Đặt lại tiến độ
            </button>
          </div>
        </div>
      </section>

      <section className="panel danger-zone">
        <h3>Xóa toàn bộ dữ liệu</h3>
        <p className="muted small">Xóa mọi ngân hàng câu hỏi, lịch sử, tiến độ và thiết lập trong trình duyệt này. Hãy tải bản sao lưu trước. Không thể hoàn tác.</p>
        <button className="btn danger" onClick={() => setCleanup({ kind: 'wipe' })} data-testid="wipe-all">
          <Icon name="trash" size={15} /> Xóa toàn bộ dữ liệu…
        </button>
      </section>

      {restore && plan && (
        <Dialog
          title="Khôi phục từ bản sao lưu"
          wide
          onClose={() => !busy && setRestore(null)}
          footer={
            <>
              <button className="btn" onClick={() => setRestore(null)} disabled={busy}>
                Hủy
              </button>
              <button className={`btn ${mode === 'replace' ? 'danger' : 'primary'}`} disabled={busy} onClick={() => void confirmRestore()} data-testid="restore-confirm">
                {busy ? 'Đang khôi phục…' : mode === 'replace' ? 'Thay thế toàn bộ dữ liệu' : 'Khôi phục'}
              </button>
            </>
          }
        >
          <p>
            File <strong>{restore.fileName}</strong>
            {restore.backup.exportedAt && <> · tạo lúc {new Date(restore.backup.exportedAt).toLocaleString('vi-VN')}</>}
          </p>
          <fieldset className="mode-pick">
            <legend className="small muted">Cách khôi phục</legend>
            <label className="radio">
              <input type="radio" name="rmode" checked={mode === 'merge'} onChange={() => setMode('merge')} data-mode="merge" />
              <span>
                <strong>Gộp vào dữ liệu hiện có (khuyên dùng)</strong>
                <small className="muted"> Thêm ngân hàng chưa có; với ngân hàng đã có và giống hệt thì bổ sung lịch sử, tiến độ, yêu thích còn thiếu. Không xóa gì.</small>
              </span>
            </label>
            <label className="radio">
              <input type="radio" name="rmode" checked={mode === 'replace'} onChange={() => setMode('replace')} data-mode="replace" />
              <span>
                <strong>Thay thế toàn bộ</strong>
                <small className="muted"> Xóa sạch dữ liệu hiện có rồi dùng đúng nội dung của file.</small>
              </span>
            </label>
          </fieldset>
          <table className="plan-table" data-testid="restore-plan">
            <thead>
              <tr>
                <th scope="col">Ngân hàng</th>
                <th scope="col">Sẽ làm</th>
                <th scope="col">Câu hỏi</th>
                <th scope="col">Bài làm</th>
                <th scope="col">Tiến độ</th>
              </tr>
            </thead>
            <tbody>
              {plan.report.map((r, i) => (
                <tr key={i}>
                  <td>{r.name}</td>
                  <td>{ACTION_LABEL[r.action]}</td>
                  <td>{r.questions}</td>
                  <td>{r.attempts}</td>
                  <td>{r.progress}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {mode === 'replace' && counts && (
            <p className="callout bad small" data-testid="replace-warn">
              <Icon name="alert" size={15} /> Dữ liệu hiện có sẽ bị xóa: {counts.banks} ngân hàng, {counts.questions} câu hỏi, {counts.attempts} bài làm, {counts.progress} bản ghi tiến độ. Không thể hoàn tác.
            </p>
          )}
          {restore.warnings.length > 0 && (
            <div className="callout warn small" data-testid="restore-warnings">
              <Icon name="alert" size={15} />
              <ul>
                {restore.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
        </Dialog>
      )}

      {cleanup?.kind === 'attempts' && (
        <ConfirmDialog title="Xóa lịch sử làm bài?" confirmLabel="Xóa lịch sử" danger busy={busy} onClose={() => setCleanup(null)} onConfirm={() => void runCleanup()}>
          <p>
            Toàn bộ bài làm (kể cả bài đang làm dở) của <strong>{cName}</strong> sẽ bị xóa. Kết quả đúng/sai từng câu và câu yêu thích vẫn được giữ. Không thể hoàn tác.
          </p>
        </ConfirmDialog>
      )}
      {cleanup?.kind === 'progress' && (
        <ConfirmDialog title="Đặt lại tiến độ ôn tập?" confirmLabel="Đặt lại" danger busy={busy} onClose={() => setCleanup(null)} onConfirm={() => void runCleanup()}>
          <p>
            Kết quả đúng/sai và danh sách cần ôn của <strong>{cName}</strong> sẽ bị xóa; mọi câu trở về "chưa làm". Lịch sử các bài đã làm vẫn còn. Không thể hoàn tác.
          </p>
          <label className="check">
            <input type="checkbox" checked={keepFavs} onChange={(e) => setKeepFavs(e.target.checked)} id="keep-favs" />
            <span>Giữ lại các câu đã đánh dấu yêu thích</span>
          </label>
        </ConfirmDialog>
      )}
      {cleanup?.kind === 'wipe' && (
        <ConfirmDialog title="Xóa toàn bộ dữ liệu?" confirmLabel="Xóa tất cả" danger busy={busy} disabled={typed.trim().toUpperCase() !== 'XÓA'} onClose={() => (setCleanup(null), setTyped(''))} onConfirm={() => void runCleanup()}>
          <p>
            Sẽ xóa <strong>{counts?.banks ?? 0}</strong> ngân hàng ({counts?.questions ?? 0} câu hỏi), <strong>{counts?.attempts ?? 0}</strong> bài làm và <strong>{counts?.progress ?? 0}</strong> bản ghi tiến độ. Không thể hoàn tác.
          </p>
          <label>
            Gõ <strong>XÓA</strong> để xác nhận
            <input id="wipe-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </label>
        </ConfirmDialog>
      )}
    </div>
  );
}
