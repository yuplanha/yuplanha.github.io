import { useEffect, useMemo, useState } from 'react';
import { Badge, Empty, TypeBadge } from './common';
import { Icon } from './icons';
import { QuestionDetail } from './QuestionView';
import { isWrong, ProgressMap } from '../core/exam';
import { BankMeta, dispNo, Question, QuestionType, TYPE_LABELS, TYPE_ORDER } from '../core/types';

const PAGE = 20;
const fold = (s: string) => s.normalize('NFD').toLowerCase().replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');

export type ListKind = 'favorite' | 'wrong';
type Sort = 'recent' | 'most-wrong' | 'stt';

const COPY: Record<ListKind, { eyebrow: string; title: string; lead: string; emptyTitle: string; emptyText: string }> = {
  favorite: {
    eyebrow: 'Ôn tập cá nhân',
    title: 'Câu hỏi yêu thích',
    lead: 'Những câu bạn đã đánh dấu tim để ôn lại. Bạn có thể đánh dấu ở trang Ngân hàng câu hỏi, khi làm bài hoặc khi xem kết quả.',
    emptyTitle: 'Chưa có câu hỏi yêu thích',
    emptyText: 'Bấm nút "Yêu thích" ở bất kỳ câu hỏi nào để thêm vào đây.',
  },
  wrong: {
    eyebrow: 'Ôn tập cá nhân',
    title: 'Câu hỏi đã làm sai',
    lead: 'Tự động gom các câu lần làm gần nhất bị sai, cùng những câu bạn đưa vào danh sách cần ôn. Làm đúng lại thì câu sẽ tự rời khỏi danh sách.',
    emptyTitle: 'Không có câu nào cần ôn',
    emptyText: 'Các câu bạn làm sai khi luyện tập hoặc thi thử sẽ xuất hiện ở đây.',
  },
};

export function PersonalList({
  kind,
  banks,
  active,
  questions,
  progress,
  ready,
  onSelect,
  onFavorite,
  onDismissWrong,
  onPractice,
  onBuild,
}: {
  kind: ListKind;
  banks: BankMeta[];
  active?: BankMeta;
  questions: Question[];
  progress: ProgressMap;
  ready: boolean;
  onSelect: (id: string) => void;
  onFavorite: (q: Question) => void;
  onDismissWrong: (q: Question) => void;
  onPractice: (qs: Question[], scope: ListKind) => void;
  onBuild: (count: number) => void;
}) {
  const c = COPY[kind];
  const [search, setSearch] = useState('');
  const [topic, setTopic] = useState('');
  const [type, setType] = useState<QuestionType | ''>('');
  const [sort, setSort] = useState<Sort>(kind === 'wrong' ? 'recent' : 'stt');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [revealed, setRevealed] = useState<Set<string>>(new Set());

  useEffect(() => {
    setSearch('');
    setTopic('');
    setType('');
    setPage(0);
    setOpen(new Set());
    setRevealed(new Set());
  }, [active?.id, kind]);

  const base = useMemo(() => (ready ? questions.filter((q) => (kind === 'favorite' ? progress[q.id]?.favorite : isWrong(progress[q.id]))) : []), [ready, questions, progress, kind]);

  const filtered = useMemo(() => {
    const s = fold(search.trim());
    const list = base.filter((q) => {
      if (topic && q.topic !== topic) return false;
      if (type && q.type !== type) return false;
      if (s && !fold([q.text, q.optionsRaw, q.explanation, q.citation, String(dispNo(q))].join('\n')).includes(s)) return false;
      return true;
    });
    list.sort((a, b) => {
      const pa = progress[a.id];
      const pb = progress[b.id];
      if (sort === 'recent') return (pb?.lastAt ?? 0) - (pa?.lastAt ?? 0) || a.order - b.order;
      if (sort === 'most-wrong') return (pb?.wrong ?? 0) - (pa?.wrong ?? 0) || a.order - b.order;
      return a.order - b.order;
    });
    return list;
  }, [base, search, topic, type, sort, progress]);

  const topicsHere = useMemo(() => {
    const m = new Map<string, number>();
    for (const q of base) m.set(q.topic, (m.get(q.topic) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [base]);
  const typesHere = useMemo(() => TYPE_ORDER.filter((t) => base.some((q) => q.type === t)), [base]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const cur = Math.min(page, pages - 1);
  const slice = filtered.slice(cur * PAGE, cur * PAGE + PAGE);
  const gradable = filtered.filter((q) => q.gradable);

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, id: string) => {
    const n = new Set(set);
    n.has(id) ? n.delete(id) : n.add(id);
    setter(n);
  };

  return (
    <div className="page" data-testid={`list-${kind}`}>
      <section className="hero">
        <div>
          <p className="eyebrow">{c.eyebrow}</p>
          <h1>{c.title}</h1>
          <p className="muted lead">{c.lead}</p>
        </div>
        <div className="hero-actions">
          {banks.length > 1 && (
            <label className="inline-field">
              <span className="small muted">Ngân hàng</span>
              <select value={active?.id} onChange={(e) => onSelect(e.target.value)}>
                {banks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </section>

      {!active ? (
        <Empty title="Chưa có ngân hàng câu hỏi" icon="database">
          Hãy nhập file Excel ở trang Tổng quan trước.
        </Empty>
      ) : !ready ? (
        <div className="spinner" role="progressbar" aria-label="Đang tải" />
      ) : base.length === 0 ? (
        <Empty title={c.emptyTitle} icon={kind === 'favorite' ? 'heart' : 'xCircle'}>
          {c.emptyText}
        </Empty>
      ) : (
        <>
          <section className="panel list-actions">
            <div>
              <strong data-testid="list-count">{base.length}</strong> câu trong danh sách
              {filtered.length !== base.length && <span className="muted"> · đang hiển thị {filtered.length}</span>}
            </div>
            <div className="row-end">
              <button className="btn primary" disabled={gradable.length === 0} onClick={() => onPractice(gradable, kind)} data-testid="list-practice">
                <Icon name="play" size={16} /> Luyện tập {gradable.length} câu này
              </button>
              <button className="btn" onClick={() => onBuild(base.length)} data-testid="list-build">
                <Icon name="filePlus" size={16} /> Tạo đề thi từ danh sách
              </button>
            </div>
            {gradable.length < filtered.length && <p className="muted small">{filtered.length - gradable.length} câu cần tự đối chiếu không nằm trong bài luyện tập tự chấm.</p>}
          </section>

          <section className="panel filters">
            <label className="search">
              <Icon name="search" size={16} />
              <input type="search" placeholder="Tìm trong danh sách…" value={search} onChange={(e) => (setSearch(e.target.value), setPage(0))} aria-label="Tìm trong danh sách" />
            </label>
            <label>
              <span className="small muted">Nhóm nội dung</span>
              <select value={topic} onChange={(e) => (setTopic(e.target.value), setPage(0))} aria-label="Nhóm nội dung">
                <option value="">Tất cả</option>
                {topicsHere.map(([n, k]) => (
                  <option key={n} value={n}>
                    {n} ({k})
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="small muted">Dạng câu hỏi</span>
              <select value={type} onChange={(e) => (setType(e.target.value as QuestionType | ''), setPage(0))} aria-label="Dạng câu hỏi">
                <option value="">Tất cả</option>
                {typesHere.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="small muted">Sắp xếp</span>
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sắp xếp">
                <option value="stt">Theo số thứ tự</option>
                <option value="recent">Gần đây nhất trước</option>
                <option value="most-wrong">Sai nhiều lần nhất</option>
              </select>
            </label>
          </section>

          {filtered.length === 0 ? (
            <Empty title="Không có câu nào khớp bộ lọc" icon="search">
              Thử bỏ bớt điều kiện lọc.
            </Empty>
          ) : (
            <ul className="qlist" data-testid="plist">
              {slice.map((q) => {
                const p = progress[q.id];
                const isOpen = open.has(q.id);
                const answered = (p?.correct ?? 0) + (p?.wrong ?? 0);
                return (
                  <li key={q.id} className={`qitem ${isOpen ? 'open' : ''}`} data-stt={dispNo(q)}>
                    <button className="qhead" onClick={() => toggle(open, setOpen, q.id)} aria-expanded={isOpen}>
                      <span className="qnum">Câu {dispNo(q)}</span>
                      <span className="qsummary">
                        <span className={`qtext-clip ${isOpen ? '' : 'clamp'}`}>{q.text}</span>
                        <span className="qmeta">
                          <TypeBadge type={q.type} />
                          <Badge>{q.topic}</Badge>
                          {kind === 'wrong' && answered > 0 && <Badge tone="bad">Sai {p!.wrong}/{answered} lượt</Badge>}
                          {kind === 'wrong' && p?.inReview && <Badge tone="warn">Đã đưa vào cần ôn</Badge>}
                          {p?.lastAt ? <span className="muted small">Lần cuối: {new Date(p.lastAt).toLocaleDateString('vi-VN')}</span> : null}
                        </span>
                      </span>
                      <span className={`chev ${isOpen ? 'up' : ''}`}>
                        <Icon name="chevron" />
                      </span>
                    </button>
                    {isOpen && (
                      <QuestionDetail
                        q={q}
                        reveal={revealed.has(q.id)}
                        onToggle={() => toggle(revealed, setRevealed, q.id)}
                        fav={!!p?.favorite}
                        onFav={() => onFavorite(q)}
                        extra={
                          kind === 'wrong' && (
                            <button className="btn small" onClick={() => onDismissWrong(q)} data-testid="dismiss-wrong">
                              <Icon name="check" size={14} /> Đã thuộc, bỏ khỏi danh sách
                            </button>
                          )
                        }
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {pages > 1 && (
            <nav className="pager" aria-label="Phân trang">
              <button className="btn small" disabled={cur === 0} onClick={() => setPage(cur - 1)}>
                Trước
              </button>
              <span className="small">
                Trang {cur + 1} / {pages}
              </span>
              <button className="btn small" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>
                Sau
              </button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
