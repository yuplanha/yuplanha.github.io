import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Empty, TypeBadge } from './common';
import { Icon } from './icons';
import { QuestionDetail } from './QuestionView';
import { BankMeta, dispNo, Question, QuestionType, TYPE_LABELS, TYPE_ORDER } from '../core/types';
import { SIGNIN_MSG } from './role';
import { UploadZone } from './UploadZone';
import { isUnseen, isWrong, ProgressMap } from '../core/exam';

const PAGE = 20;

const fold = (s: string) =>
  s
    .normalize('NFD')
    .toLowerCase()
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');

type Status = 'all' | 'review' | 'ok' | 'wrong' | 'unseen' | 'favorite';

export function BankPage({
  banks,
  active,
  questions,
  progress,
  onFavorite,
  loading,
  onSelect,
  onReplace,
  onDelete,
  onTopics,
  onFile,
  onAppend,
  onHistory,
  importFocus,
  canCreate,
  canEdit,
  canDelete,
  notice,
  sharePanel,
}: {
  banks: BankMeta[];
  active?: BankMeta;
  questions: Question[];
  progress: ProgressMap;
  onFavorite: (q: Question) => void;
  loading: boolean;
  onSelect: (id: string) => void;
  onReplace: () => void;
  onDelete: () => void;
  onTopics: () => void;
  onFile: (f: File) => void;
  onAppend: (f: File) => void;
  onHistory: () => void;
  /** tăng mỗi lần có yêu cầu cuộn tới khu vực nhập câu hỏi (từ trang Hướng dẫn) */
  importFocus: number;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  notice?: string;
  sharePanel?: React.ReactNode;
}) {
  const isAdmin = canEdit;
  const noPerm = canCreate ? 'Bạn không có quyền sửa ngân hàng này.' : (SIGNIN_MSG + ' (Ngân hàng chung do Admin quản lý.)');
  const importRef = useRef<HTMLElement | HTMLLabelElement>(null);
  const [hl, setHl] = useState(false);
  useEffect(() => {
    if (!importFocus) return;
    importRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setHl(true);
    const t = setTimeout(() => setHl(false), 2500);
    return () => clearTimeout(t);
  }, [importFocus]);
  const [search, setSearch] = useState('');
  const [topic, setTopic] = useState('');
  const [type, setType] = useState<QuestionType | ''>('');
  const [status, setStatus] = useState<Status>('all');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [jump, setJump] = useState('');
  const [jumpMsg, setJumpMsg] = useState('');
  const [flash, setFlash] = useState<string | null>(null);
  const pendingScroll = useRef<string | null>(null);

  useEffect(() => {
    setSearch('');
    setTopic('');
    setType('');
    setStatus('all');
    setPage(0);
    setOpen(new Set());
    setRevealed(new Set());
    setJumpMsg('');
  }, [active?.id]);

  const filtered = useMemo(() => {
    const s = fold(search.trim());
    return questions.filter((q) => {
      if (topic && q.topic !== topic) return false;
      if (type && q.type !== type) return false;
      const review = !q.gradable || q.issues.some((i) => i.severity !== 'info');
      if (status === 'review' && !review) return false;
      if (status === 'ok' && review) return false;
      if (status === 'wrong' && !isWrong(progress[q.id])) return false;
      if (status === 'unseen' && !isUnseen(progress[q.id])) return false;
      if (status === 'favorite' && !progress[q.id]?.favorite) return false;
      if (s) {
        const hay = fold([q.text, q.optionsRaw, q.explanation, q.citation, String(dispNo(q))].join('\n'));
        if (!hay.includes(s)) return false;
      }
      return true;
    });
  }, [questions, search, topic, type, status, progress]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const cur = Math.min(page, pages - 1);
  const slice = filtered.slice(cur * PAGE, cur * PAGE + PAGE);

  useEffect(() => {
    if (page > pages - 1) setPage(pages - 1);
  }, [pages, page]);

  useEffect(() => {
    const id = pendingScroll.current;
    if (!id) return;
    const el = document.getElementById('q-' + id);
    if (el) {
      pendingScroll.current = null;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setFlash(id);
      setTimeout(() => setFlash(null), 1800);
    }
  });

  const doJump = () => {
    setJumpMsg('');
    const n = parseInt(jump, 10);
    if (!Number.isFinite(n)) return;
    const q = questions.find((x) => dispNo(x) === n);
    if (!q) {
      setJumpMsg(`Không có câu số ${n} trong ngân hàng này.`);
      return;
    }
    let list = filtered;
    let idx = list.findIndex((x) => x.id === q.id);
    if (idx < 0) {
      setSearch('');
      setTopic('');
      setType('');
      setStatus('all');
      list = questions;
      idx = list.findIndex((x) => x.id === q.id);
    }
    setPage(Math.floor(idx / PAGE));
    setOpen((o) => new Set(o).add(q.id));
    pendingScroll.current = q.id;
  };

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, id: string) => {
    const n = new Set(set);
    n.has(id) ? n.delete(id) : n.add(id);
    setter(n);
  };

  if (banks.length === 0) {
    return (
      <div className="page">
        <section className="hero">
          <div>
            <p className="eyebrow">Ngân hàng câu hỏi</p>
            <h1>Chưa có câu hỏi nào</h1>
          </div>
        </section>
        <Empty title="Hãy nhập ngân hàng câu hỏi từ file Excel" icon="database">
          Chọn file Excel ở trang Tổng quan, hoặc dùng nút bên dưới.
        </Empty>
        <label ref={importRef as React.RefObject<HTMLLabelElement>} id="import-area" data-testid="import-area" className={`btn primary inline-btn ${hl ? 'flash' : ''}`} title={canCreate ? '' : noPerm}>
          Chọn file Excel
          <input type="file" accept=".xlsx,.xlsm,.xls" className="sr-only" disabled={!canCreate} onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        </label>
      </div>
    );
  }

  const reviewCount = questions.filter((q) => !q.gradable || q.issues.some((i) => i.severity !== 'info')).length;

  return (
    <div className="page">
      <section className="hero">
        <div>
          <p className="eyebrow">Ngân hàng câu hỏi</p>
          <h1>{active?.name}</h1>
          <p className="muted lead">
            {active?.questionCount} câu · {active?.topics.length} nhóm · từ file {active?.fileName}
          </p>
        </div>
        <div className="hero-actions">
          {banks.length > 1 && (
            <label className="inline-field">
              <span className="small muted">Ngân hàng</span>
              <select id="bank-select" value={active?.id} onChange={(e) => onSelect(e.target.value)}>
                {banks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="btn small" onClick={onHistory} data-testid="open-history">
            <Icon name="clock" size={15} /> Lịch sử nhập
          </button>
          <button className="btn small" onClick={onTopics} data-testid="open-topics" disabled={!isAdmin} title={isAdmin ? '' : noPerm}>
            <Icon name="tag" size={15} /> Quản lý nhóm
          </button>
          <button className="btn small" onClick={onReplace} data-testid="open-replace" disabled={!isAdmin} title={isAdmin ? '' : noPerm}>
            <Icon name="refresh" size={15} /> Thay bằng file mới
          </button>
          <button className="btn small danger-outline" onClick={onDelete} data-testid="open-delete" disabled={!canDelete} title={canDelete ? '' : noPerm}>
            <Icon name="trash" size={15} /> Xóa
          </button>
        </div>
      </section>

      {notice && <p className="callout info" data-testid="shared-notice"><Icon name="info" /> {notice}</p>}
      {sharePanel}

      <section ref={importRef} id="import-area" className={`panel import-area ${hl ? 'flash' : ''}`} data-testid="import-area">
        <h3>Nhập câu hỏi</h3>
        {canCreate ? (
          <>
            {isAdmin ? (
              <>
                <p className="muted small">Thêm câu hỏi từ file Excel vào ngân hàng "{active?.name}" mà không làm mất câu cũ. Câu trùng được phát hiện theo nội dung, không theo STT.</p>
                <UploadZone compact label="Kéo thả file Excel để BỔ SUNG vào ngân hàng này" onFile={onAppend} />
                <p className="muted small">Muốn tạo ngân hàng riêng, dùng nút bên dưới.</p>
              </>
            ) : (
              <p className="muted small">Bạn không sửa được ngân hàng "{active?.name}", nhưng có thể tạo ngân hàng cá nhân của riêng mình từ file Excel (mặc định chỉ mình bạn thấy).</p>
            )}
            <label className="btn small" style={{ cursor: 'pointer' }}>
              Tạo ngân hàng mới từ file…
              <input type="file" accept=".xlsx,.xlsm,.xls" className="sr-only" data-testid="new-bank-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
            </label>
          </>
        ) : (
          <p className="callout warn small"><Icon name="lock" /> {noPerm}</p>
        )}
      </section>

      {reviewCount > 0 && (
        <div className="callout warn" data-testid="review-banner">
          <Icon name="alert" />
          <div>
            <strong>{reviewCount} câu cần kiểm tra lại.</strong> Hệ thống chưa nhận diện chắc chắn dạng câu hoặc đáp án không khớp, nên không tự chấm các câu này.{' '}
            <button className="link" onClick={() => { setStatus('review'); setPage(0); }}>
              Xem các câu này
            </button>
          </div>
        </div>
      )}

      <section className="panel filters">
        <label className="search">
          <Icon name="search" size={16} />
          <input
            id="search"
            type="search"
            placeholder="Tìm theo từ khóa trong câu hỏi, đáp án, giải thích…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <label>
          <span className="small muted">Nhóm nội dung</span>
          <select id="f-topic" value={topic} onChange={(e) => { setTopic(e.target.value); setPage(0); }}>
            <option value="">Tất cả</option>
            {active?.topics.map((t) => (
              <option key={t.name} value={t.name}>
                {t.name} ({t.count})
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="small muted">Dạng câu hỏi</span>
          <select id="f-type" value={type} onChange={(e) => { setType(e.target.value as QuestionType | ''); setPage(0); }}>
            <option value="">Tất cả</option>
            {TYPE_ORDER.filter((t) => (active?.byType[t] ?? 0) > 0).map((t) => (
              <option key={t} value={t}>
                {TYPE_LABELS[t]} ({active!.byType[t]})
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="small muted">Trạng thái dữ liệu</span>
          <select id="f-status" value={status} onChange={(e) => { setStatus(e.target.value as Status); setPage(0); }}>
            <option value="all">Tất cả</option>
            <option value="review">Cần kiểm tra</option>
            <option value="ok">Không có vấn đề</option>
            <option value="wrong">Đã làm sai / cần ôn</option>
            <option value="unseen">Chưa từng làm</option>
            <option value="favorite">Yêu thích</option>
          </select>
        </label>
        <form
          className="jump"
          onSubmit={(e) => {
            e.preventDefault();
            doJump();
          }}
        >
          <label>
            <span className="small muted">Đến câu số</span>
            <input id="jump" type="number" min={1} value={jump} onChange={(e) => setJump(e.target.value)} placeholder="STT" />
          </label>
          <button className="btn" type="submit" data-testid="jump-go">
            Đi
          </button>
        </form>
      </section>
      {jumpMsg && <p className="callout bad small">{jumpMsg}</p>}

      <p className="muted small" data-testid="result-count" aria-live="polite">
        {loading ? 'Đang tải…' : `Hiển thị ${filtered.length} / ${questions.length} câu`}
      </p>

      {filtered.length === 0 && !loading ? (
        <Empty title="Không có câu hỏi nào khớp bộ lọc" icon="search">
          Thử bỏ bớt điều kiện lọc hoặc đổi từ khóa tìm kiếm.
        </Empty>
      ) : (
        <ul className="qlist" data-testid="qlist">
          {slice.map((q) => {
            const isOpen = open.has(q.id);
            const review = !q.gradable || q.issues.some((i) => i.severity !== 'info');
            return (
              <li key={q.id} id={'q-' + q.id} className={`qitem ${isOpen ? 'open' : ''} ${flash === q.id ? 'flash' : ''}`} data-stt={dispNo(q)} data-type={q.type}>
                <button className="qhead" onClick={() => toggle(open, setOpen, q.id)} aria-expanded={isOpen}>
                  <span className="qnum">Câu {dispNo(q)}</span>
                  <span className="qsummary">
                    <span className={`qtext-clip ${isOpen ? '' : 'clamp'}`}>{q.text}</span>
                    <span className="qmeta">
                      <TypeBadge type={q.type} />
                      <Badge>{q.topic}</Badge>
                      {review && (
                        <Badge tone="warn" icon="alert">
                          Cần kiểm tra
                        </Badge>
                      )}
                      {isWrong(progress[q.id]) && <Badge tone="bad">Đã làm sai</Badge>}
                      {progress[q.id]?.favorite && <Badge tone="accent" icon="heart">Yêu thích</Badge>}
                    </span>
                  </span>
                  <span className={`chev ${isOpen ? 'up' : ''}`}>
                    <Icon name="chevron" />
                  </span>
                </button>
                {isOpen && <QuestionDetail q={q} reveal={revealed.has(q.id)} onToggle={() => toggle(revealed, setRevealed, q.id)} fav={!!progress[q.id]?.favorite} onFav={() => onFavorite(q)} />}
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
          <span className="small" data-testid="page-info">
            Trang {cur + 1} / {pages}
          </span>
          <button className="btn small" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)} data-testid="page-next">
            Sau
          </button>
        </nav>
      )}
    </div>
  );
}
