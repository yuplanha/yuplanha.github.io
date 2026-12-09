import { useEffect, useState } from 'react';
import { Badge, ConfirmDialog, Dialog } from './common';
import { listImports, listVersions, restoreVersion, VersionInfo } from '../core/db';
import type { ImportRecord } from '../core/bankops';
import type { BankMeta } from '../core/types';
import { ADMIN_ONLY_MSG, useRole } from './role';

const MODE: Record<ImportRecord['mode'], string> = { create: 'Tạo mới', append: 'Bổ sung', replace: 'Thay thế', restore: 'Khôi phục' };
const fmt = (t: number) => new Date(t).toLocaleString('vi-VN');

export function ImportHistory({ bank, onClose, onRestored }: { bank: BankMeta; onClose: () => void; onRestored: (meta: BankMeta) => void }) {
  const { isAdmin } = useRole();
  const [imports, setImports] = useState<ImportRecord[] | null>(null);
  const [versions, setVersions] = useState<VersionInfo[]>([]);
  const [restoring, setRestoring] = useState<VersionInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = async () => {
    setImports(await listImports(bank.id));
    setVersions(await listVersions(bank.id));
  };
  useEffect(() => {
    load();
  }, [bank.id]);

  const doRestore = async () => {
    if (!restoring) return;
    setBusy(true);
    setErr('');
    try {
      const meta = await restoreVersion(restoring.id);
      setRestoring(null);
      onRestored(meta);
    } catch (e) {
      setErr('Không khôi phục được (dữ liệu hiện tại vẫn nguyên vẹn): ' + String((e as Error).message));
      setRestoring(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog title={`Lịch sử nhập và phiên bản – ${bank.name}`} wide onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Đóng</button>}>
        <p className="muted small">Phiên bản hiện tại: <strong data-testid="cur-version">{bank.version ?? 1}</strong> · {bank.questionCount} câu</p>
        {err && <p className="callout bad small">{err}</p>}

        <h3>Phiên bản có thể khôi phục</h3>
        {versions.length === 0 ? (
          <p className="muted small" data-testid="no-versions">Chưa có phiên bản cũ. Phiên bản được lưu tự động trước mỗi lần thay thế hoặc khôi phục (giữ tối đa 5 bản gần nhất).</p>
        ) : (
          <ul className="issue-list" data-testid="version-list">
            {versions.map((v) => (
              <li key={v.id}>
                <Badge tone="info">Phiên bản {v.version}</Badge>
                <span className="issue-where">{fmt(v.at)}</span>
                <span style={{ flex: 1 }}>{v.questionCount} câu · file {v.fileName} · lưu trước khi {v.reason === 'replace' ? 'thay thế' : 'khôi phục'}</span>
                <button className="btn small" disabled={!isAdmin} title={isAdmin ? '' : ADMIN_ONLY_MSG} onClick={() => setRestoring(v)} data-testid="restore-version">Khôi phục</button>
              </li>
            ))}
          </ul>
        )}

        <h3>Các lần nhập</h3>
        {imports === null ? (
          <div className="spinner" />
        ) : imports.length === 0 ? (
          <p className="muted small">Chưa có lần nhập nào được ghi lại (ngân hàng tạo trước khi có tính năng này).</p>
        ) : (
          <ul className="issue-list" data-testid="import-list">
            {imports.map((r) => (
              <li key={r.id}>
                <Badge tone={r.mode === 'append' ? 'good' : r.mode === 'create' ? 'accent' : 'warn'}>{MODE[r.mode]}</Badge>
                <span className="issue-where">{fmt(r.at)}</span>
                <span style={{ flex: 1 }}>
                  {r.fileName}: {r.total} câu trong file, thêm {r.added}
                  {r.mode === 'append' && `, trùng ${r.exact}, cần xem xét ${r.review} (bỏ ${r.skipped}), không hợp lệ ${r.invalid}`}
                  {r.topicsAdded.length > 0 && `; chủ đề mới: ${r.topicsAdded.join(', ')}`}
                  {r.note && <span className="muted small" style={{ display: 'block' }}>{r.note}</span>}
                </span>
                <span className="muted small">v{r.versionAfter}</span>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
      {restoring && (
        <ConfirmDialog title="Khôi phục phiên bản cũ?" confirmLabel="Khôi phục" busy={busy} onConfirm={doRestore} onClose={() => setRestoring(null)}>
          <p>Ngân hàng sẽ trở về phiên bản {restoring.version} ({restoring.questionCount} câu) cùng tiến độ và bài làm lúc đó.</p>
          <p>Trạng thái hiện tại được lưu lại thành một phiên bản mới nên bạn vẫn quay lại được.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
