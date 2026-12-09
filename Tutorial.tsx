import { useState } from 'react';
import { Icon, IconName } from './icons';

export interface TutStep {
  icon: IconName;
  title: string;
  short: string;
  desc: string;
  points: string[];
  art: 'sheet' | 'modes' | 'preview' | 'topic' | 'result';
}

export const STEPS: TutStep[] = [
  {
    icon: 'filePlus',
    title: 'Chuẩn bị file Excel',
    short: 'Soạn file .xlsx có cột Câu hỏi và Đáp án đúng.',
    desc: 'Mỗi dòng là một câu hỏi. Chỉ cần hai cột bắt buộc, các cột còn lại giúp ngân hàng đầy đủ hơn.',
    points: ['Bắt buộc: "Câu hỏi" và "Đáp án đúng".', 'Nên có: STT, các phương án A–D, Giải thích, Trích dẫn, Chủ đề.', 'Dùng định dạng .xlsx (không dùng .csv để khỏi lỗi tiếng Việt).'],
    art: 'sheet',
  },
  {
    icon: 'database',
    title: 'Chọn cách nhập',
    short: 'Tạo mới, Bổ sung hoặc Thay thế.',
    desc: 'Vào Ngân hàng câu hỏi, mục "Nhập câu hỏi", rồi chọn file. Hộp thoại xem trước sẽ hỏi bạn muốn nhập kiểu nào.',
    points: ['Tạo mới: tạo một ngân hàng riêng.', 'Bổ sung: thêm câu vào ngân hàng đang có, giữ nguyên câu cũ.', 'Thay thế: đổi toàn bộ bằng file mới, bản cũ được lưu để khôi phục.'],
    art: 'modes',
  },
  {
    icon: 'search',
    title: 'Xem trước và kiểm tra trùng',
    short: 'Đọc thống kê, câu trùng và lỗi trước khi lưu.',
    desc: 'Chưa có gì được lưu cho tới khi bạn xác nhận. Khi bổ sung, hệ thống so khớp nội dung câu hỏi, phương án và đáp án (không dựa vào STT).',
    points: ['Câu trùng hoàn toàn được bỏ qua.', 'Câu giống nhau hoặc khác đáp án cần Admin xem xét, mặc định không thêm.', 'Câu thiếu nội dung hoặc đáp án bị loại, không tự nhập.'],
    art: 'preview',
  },
  {
    icon: 'tag',
    title: 'Gán chủ đề và xác nhận',
    short: 'Chọn chủ đề cho câu mới rồi bấm Bổ sung.',
    desc: 'Gán câu mới vào một chủ đề có sẵn, tạo chủ đề mới, hoặc lấy theo file. Rồi tick các câu cần xem xét mà bạn muốn thêm.',
    points: ['Có thể lấy chủ đề từ tên file.', 'Số câu sẽ thêm được cập nhật ngay khi bạn tick.', 'Việc lưu là một giao dịch: lỗi giữa chừng thì không thay đổi gì.'],
    art: 'topic',
  },
  {
    icon: 'check',
    title: 'Kiểm tra kết quả',
    short: 'Xem câu mới, lịch sử nhập, khôi phục nếu cần.',
    desc: 'Câu mới được đánh số tiếp theo (ví dụ 701–800) nhưng STT gốc trong file vẫn được lưu. Mọi lần nhập đều được ghi lại.',
    points: ['Tiến độ, yêu thích và lịch sử thi của câu cũ không bị mất.', 'Mở "Lịch sử nhập" để xem từng lần nhập.', 'Sau khi thay thế, có thể khôi phục phiên bản cũ.'],
    art: 'result',
  },
];

function Art({ kind }: { kind: TutStep['art'] }) {
  const row = (cells: string[], head = false, key?: number) => (
    <div className={`art-row ${head ? 'head' : ''}`} key={key}>
      {cells.map((c, i) => (
        <span key={i}>{c}</span>
      ))}
    </div>
  );
  return (
    <div className="tut-art" aria-hidden="true">
      {kind === 'sheet' && (
        <div className="art-sheet">
          {row(['STT', 'Câu hỏi', 'Đáp án đúng'], true)}
          {row(['1', 'Tim có mấy buồng?', 'D'])}
          {row(['2', 'Chọn các ý đúng…', 'A, C'])}
          {row(['3', '…', '…'])}
        </div>
      )}
      {kind === 'modes' && (
        <div className="art-modes">
          <div><Icon name="filePlus" size={22} /><b>Tạo mới</b></div>
          <div className="on"><Icon name="download" size={22} /><b>Bổ sung</b></div>
          <div><Icon name="refresh" size={22} /><b>Thay thế</b></div>
        </div>
      )}
      {kind === 'preview' && (
        <div className="art-preview">
          <div><b>100</b><small>câu mới</small></div>
          <div><b>20</b><small>trùng</small></div>
          <div><b>3</b><small>xem xét</small></div>
        </div>
      )}
      {kind === 'topic' && (
        <div className="art-topic">
          <span className="chip">Chủ đề: Giải phẫu</span>
          <span className="art-check">☑ Thêm 100 câu</span>
        </div>
      )}
      {kind === 'result' && (
        <div className="art-sheet">
          {row(['#', 'Nguồn', 'STT gốc'], true)}
          {row(['700', 'file cũ', '700'])}
          {row(['701', 'file thêm', '1'])}
          {row(['702', 'file thêm', '2'])}
        </div>
      )}
    </div>
  );
}

export function Tutorial({ onStart }: { onStart: () => void }) {
  const [i, setI] = useState(0);
  const s = STEPS[i];
  const last = i === STEPS.length - 1;
  return (
    <div className="page" data-testid="tutorial">
      <section className="hero">
        <div>
          <p className="eyebrow">Hướng dẫn</p>
          <h1>HƯỚNG DẪN NHẬP CÂU HỎI</h1>
          <p className="muted lead">5 bước để thêm câu hỏi vào ngân hàng một cách an toàn.</p>
        </div>
      </section>

      <div className="tut-progress" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={i + 1} aria-label={`Bước ${i + 1} trên ${STEPS.length}`}>
        <div className="tut-bar"><div style={{ width: `${((i + 1) / STEPS.length) * 100}%` }} /></div>
        <span className="small muted" data-testid="tut-count">Bước {i + 1}/{STEPS.length}</span>
      </div>
      <ol className="tut-dots">
        {STEPS.map((st, k) => (
          <li key={k}>
            <button className={k === i ? 'on' : k < i ? 'done' : ''} onClick={() => setI(k)} aria-label={`Bước ${k + 1}: ${st.title}`} aria-current={k === i ? 'step' : undefined}>{k + 1}</button>
          </li>
        ))}
      </ol>

      <section className="panel tut-card" data-testid="tut-step" data-step={i + 1}>
        <div className="tut-num" aria-hidden="true">{i + 1}</div>
        <div className="tut-body">
          <h2><Icon name={s.icon} size={22} /> {s.title}</h2>
          <p>{s.desc}</p>
          <ul>{s.points.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
        <Art kind={s.art} />
      </section>

      <div className="tut-nav">
        <button className="btn" onClick={() => setI(i - 1)} disabled={i === 0} data-testid="tut-back">Quay lại</button>
        {last ? (
          <button className="btn primary big" onClick={onStart} data-testid="tut-finish">BẮT ĐẦU NHẬP CÂU HỎI</button>
        ) : (
          <button className="btn primary" onClick={() => setI(i + 1)} data-testid="tut-next">Tiếp theo</button>
        )}
      </div>
    </div>
  );
}

export function QuickGuide({ onMore }: { onMore: () => void }) {
  return (
    <section className="panel" data-testid="quick-guide">
      <div className="panel-head">
        <h3>Hướng dẫn nhanh: nhập câu hỏi</h3>
        <button className="btn small" onClick={onMore} data-testid="guide-more">Xem hướng dẫn chi tiết</button>
      </div>
      <ol className="quick-steps">
        {STEPS.map((s, k) => (
          <li key={k}><span className="qs-num">{k + 1}</span><span><strong>{s.title}.</strong> <span className="muted small">{s.short}</span></span></li>
        ))}
      </ol>
    </section>
  );
}
