import { useMemo, useState } from 'react';
import { Badge } from './common';
import { Icon } from './icons';
import type { Candidate, DupStatus } from '../core/dedupe';
import type { AppendSummary, TopicChoice } from '../core/bankops';

const STATUS: Record<DupStatus, { label: string; tone: 'good' | 'warn' | 'bad' | 'info' | 'neutral' }> = {
  new: { label: 'Mới', tone: 'good' },
  exact: { label: 'Trùng hoàn toàn', tone: 'neutral' },
  conflict: { label: 'Khác đáp án', tone: 'bad' },
  likely: { label: 'Có thể trùng', tone: 'warn' },
  invalid: { label: 'Không hợp lệ', tone: 'bad' },
};

type Tab = 'review' | 'exact' | 'invalid' | 'new';

interface Props {
  bankName: string;
  candidates: Candidate[];
  selected: Set<number>;
  setSelected: (s: Set<number>) => void;
  summary: AppendSummary;
  topic: TopicChoice;
  setTopic: (t: TopicChoice) => void;
  existingTopics: string[];
  fileTopic: string;
}

const snip = (s: string, n = 150) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};

export function AppendPanel({ bankName, candidates, selected, setSelected, summary, topic, setTopic, existingTopics, fileTopic }: Props) {
  const [tab, setTab] = useState<Tab>(summary.review > 0 ? 'review' : 'new');
  const [limit, setLimit] = useState(30);

  const groups = useMemo(
    () => ({
      review: candidates.filter((c) => c.status === 'conflict' || c.status === 'likely'),
      exact: candidates.filter((c) => c.status === 'exact'),
      invalid: candidates.filter((c) => c.status === 'invalid'),
      new: candidates.filter((c) => c.status === 'new'),
    }),
    [candidates],
  );
  const list = groups[tab];

  const toggle = (c: Candidate) => {
    const n = new Set(selected);
    n.has(c.index) ? n.delete(c.index) : n.add(c.index);
    setSelected(n);
  };
  const setAll = (cs: Candidate[], on: boolean) => {
    const n = new Set(selected);
    for (const c of cs) if (c.canToggle) on ? n.add(c.index) : n.delete(c.index);
    setSelected(n);
  };

  return (
    <section className="panel" data-testid="append-panel">
      <h3>Bổ sung vào "{bankName}"</h3>
      <p className="muted small">
        Hệ thống so khớp theo <strong>nội dung câu hỏi, phương án và đáp án</strong>, không dựa vào STT. Câu cũ trong ngân hàng không bao giờ bị xóa, sửa hay đổi mã.
        Câu trùng hoàn toàn và câu không hợp lệ không được nhập.
      </p>

      <div className="stat-grid" data-testid="append-stats">
        <div className="stat"><span className="stat-num" data-testid="ap-total">{summary.total}</span><span className="stat-label">câu trong file</span></div>
        <div className="stat"><span className="stat-num" data-testid="ap-new">{summary.fresh}</span><span className="stat-label">câu mới</span></div>
        <div className="stat"><span className="stat-num" data-testid="ap-exact">{summary.exact}</span><span className="stat-label">trùng hoàn toàn (bỏ qua)</span></div>
        <div className={`stat ${summary.review ? 'warn' : ''}`}><span className="stat-num" data-testid="ap-review">{summary.review}</span><span className="stat-label">cần Admin xem xét</span></div>
        <div className={`stat ${summary.invalid ? 'warn' : ''}`}><span className="stat-num" data-testid="ap-invalid">{summary.invalid}</span><span className="stat-label">không hợp lệ</span></div>
        <div className="stat good"><span className="stat-num" data-testid="ap-add">{summary.willAdd}</span><span className="stat-label">sẽ được thêm</span></div>
      </div>
      {summary.willAdd > 0 && summary.firstNo !== null && (
        <p className="small" data-testid="ap-range">
          Các câu mới sẽ có số thứ tự hiển thị <strong>{summary.firstNo}–{summary.lastNo}</strong>. STT gốc trong file vẫn được lưu riêng.
        </p>
      )}

      <div className="form-grid">
        <label>
          Gán chủ đề cho câu mới
          <select
            id="append-topic-mode"
            value={topic.mode}
            onChange={(e) => {
              const mode = e.target.value as TopicChoice['mode'];
              setTopic({ mode, value: mode === 'existing' ? existingTopics[0] ?? '' : mode === 'new' ? topic.value || fileTopic : '' });
            }}
          >
            <option value="auto">Theo file (cột chủ đề, thiếu thì lấy tên file: "{fileTopic}")</option>
            {existingTopics.length > 0 && <option value="existing">Một chủ đề đã có</option>}
            <option value="new">Tạo chủ đề mới</option>
          </select>
        </label>
        {topic.mode === 'existing' && (
          <label>
            Chủ đề
            <select id="append-topic-existing" value={topic.value} onChange={(e) => setTopic({ mode: 'existing', value: e.target.value })}>
              {existingTopics.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
        )}
        {topic.mode === 'new' && (
          <label>
            Tên chủ đề mới
            <input id="append-topic-new" type="text" maxLength={80} value={topic.value} onChange={(e) => setTopic({ mode: 'new', value: e.target.value })} />
          </label>
        )}
      </div>
      {summary.newTopics.length > 0 && <p className="muted small">Chủ đề mới sẽ được tạo: {summary.newTopics.join(', ')}.</p>}

      <div className="seg" role="tablist" aria-label="Nhóm câu hỏi">
        {([['review', 'Cần xem xét'], ['exact', 'Trùng hoàn toàn'], ['invalid', 'Không hợp lệ'], ['new', 'Câu mới']] as [Tab, string][]).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} data-tab={'ap-' + k} onClick={() => { setTab(k); setLimit(30); }}>
            {label} ({groups[k].length})
          </button>
        ))}
      </div>

      {(tab === 'review' || tab === 'new') && list.length > 0 && (
        <div className="row-end" style={{ justifyContent: 'flex-start', margin: '8px 0' }}>
          <button className="btn small" onClick={() => setAll(list, true)} data-testid="ap-select-all">Chọn tất cả</button>
          <button className="btn small" onClick={() => setAll(list, false)} data-testid="ap-select-none">Bỏ chọn tất cả</button>
        </div>
      )}
      {tab === 'review' && list.length > 0 && (
        <p className="callout warn small"><Icon name="alert" /> Mặc định các câu này KHÔNG được thêm. Chỉ tick khi bạn chắc đó là câu khác (ví dụ cùng câu hỏi nhưng đáp án mới được sửa).</p>
      )}
      {list.length === 0 ? (
        <p className="muted small">Không có câu nào trong nhóm này.</p>
      ) : (
        <ul className="issue-list" data-testid={'ap-list-' + tab}>
          {list.slice(0, limit).map((c) => (
            <li key={c.index} className="ap-row">
              {c.canToggle ? (
                <input type="checkbox" aria-label={`Thêm câu ${c.q.stt ?? c.index + 1} trong file`} checked={selected.has(c.index)} onChange={() => toggle(c)} />
              ) : (
                <span style={{ width: 16, display: 'inline-block' }} />
              )}
              <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge>
              <span className="issue-where">Câu {c.q.stt ?? c.index + 1} trong file</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                {snip(c.q.text)}
                <span className="muted small" style={{ display: 'block' }}>
                  {c.reason}
                  {c.match ? ` · giống ${c.match.label} trong ngân hàng` : ''}
                  {c.matchInFile !== undefined ? ` · giống câu #${c.matchInFile + 1} trong file` : ''}
                  {c.similarity ? ` · độ giống ${Math.round(c.similarity * 100)}%` : ''}
                </span>
                {c.status === 'conflict' && c.match && (
                  <span className="small" style={{ display: 'block' }}>Đáp án trong ngân hàng: <strong>{c.match.answerRaw}</strong> · đáp án trong file: <strong>{c.q.answerRaw}</strong></span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {list.length > limit && <button className="btn small" onClick={() => setLimit(limit + 50)}>Hiện thêm ({list.length - limit} câu)</button>}
    </section>
  );
}
