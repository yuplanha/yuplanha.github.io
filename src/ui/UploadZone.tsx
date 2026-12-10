import { useRef, useState } from 'react';
import { Icon } from './icons';
import { useSyncState } from './cloudHook';

export function UploadZone({ onFile, compact, label }: { onFile: (f: File) => void; compact?: boolean; label?: string }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pick = (files: FileList | null) => {
    if (files && files[0]) onFile(files[0]);
    if (input.current) input.current.value = '';
  };
  const sync = useSyncState();
  return (
    <div
      className={`upload ${over ? 'over' : ''} ${compact ? 'compact' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        pick(e.dataTransfer.files);
      }}
      data-testid="upload-zone"
    >
      <div className="upload-icon">
        <Icon name="upload" size={compact ? 20 : 28} />
      </div>
      <div className="upload-text">
        <strong>{label ?? 'Kéo thả file Excel vào đây'}</strong>
        <span className="muted small">{sync.status === 'ok' ? 'Định dạng .xlsx. File được đọc trên trình duyệt, sau đó Admin lưu lên Supabase để mọi thiết bị dùng chung ngân hàng câu hỏi.' : 'Định dạng .xlsx. Đang dùng dữ liệu cục bộ: file chỉ lưu trên máy này. Đăng nhập Supabase để dùng chung giữa các thiết bị.'}</span>
      </div>
      <label className="btn primary upload-btn">
        Chọn file Excel
        <input
          ref={input}
          id="file-input"
          type="file"
          accept=".xlsx,.xlsm,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
          onChange={(e) => pick(e.target.files)}
          className="sr-only"
        />
      </label>
    </div>
  );
}
