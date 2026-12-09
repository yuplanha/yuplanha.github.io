// Giao diện trả lời cho từng dạng câu hỏi. state='edit': đang làm; state='review': khóa và hiện đúng/sai.

import { useState } from 'react';
import { AnswerValue, fillMarks } from '../core/grade';
import type { Slot } from '../core/exam';
import type { Opt, Question } from '../core/types';
import { Badge } from './common';

interface Props {
  q: Question;
  slot: Slot;
  value: AnswerValue;
  onChange: (v: AnswerValue) => void;
  state: 'edit' | 'review';
}

function ordered(opts: Opt[], order: string[]): Opt[] {
  if (!order.length) return opts;
  const out = order.map((k) => opts.find((o) => o.key === k)).filter(Boolean) as Opt[];
  // phòng khi dữ liệu thay đổi: thêm các phần còn thiếu
  for (const o of opts) if (!out.includes(o)) out.push(o);
  return out;
}

const labelOf = (o?: Opt) => (o ? o.label.replace(/[.):]$/, '') : '');

export function AnswerInput({ q, slot, value, onChange, state }: Props) {
  const p = q.parsed;
  const review = state === 'review';
  const dis = review;

  if (p.type === 'single' || p.type === 'multiple') {
    const multi = p.type === 'multiple';
    const picked = new Set<string>(multi ? ((value as string[]) ?? []) : value ? [value as string] : []);
    const correct = new Set<string>(multi ? p.correct : [p.correct]);
    return (
      <div className="choices" role={multi ? 'group' : 'radiogroup'} aria-label={multi ? 'Chọn một hoặc nhiều đáp án' : 'Chọn một đáp án'}>
        {multi && !review && <p className="hint">Chọn tất cả các đáp án đúng. Câu chỉ được tính đúng khi chọn đủ và chọn đúng.</p>}
        {ordered(p.options, slot.order).map((o) => {
          const isPicked = picked.has(o.key);
          const isCorrect = correct.has(o.key);
          return (
            <label
              key={o.key}
              className={`choice ${isPicked ? 'picked' : ''} ${review && isCorrect ? 'correct' : ''} ${review && isPicked && !isCorrect ? 'wrong' : ''}`}
            >
              <input
                type={multi ? 'checkbox' : 'radio'}
                name={`q-${q.id}`}
                checked={isPicked}
                disabled={dis}
                data-key={o.key}
                onChange={() => {
                  if (multi) {
                    const n = new Set(picked);
                    n.has(o.key) ? n.delete(o.key) : n.add(o.key);
                    onChange(p.options.map((x) => x.key).filter((k) => n.has(k)));
                  } else onChange(o.key);
                }}
              />
              <span className="opt-label">{o.label || o.key}</span>
              <span className="opt-text">{o.text}</span>
              {review && isCorrect && (
                <Badge tone="good" icon="check">
                  Đáp án đúng
                </Badge>
              )}
              {review && isPicked && !isCorrect && <Badge tone="bad">Bạn đã chọn</Badge>}
            </label>
          );
        })}
      </div>
    );
  }

  if (p.type === 'truefalse') {
    const v = (value as Record<string, boolean>) ?? {};
    return (
      <div className="tf-list">
        {!review && <p className="hint">Đánh giá từng nhận định là Đúng hoặc Sai. Câu chỉ được tính đúng khi tất cả nhận định đều đúng.</p>}
        {ordered(p.statements, slot.order).map((s) => {
          const mine = v[s.key];
          const right = p.correct[s.key];
          const ok = mine === right;
          return (
            <div key={s.key} className={`tf-row ${review ? (ok ? 'correct' : 'wrong') : ''}`}>
              <div className="tf-text">
                <span className="opt-label">{s.label || s.key}</span>
                <span className="opt-text">{s.text}</span>
              </div>
              <div className="tf-btns" role="radiogroup" aria-label={`Nhận định ${s.key}`}>
                {[true, false].map((b) => (
                  <label key={String(b)} className={`seg-radio ${mine === b ? 'on' : ''} ${review && right === b ? 'is-correct' : ''}`}>
                    <input
                      type="radio"
                      name={`tf-${q.id}-${s.key}`}
                      checked={mine === b}
                      disabled={dis}
                      data-key={s.key}
                      data-val={b ? 'true' : 'false'}
                      onChange={() => onChange({ ...v, [s.key]: b })}
                    />
                    {b ? 'Đúng' : 'Sai'}
                  </label>
                ))}
              </div>
              {review && (
                <span className="tf-note">
                  {mine === undefined ? <Badge tone="warn">Chưa chọn</Badge> : ok ? <Badge tone="good" icon="check">Đúng</Badge> : <Badge tone="bad">Sai</Badge>}{' '}
                  <span className="muted small">Đáp án: {right ? 'Đúng' : 'Sai'}</span>
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  if (p.type === 'matching') {
    const v = (value as Record<string, string>) ?? {};
    return (
      <div className="matching">
        {!review && <p className="hint">Chọn mục ở vế phải tương ứng với từng mục ở vế trái.</p>}
        <div className="match-ref">
          <h4>{p.rightSource === 'legend' ? 'Các lựa chọn (theo chú giải trong câu hỏi)' : 'Vế phải'}</h4>
          <ul className="opts compact">
            {p.right.map((o) => (
              <li key={o.key}>
                <span className="opt-label">{o.label || o.key}</span>
                <span className="opt-text">{o.text}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="match-rows">
          {p.left.map((l) => {
            const mine = v[l.key];
            const right = p.correct[l.key];
            const ok = mine === right;
            return (
              <div key={l.key} className={`match-row ${review ? (ok ? 'correct' : 'wrong') : ''}`}>
                <div className="tf-text">
                  <span className="opt-label">{l.label || l.key}</span>
                  <span className="opt-text">{l.text}</span>
                </div>
                <select
                  aria-label={`Ghép cho mục ${l.key}`}
                  data-key={l.key}
                  value={mine ?? ''}
                  disabled={dis}
                  onChange={(e) => onChange({ ...v, [l.key]: e.target.value })}
                >
                  <option value="">— chọn —</option>
                  {p.right.map((o) => (
                    <option key={o.key} value={o.key}>
                      {labelOf(o)}. {o.text.length > 60 ? o.text.slice(0, 60) + '…' : o.text}
                    </option>
                  ))}
                </select>
                {review && (
                  <span className="tf-note">
                    {ok ? <Badge tone="good" icon="check">Đúng</Badge> : <Badge tone="bad">{mine ? 'Sai' : 'Chưa chọn'}</Badge>}{' '}
                    <span className="muted small">Đáp án: {labelOf(p.right.find((o) => o.key === right)) || right}</span>
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (p.type === 'ordering') {
    return <OrderingInput q={q} slot={slot} value={value as string[] | null} onChange={onChange} review={review} />;
  }

  if (p.type === 'fill') {
    const arr = Array.isArray(value) ? (value as string[]) : [];
    const n = p.mode === 'split' ? p.blankCount : 1;
    const marks = fillMarks(q, value);
    return (
      <div className="fill-inputs">
        {!review && (
          <p className="hint">
            {p.mode === 'split'
              ? n > 1
                ? `Điền lần lượt ${n} chỗ trống theo thứ tự xuất hiện trong câu hỏi. Không phân biệt chữ hoa/chữ thường và khoảng trắng thừa.`
                : 'Điền vào chỗ trống. Không phân biệt chữ hoa/chữ thường và khoảng trắng thừa.'
              : 'Câu này chưa thể tự chấm. Hãy nhập câu trả lời của bạn, sau khi nộp bạn tự đối chiếu với đáp án.'}
          </p>
        )}
        {Array.from({ length: n }, (_, i) => (
          <div key={i} className={`fill-row ${review && p.mode === 'split' ? (marks[i] ? 'correct' : 'wrong') : ''}`}>
            <label>
              <span>{n > 1 ? `Chỗ trống ${i + 1}` : 'Câu trả lời'}</span>
              <input
                type="text"
                autoComplete="off"
                data-blank={i}
                value={arr[i] ?? ''}
                disabled={dis}
                onChange={(e) => {
                  const next = Array.from({ length: n }, (_, k) => arr[k] ?? '');
                  next[i] = e.target.value;
                  onChange(next);
                }}
              />
            </label>
            {review && p.mode === 'split' && (
              <span className="tf-note">
                {marks[i] ? <Badge tone="good" icon="check">Đúng</Badge> : <Badge tone="bad">Sai</Badge>} <span className="muted small">Đáp án: {p.correct[i]}</span>
              </span>
            )}
          </div>
        ))}
      </div>
    );
  }

  // unknown: nhập tự do, không tự chấm
  return (
    <div className="fill-inputs">
      {q.optionsRaw && <pre className="raw">{q.optionsRaw}</pre>}
      {!review && <p className="hint">Hệ thống chưa nhận diện chắc chắn dạng câu này nên không tự chấm. Nhập câu trả lời của bạn rồi tự đối chiếu sau khi nộp.</p>}
      <label>
        <span>Câu trả lời của bạn</span>
        <textarea rows={3} value={typeof value === 'string' ? value : ''} disabled={dis} onChange={(e) => onChange(e.target.value)} data-unknown="1" />
      </label>
    </div>
  );
}

function OrderingInput({
  q,
  slot,
  value,
  onChange,
  review,
}: {
  q: Question;
  slot: Slot;
  value: string[] | null;
  onChange: (v: AnswerValue) => void;
  review: boolean;
}) {
  const p = q.parsed;
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  if (p.type !== 'ordering') return null;
  const initial = ordered(p.items, slot.order).map((o) => o.key);
  const cur = value && value.length ? value : initial;
  const byKey = (k: string) => p.items.find((o) => o.key === k);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= cur.length || from === to) return;
    const n = cur.slice();
    const [x] = n.splice(from, 1);
    n.splice(to, 0, x);
    onChange(n);
  };
  return (
    <div className="ordering">
      {!review && (
        <p className="hint">
          Sắp xếp các mục theo đúng trình tự: kéo thả hoặc dùng nút mũi tên lên/xuống.{' '}
          {!(value && value.length) && (
            <button type="button" className="link" data-act="keep" onClick={() => onChange(cur)}>
              Giữ nguyên thứ tự hiện tại làm đáp án
            </button>
          )}
        </p>
      )}
      <ol className="order-list" data-testid="order-list">
        {cur.map((k, i) => {
          const o = byKey(k);
          const ok = review && p.correct[i] === k;
          return (
            <li
              key={k}
              data-key={k}
              className={`order-item ${dragFrom === i ? 'dragging' : ''} ${review ? (ok ? 'correct' : 'wrong') : ''}`}
              draggable={!review}
              onDragStart={(e) => {
                setDragFrom(i);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(i));
              }}
              onDragOver={(e) => {
                if (dragFrom !== null) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragFrom !== null) move(dragFrom, i);
                setDragFrom(null);
              }}
              onDragEnd={() => setDragFrom(null)}
            >
              <span className="order-pos">{i + 1}</span>
              <span className="opt-label">{o?.label || k}</span>
              <span className="opt-text">{o?.text}</span>
              {!review && (
                <span className="order-btns">
                  <button type="button" className="icon-btn sm" aria-label={`Đưa lên: ${o?.text ?? k}`} data-act="up" disabled={i === 0} onClick={() => move(i, i - 1)}>
                    ▲
                  </button>
                  <button type="button" className="icon-btn sm" aria-label={`Đưa xuống: ${o?.text ?? k}`} data-act="down" disabled={i === cur.length - 1} onClick={() => move(i, i + 1)}>
                    ▼
                  </button>
                </span>
              )}
              {review && (ok ? <Badge tone="good" icon="check">Đúng vị trí</Badge> : <Badge tone="bad">Sai vị trí</Badge>)}
            </li>
          );
        })}
      </ol>
      {review && (
        <div className="seq" aria-label="Trình tự đúng">
          <span className="muted small">Trình tự đúng:</span>
          {p.correct.map((k, i) => (
            <span key={i} className="seq-item">
              {i > 0 && <span className="arrow">→</span>}
              <Badge tone="good">{labelOf(byKey(k)) || k}</Badge>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
