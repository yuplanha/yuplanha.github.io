import { useState } from 'react';
import { Dialog } from './common';
import { TopicStat } from '../core/types';

export function TopicManager({
  topics,
  onSave,
  onReset,
  onClose,
}: {
  topics: TopicStat[];
  onSave: (mapping: Record<string, string>) => Promise<void>;
  onReset: () => Promise<void>;
  onClose: () => void;
}) {
  const [names, setNames] = useState<Record<string, string>>(Object.fromEntries(topics.map((t) => [t.name, t.name])));
  const [busy, setBusy] = useState(false);
  const merged = new Map<string, number>();
  for (const t of topics) {
    const n = (names[t.name] ?? t.name).trim() || t.name;
    merged.set(n, (merged.get(n) ?? 0) + t.count);
  }
  const changed = topics.some((t) => (names[t.name] ?? t.name).trim() !== t.name);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Quản lý nhóm nội dung"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={() => run(onReset)} disabled={busy} title="Đưa về nhóm do hệ thống tự nhận diện">
            Khôi phục tự động
          </button>
          <button className="btn" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button
            className="btn primary"
            disabled={busy || !changed}
            data-testid="topics-save"
            onClick={() =>
              run(() =>
                onSave(
                  Object.fromEntries(topics.map((t) => [t.name, (names[t.name] ?? t.name).trim() || t.name])),
                ),
              )
            }
          >
            Lưu thay đổi
          </button>
        </>
      }
    >
      <p className="muted small">Sửa tên để đổi tên nhóm. Đặt hai nhóm cùng một tên để gộp chúng lại. Nội dung câu hỏi không bị thay đổi.</p>
      <ul className="topic-edit">
        {topics.map((t, i) => (
          <li key={t.name}>
            <input
              aria-label={`Tên nhóm ${t.name}`}
              id={`topic-name-${i}`}
              type="text"
              value={names[t.name] ?? ''}
              onChange={(e) => setNames({ ...names, [t.name]: e.target.value })}
            />
            <span className="muted small">{t.count} câu</span>
          </li>
        ))}
      </ul>
      {changed && (
        <p className="small">
          Sau khi lưu: <strong>{merged.size}</strong> nhóm.
        </p>
      )}
    </Dialog>
  );
}
