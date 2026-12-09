import type { ReactNode } from 'react';
import { Opt, Question } from '../core/types';
import { Badge, TypeBadge } from './common';

function OptList({ options, mark }: { options: Opt[]; mark?: (o: Opt) => boolean }) {
  return (
    <ul className="opts">
      {options.map((o) => {
        const ok = mark?.(o);
        return (
          <li key={o.key + o.label} className={ok ? 'correct' : ''}>
            <span className="opt-label">{o.label || o.key}</span>
            <span className="opt-text">{o.text}</span>
            {ok && (
              <Badge tone="good" icon="check">
                Đáp án
              </Badge>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function QuestionBody({ q, reveal }: { q: Question; reveal: boolean }) {
  const p = q.parsed;
  switch (p.type) {
    case 'single':
      return <OptList options={p.options} mark={reveal ? (o) => o.key === p.correct : undefined} />;
    case 'multiple':
      return <OptList options={p.options} mark={reveal ? (o) => p.correct.includes(o.key) : undefined} />;
    case 'truefalse':
      return (
        <ul className="opts">
          {p.statements.map((o) => (
            <li key={o.key}>
              <span className="opt-label">{o.label || o.key}</span>
              <span className="opt-text">{o.text}</span>
              {reveal && <Badge tone={p.correct[o.key] ? 'good' : 'bad'}>{p.correct[o.key] ? 'Đúng' : 'Sai'}</Badge>}
            </li>
          ))}
        </ul>
      );
    case 'matching':
      return (
        <div className="match">
          <div>
            <h4>Vế trái</h4>
            <ul className="opts">
              {p.left.map((o) => (
                <li key={o.key}>
                  <span className="opt-label">{o.label || o.key}</span>
                  <span className="opt-text">{o.text}</span>
                  {reveal && (
                    <Badge tone="good">
                      {'→ ' + (p.right.find((r) => r.key === p.correct[o.key])?.label.replace(/[.)]$/, '') ?? p.correct[o.key]).toLowerCase()}
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h4>{p.rightSource === 'legend' ? 'Vế phải (chú giải trong câu hỏi)' : 'Vế phải'}</h4>
            <ul className="opts">
              {p.right.map((o) => (
                <li key={o.key}>
                  <span className="opt-label">{o.label || o.key}</span>
                  <span className="opt-text">{o.text}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      );
    case 'ordering':
      return (
        <>
          <OptList options={p.items} />
          {reveal && (
            <div className="seq" aria-label="Trình tự đúng">
              {p.correct.map((k, i) => (
                <span key={i} className="seq-item">
                  {i > 0 && <span className="arrow">→</span>}
                  <Badge tone="good">{p.items.find((x) => x.key === k)?.label.replace(/[.):]$/, '') ?? k}</Badge>
                </span>
              ))}
            </div>
          )}
        </>
      );
    case 'fill':
      return (
        <div className="fill">
          <p className="muted small">
            {p.mode === 'split'
              ? `Câu có ${p.blankCount} chỗ trống, nhập lần lượt theo thứ tự.`
              : 'Không tách được từng chỗ trống; sẽ chỉ có một ô nhập và cần tự đối chiếu đáp án.'}
          </p>
          {reveal && (
            <ol className="blanks">
              {p.correct.map((v, i) => (
                <li key={i}>
                  <Badge tone="good">{p.mode === 'split' ? `Chỗ trống ${i + 1}` : 'Đáp án'}</Badge> <span>{v}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      );
    default:
      return (
        <div className="fill">
          {q.optionsRaw && <pre className="raw">{q.optionsRaw}</pre>}
          <p className="muted small">Chưa nhận diện được dạng câu hỏi: hiển thị nội dung gốc, bạn cần tự đối chiếu đáp án.</p>
          {reveal && (
            <p>
              <Badge tone="good">Đáp án gốc</Badge> <span className="pre">{q.answerRaw || '(trống)'}</span>
            </p>
          )}
        </div>
      );
  }
}

export function QuestionDetail({ q, reveal, onToggle, fav, onFav, extra }: { q: Question; reveal: boolean; onToggle: () => void; fav?: boolean; onFav?: () => void; extra?: ReactNode }) {
  const notes = q.issues.filter((i) => i.severity !== 'info' || i.code.startsWith('fill') || i.code.startsWith('matching') || i.code.startsWith('options'));
  return (
    <div className="qdetail">
      <p className="qtext pre">{q.text || '(Thiếu nội dung câu hỏi)'}</p>
      <QuestionBody q={q} reveal={reveal} />
      <div className="qactions">
        <button className="btn small" onClick={onToggle} aria-expanded={reveal} data-testid="toggle-answer">
          {reveal ? 'Ẩn đáp án' : 'Xem đáp án và giải thích'}
        </button>
        {onFav && (
          <button className={`btn small ${fav ? 'on-flag' : ''}`} onClick={onFav} aria-pressed={!!fav} data-testid="bank-fav">
            ♥ {fav ? 'Đã yêu thích' : 'Yêu thích'}
          </button>
        )}
        {extra}
        {!q.gradable && <Badge tone="warn" icon="alert">Chưa chấm tự động được</Badge>}
      </div>
      {reveal && (
        <div className="reveal" data-testid="reveal">
          <dl>
            <dt>Đáp án chuẩn (nguyên văn)</dt>
            <dd className="pre answer">{q.answerRaw || '(trống)'}</dd>
            <dt>Giải thích</dt>
            <dd className="pre">{q.explanation || <span className="muted">(không có)</span>}</dd>
            <dt>Trích dẫn tài liệu</dt>
            <dd className="pre">{q.citation || <span className="muted">(không có)</span>}</dd>
          </dl>
        </div>
      )}
      {notes.length > 0 && (
        <ul className="notes">
          {notes.map((i, k) => (
            <li key={k} className={`sev-${i.severity}`}>
              <Badge tone={i.severity === 'error' ? 'bad' : i.severity === 'warning' ? 'warn' : 'info'}>
                {i.severity === 'error' ? 'Lỗi' : i.severity === 'warning' ? 'Cảnh báo' : 'Ghi chú'}
              </Badge>{' '}
              {i.message}
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">
        Dòng {q.row} trong file · <TypeBadge type={q.type} />
      </p>
    </div>
  );
}
