// Biểu đồ nhỏ tự vẽ bằng SVG/HTML: một màu chủ đạo, đường mảnh, lưới nhạt, có chú giải và bảng số liệu thay thế.

import { ReactNode, useEffect, useRef, useState } from 'react';

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setW(Math.floor(el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export interface LinePoint {
  label: string; // nhãn trục x (ngắn)
  value: number; // 0..100
  tip: string; // nội dung hộp chú thích khi rê chuột/chạm
}

/** Biểu đồ đường 0–100%. Các điểm cách đều nhau theo thứ tự bài (không theo khoảng thời gian). */
export function LineChart({ points, unit = '%', label }: { points: LinePoint[]; unit?: string; label: string }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const H = 220;
  const m = { l: 40, r: 14, t: 12, b: 28 };
  const W = Math.max(width, 240);
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const n = points.length;
  const x = (i: number) => m.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v: number) => m.t + ih - (Math.max(0, Math.min(100, v)) / 100) * ih;
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const grid = [0, 25, 50, 75, 100];
  // chỉ ghi nhãn trục x ở vài điểm để không chồng chữ
  const step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 70))));

  const pick = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || n === 0) return;
    const rel = clientX - r.left - m.l;
    const i = n === 1 ? 0 : Math.round((rel / iw) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  return (
    <div className="chart line-chart" ref={ref} data-testid="line-chart">
      {width > 0 && (
        <svg width={W} height={H} role="img" aria-label={label} onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setHover(null)}>
          {grid.map((g) => (
            <g key={g}>
              <line x1={m.l} x2={W - m.r} y1={y(g)} y2={y(g)} className="grid" />
              <text x={m.l - 8} y={y(g) + 4} textAnchor="end" className="axis">
                {g}
                {unit}
              </text>
            </g>
          ))}
          {points.map((p, i) =>
            i % step === 0 || i === n - 1 ? (
              <text key={i} x={x(i)} y={H - 8} textAnchor={i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'} className="axis">
                {p.label}
              </text>
            ) : null,
          )}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={m.t} y2={m.t + ih} className="cross" />}
          {n > 1 && <path d={path} className="line" />}
          {points.map((p, i) => (
            <circle key={i} cx={x(i)} cy={y(p.value)} r={hover === i ? 5.5 : 4} className="dot" />
          ))}
        </svg>
      )}
      {hover !== null && points[hover] && (
        <div className="tip" style={{ left: Math.min(Math.max(x(hover), 80), W - 80), top: Math.max(0, y(points[hover].value) - 8) }} role="status">
          {points[hover].tip}
        </div>
      )}
    </div>
  );
}

export interface ColBar {
  label: string;
  value: number;
  tip: string;
}

/** Cột đứng đơn giản (ví dụ số câu mỗi ngày). Cột 0 vẫn có vạch nền để thấy ngày đó không có gì. */
export function ColumnChart({ items, label }: { items: ColBar[]; label: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="chart cols" role="img" aria-label={label} data-testid="column-chart">
      {items.map((it, i) => (
        <div key={i} className={`col ${i === 0 ? 'first' : ''} ${i === items.length - 1 ? 'last' : ''}`} data-tip={it.tip} tabIndex={0} aria-label={it.tip}>
          <span className="col-val">{it.value || ''}</span>
          <span className="col-track">
            <span className={`col-fill ${it.value ? '' : 'zero'}`} style={{ height: it.value ? `${Math.max(4, (it.value / max) * 100)}%` : undefined }} />
          </span>
          <span className="col-label">{it.label}</span>
        </div>
      ))}
    </div>
  );
}

export interface Seg {
  key: string;
  label: string;
  value: number;
  className: string;
}

/** Thanh phân đoạn có chú giải (không chỉ dựa vào màu). */
export function SegmentBar({ segs, label }: { segs: Seg[]; label: string }) {
  const total = segs.reduce((a, s) => a + s.value, 0) || 1;
  return (
    <div className="segbar-wrap" data-testid="mastery">
      <div className="segbar" role="img" aria-label={label}>
        {segs
          .filter((s) => s.value > 0)
          .map((s) => (
            <span key={s.key} className={s.className} style={{ width: `${(s.value / total) * 100}%` }} title={`${s.label}: ${s.value}`} />
          ))}
      </div>
      <ul className="legend">
        {segs.map((s) => (
          <li key={s.key} data-seg={s.key}>
            <i className={`sw ${s.className}`} />
            <span>{s.label}</span>
            <strong>{s.value}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Bảng số liệu thay thế cho biểu đồ (đọc được bằng trình đọc màn hình). */
export function DataTable({ summary, head, rows }: { summary: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <details className="data-table">
      <summary>{summary}</summary>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
