import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BankPage } from './BankPage';
import { Builder } from './Builder';
import { Dashboard } from './Dashboard';
import { DataPage } from './DataPage';
import { PersonalList } from './PersonalList';
import { Stats } from './Stats';
import { ConfirmDialog, useToast } from './common';
import { Icon, IconName } from './icons';
import { ImportDialog } from './ImportDialog';
import { ImportHistory } from './ImportHistory';
import { DrivePage } from './DrivePage';
import { Tutorial } from './Tutorial';
import { ReviewPage } from './ReviewPage';
import { CloudPage } from './CloudPage';
import { useCloud, useSyncState, setSyncState } from './cloudHook';
import { applyReveal, RemoteBankRepository } from '../core/repos';
import { openSharedBank, pruneRevokedShared, replaceRemote, syncFromCloud, uploadBank } from '../core/cloudSync';
import { SharingRepository, tokenFromHash } from '../core/sharing';
import { SharePanel } from './SharePanel';
import { ContributionsPage } from './ContributionsPage';
import { RemoteDriveRepository } from '../core/repos';
import { cloud } from '../core/supabase';
import { getBankMeta, localDriveRepo, localPort, setBankOwner } from '../core/db';
import { ADMIN_ONLY_MSG, SIGNIN_MSG, useRole, usePerms } from './role';
import { ResultView } from './ResultView';
import { Runner } from './Runner';
import { TopicManager } from './TopicManager';
import {
  deleteAttempt,
  deleteBank,
  getAttempt,
  getProgressMap,
  getQuestions,
  kvGet,
  kvSet,
  listAttempts,
  listBanks,
  putProgress,
  relatedCounts,
  remapTopics,
  resetTopics,
  RelatedCounts,
  saveAttempt,
} from '../core/db';
import {
  Attempt,
  buildSlots,
  DEFAULT_CONFIG,
  displayOrder,
  emptyProgress,
  ExamConfig,
  isUnseen,
  isWrong,
  mulberry32,
  shuffled,
  newAttempt,
  poolFor,
  progressAfterOverride,
  ProgressMap,
  summarize,
  verdictOf,
} from '../core/exam';
import { Override } from '../core/grade';
import { BankMeta, Question } from '../core/types';

interface NavItem {
  id: string;
  label: string;
  icon: IconName;
}

const NAV: NavItem[] = [
  { id: 'tong-quan', label: 'Tổng quan', icon: 'home' },
  { id: 'ngan-hang', label: 'Ngân hàng câu hỏi', icon: 'database' },
  { id: 'tao-de', label: 'Tạo đề thi', icon: 'filePlus' },
  { id: 'luyen-tap', label: 'Luyện tập', icon: 'play' },
  { id: 'tai-lieu', label: 'Tài liệu Google Drive', icon: 'book' },
  { id: 'huong-dan', label: 'Hướng dẫn nhập câu hỏi', icon: 'info' },
  { id: 'yeu-thich', label: 'Câu hỏi yêu thích', icon: 'heart' },
  { id: 'da-sai', label: 'Câu hỏi đã làm sai', icon: 'xCircle' },
  { id: 'thong-ke', label: 'Lịch sử và thống kê', icon: 'bars' },
  { id: 'du-lieu', label: 'Quản lý dữ liệu', icon: 'download' },
];

const safeGet = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const safeSet = (k: string, v: string | null) => {
  try {
    v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
  } catch {
    /* bỏ qua */
  }
};

type Theme = 'system' | 'light' | 'dark';

function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (safeGet('theme') as Theme) || 'system');
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    safeSet('theme', theme === 'system' ? null : theme);
  }, [theme]);
  const effective = () => (theme === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme);
  return { theme, toggle: () => setTheme(effective() === 'dark' ? 'light' : 'dark'), effective: effective() };
}

const EXTRA = ['lam-bai', 'ket-qua', 'duyet-tai-lieu', 'dong-gop', 'dam-may', 'dang-nhap'];
const pageFromHash = () => {
  const h = location.hash.replace(/^#/, '');
  return NAV.some((n) => n.id === h) || EXTRA.includes(h) ? h : 'tong-quan';
};

function AdminGate({ waiting, onDeny }: { waiting: boolean; onDeny: () => void }) {
  useEffect(() => {
    if (!waiting) onDeny();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);
  return <div className="page"><p className="muted" data-testid="gate">{waiting ? 'Đang kiểm tra quyền…' : 'Đang chuyển về trang chính…'}</p></div>;
}

export function App() {
  const [page, setPage] = useState(pageFromHash);
  const [menu, setMenu] = useState(false);
  const [banks, setBanks] = useState<BankMeta[]>([]);
  const [booting, setBooting] = useState(true);
  const [dbError, setDbError] = useState('');
  const [activeId, setActiveId] = useState<string | null>(() => safeGet('activeBank'));
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loadingQ, setLoadingQ] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importTarget, setImportTarget] = useState<{ mode: 'append' | 'replace'; bankId: string } | undefined>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [importFocus, setImportFocus] = useState(0);
  const { role, isAdmin, setRole, serverRole } = useRole();
  const cs = useCloud();
  const perms = usePerms();
  const sync = useSyncState();
  const driveRepo = useMemo(() => (cs.configured ? new RemoteDriveRepository(cloud) : localDriveRepo), [cs.configured]);
  const [topicsOpen, setTopicsOpen] = useState(false);
  const [deleting, setDeleting] = useState<{ bank: BankMeta; rel: RelatedCounts } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ProgressMap>({});
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [current, setCurrent] = useState<Attempt | null>(null);
  const [discarding, setDiscarding] = useState<Attempt | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [lastCfg, setLastCfg] = useState<Partial<Record<'exam' | 'practice', Partial<ExamConfig>>>>({});
  const [preset, setPreset] = useState<{ mode: 'exam' | 'practice'; cfg: Partial<ExamConfig> } | null>(null);
  const toast = useToast();
  const theme = useTheme();

  useEffect(() => {
    const on = () => setPage(pageFromHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // thiết lập đặt sẵn chỉ dùng cho lần mở trang tạo đề ngay sau đó
  useEffect(() => {
    if (page !== 'tao-de' && page !== 'luyen-tap') setPreset(null);
  }, [page]);

  const go = (id: string, pre?: { mode: 'exam' | 'practice'; cfg: Partial<ExamConfig> }) => {
    setPreset(pre ?? null);
    location.hash = id;
    setPage(id);
    setMenu(false);
  };

  const refresh = useCallback(async (prefer?: string) => {
    const st = cloud.getState();
    // Ngân hàng cá nhân của người khác (cùng trình duyệt) không hiển thị
    const list = (await listBanks()).filter((b) => !b.ownerId || (st.signedIn && b.ownerId === st.userId));
    setBanks(list);
    setActiveId((cur) => {
      const want = prefer ?? cur;
      const id = list.find((b) => b.id === want)?.id ?? list[0]?.id ?? null;
      safeSet('activeBank', id);
      return id;
    });
    return list;
  }, []);

  useEffect(() => {
    refresh()
      .catch((e) => setDbError(String(e?.message ?? e)))
      .finally(() => setBooting(false));
  }, [refresh]);

  // Supabase là nguồn chính: khi đã đăng nhập, kéo ngân hàng dùng chung về (bộ nhớ đệm). Chỉ báo "đã kết nối" khi truy vấn database thành công.
  const syncNow = useCallback(async () => {
    if (!cloud.getState().configured) return setSyncState({ status: 'local' });
    setSyncState({ status: 'checking' });
    try {
      const r = await syncFromCloud(localPort, new RemoteBankRepository(cloud), isAdmin);
      await pruneRevokedShared(localPort, new SharingRepository(cloud)).catch(() => []);
      await refresh();
      setDataVersion((v) => v + 1);
      setSyncState({ status: 'ok', message: `${r.remoteBanks} ngân hàng trên cloud${r.downloaded ? `, vừa tải ${r.downloaded}` : ''}${r.updated ? `, cập nhật ${r.updated}` : ''}${r.skipped.length ? `. Bỏ qua: ${r.skipped.join('; ')}` : ''}` });
    } catch (e) {
      setSyncState({ status: 'error', message: String((e as Error)?.message ?? e) });
    }
  }, [refresh, isAdmin]);

  useEffect(() => {
    if (!booting) void syncNow();
  }, [booting, cs.userId, syncNow]);

  // Đáp án của ngân hàng công khai chỉ lấy từ máy chủ khi chấm bài; chỉ giữ trong bộ nhớ.
  const questionsRef = useRef<Question[]>([]);
  const banksRef = useRef<BankMeta[]>([]);
  banksRef.current = banks;
  questionsRef.current = questions;
  const revealQs = useCallback(async (ids: string[]): Promise<Map<string, Question>> => {
    const want = new Set(ids);
    const locked = questionsRef.current.filter((q) => want.has(q.id) && q.locked && q.uid);
    const upd = new Map<string, Question>();
    if (!locked.length) return upd;
    const tok = banksRef.current.find((b) => b.id === locked[0].bankId)?.sharedToken;
    const ans = tok ? await new SharingRepository(cloud).revealShared(tok, locked.map((q) => q.uid!)) : await new RemoteBankRepository(cloud).reveal(locked.map((q) => q.uid!));
    for (const q of locked) {
      const a = ans.get(q.uid!);
      if (a) upd.set(q.id, applyReveal(q, a));
    }
    setQuestions((prev) => prev.map((q) => upd.get(q.id) ?? q));
    return upd;
  }, []);
  useEffect(() => {
    if (page !== 'ket-qua' || !current || !questions.some((q) => q.locked)) return;
    void revealQs(current.slots.map((x) => x.qid)).catch(() => {});
  }, [page, current, questions, revealQs]);

  // Mở liên kết chia sẻ dạng #chia-se/<mã>
  const openedTok = useRef('');
  useEffect(() => {
    if (booting) return;
    const tryOpen = async () => {
      const tok = tokenFromHash(location.hash);
      if (!tok || openedTok.current === tok) return;
      openedTok.current = tok;
      if (!cloud.getState().configured) { toast.show('Website chưa kết nối hệ thống nên chưa mở được liên kết chia sẻ.'); return go('tong-quan'); }
      try {
        const meta = await openSharedBank(tok, localPort, new SharingRepository(cloud));
        await refresh(meta.id);
        setDataVersion((v) => v + 1);
        toast.show(`Đã mở ngân hàng được chia sẻ "${meta.name}" (chỉ xem và làm bài).`);
        go('ngan-hang');
      } catch (e) {
        toast.show(String((e as Error).message ?? e));
        go('tong-quan');
      }
    };
    void tryOpen();
    const on = () => { openedTok.current = ''; void tryOpen(); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booting]);

  const active = banks.find((b) => b.id === activeId);
  const bankHasCloud = !!deleting && !!banks.find((b) => b.id === deleting.bank.id)?.remoteId && cs.configured;

  const loadQuestions = useCallback(async (id: string | null) => {
    if (!id) {
      setQuestions([]);
      return;
    }
    setLoadingQ(true);
    try {
      setQuestions(await getQuestions(id));
    } finally {
      setLoadingQ(false);
    }
  }, []);

  useEffect(() => {
    loadQuestions(activeId);
  }, [activeId, active?.updatedAt, dataVersion, loadQuestions]);

  // thiết lập đề gần nhất (ghi nhớ trong IndexedDB, có trong bản sao lưu)
  useEffect(() => {
    kvGet<typeof lastCfg>('lastConfig')
      .then((v) => setLastCfg(v && typeof v === 'object' ? v : {}))
      .catch(() => setLastCfg({}));
  }, [dataVersion]);

  const select = (id: string) => {
    safeSet('activeBank', id);
    setActiveId(id);
  };

  const startImport = (f: File, target?: { mode: 'append' | 'replace'; bankId: string }) => {
    const tb = target ? banks.find((b) => b.id === target.bankId) : undefined;
    if (!perms.canCreate || (tb && !perms.canEdit(tb))) {
      toast.show(cs.configured ? (tb ? 'Bạn không có quyền sửa ngân hàng này.' : SIGNIN_MSG) : ADMIN_ONLY_MSG);
      return;
    }
    setImportTarget(target);
    setImportFile(f);
  };

  // ------------------------------------------------ tiến độ và bài làm
  const loadProgress = useCallback(async (id: string | null) => {
    if (!id) {
      setProgress({});
      setAttempts([]);
      return;
    }
    const [p, a] = await Promise.all([getProgressMap(id), listAttempts(id)]);
    setProgress(p);
    setAttempts(a);
  }, []);
  useEffect(() => {
    void loadProgress(activeId);
  }, [activeId, active?.updatedAt, dataVersion, loadProgress]);

  // làm mới danh sách bài làm khi đổi trang (ví dụ vừa thoát khỏi màn hình làm bài)
  useEffect(() => {
    if (activeId) void loadProgress(activeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  // khôi phục bài đang làm sau khi tải lại trang
  useEffect(() => {
    if (booting) return;
    const id = safeGet('currentAttempt');
    if (!id) return;
    getAttempt(id).then((a) => {
      if (a && banks.some((b) => b.id === a.bankId)) {
        setCurrent(a);
        if (['lam-bai', 'ket-qua'].includes(pageFromHash())) select(a.bankId);
      } else if (['lam-bai', 'ket-qua'].includes(pageFromHash())) go('tong-quan');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booting]);

  const setCurrentAttempt = (a: Attempt | null) => {
    setCurrent(a);
    safeSet('currentAttempt', a ? a.id : null);
  };

  const questionsReady = (bankId?: string) => !!bankId && questions.length > 0 && questions[0].bankId === bankId;

  const startAttempt = async (cfg: ExamConfig, requestedCount?: number) => {
    if (!active || !questionsReady(active.id)) return;
    const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    const pool = poolFor(questions, progress, cfg);
    const slots = buildSlots(pool, cfg, seed);
    if (slots.length === 0) return;
    const att = newAttempt(active.id, active.name, { ...cfg, count: slots.length }, slots, seed);
    await saveAttempt(att);
    const { scope: _s, topics: _t, from: _f, to: _to, mode: _m, type: _ty, ...keep } = cfg;
    const nextCfg = { ...lastCfg, [cfg.mode]: { ...keep, count: Math.max(1, requestedCount ?? cfg.count) } };
    setLastCfg(nextCfg);
    void kvSet('lastConfig', nextCfg).catch(() => undefined);
    setCurrentAttempt(att);
    await loadProgress(active.id);
    go('lam-bai');
  };

  const quickPractice = () => {
    const unseen = questions.filter((q) => q.gradable && isUnseen(progress[q.id])).length;
    void startAttempt({ ...DEFAULT_CONFIG, mode: 'practice', timed: false, scope: unseen > 0 ? 'unseen' : 'all', count: 20 });
  };

  const openAttempt = (att: Attempt) => {
    select(att.bankId);
    setCurrentAttempt(att);
    go(att.status === 'submitted' ? 'ket-qua' : 'lam-bai');
  };

  const onSubmitted = useCallback(
    async (done: Attempt) => {
      setCurrentAttempt(done);
      await loadProgress(done.bankId);
      go('ket-qua');
    },
    [loadProgress],
  );

  const discardAttempt = async (att: Attempt) => {
    await deleteAttempt(att.id);
    if (current?.id === att.id) setCurrentAttempt(null);
    await loadProgress(att.bankId);
    setDiscarding(null);
    toast.show('Đã xóa bài làm.');
  };

  const mutateProgress = async (q: Question, fn: (p: ReturnType<typeof emptyProgress>) => void) => {
    const p = { ...(progress[q.id] ?? emptyProgress(q)) };
    fn(p);
    await putProgress([p]);
    setProgress((m) => ({ ...m, [q.id]: p }));
  };
  const toggleFavorite = (q: Question) => mutateProgress(q, (p) => void (p.favorite = !p.favorite));
  const toggleReview = (q: Question) => mutateProgress(q, (p) => void (p.inReview = !p.inReview));

  const overrideVerdict = async (slotIdx: number, v: Override | null) => {
    if (!current) return;
    const qmap = new Map(questions.map((q) => [q.id, q]));
    const q = qmap.get(current.slots[slotIdx].qid);
    if (!q) return;
    const from = verdictOf(q, current, slotIdx);
    const overrides = { ...current.overrides };
    if (v === null) delete overrides[slotIdx];
    else overrides[slotIdx] = v;
    const next: Attempt = { ...current, overrides };
    const to = verdictOf(q, next, slotIdx);
    next.summary = summarize(next, qmap);
    await saveAttempt(next);
    await putProgress([progressAfterOverride(progress[q.id], q, from, to)]);
    setCurrent(next);
    await loadProgress(next.bankId);
  };

  /** Bắt đầu bài luyện tập từ một danh sách câu hỏi cụ thể (câu sai, yêu thích, đề cũ...). */
  const startFromList = async (list: Question[], scope: ExamConfig['scope'], mode: 'practice' | 'exam' = 'practice') => {
    if (!active || list.length === 0) return;
    const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    const rnd = mulberry32(seed);
    const cfg: ExamConfig = { ...DEFAULT_CONFIG, mode, timed: false, count: list.length, scope };
    const slots = shuffled(list, rnd).map((q) => ({ qid: q.id, order: displayOrder(q, false, rnd) }));
    const att = newAttempt(active.id, active.name, cfg, slots, seed);
    await saveAttempt(att);
    setCurrentAttempt(att);
    await loadProgress(active.id);
    go('lam-bai');
  };

  const retryWrong = () => {
    if (!current) return;
    const qmap = new Map(questions.map((q) => [q.id, q]));
    const list: Question[] = [];
    current.slots.forEach((sl, i) => {
      const q = qmap.get(sl.qid);
      if (q && verdictOf(q, current, i) === 'wrong' && !list.includes(q)) list.push(q);
    });
    void startFromList(list, 'wrong');
  };

  /** Làm lại đúng các câu của một bài cũ (chỉ những câu còn tồn tại trong ngân hàng). */
  const redoAttempt = (att: Attempt) => {
    if (att.bankId !== activeId || !questionsReady(att.bankId)) return;
    const qmap = new Map(questions.map((q) => [q.id, q]));
    const list = att.slots.map((s) => qmap.get(s.qid)).filter((q): q is Question => !!q);
    void startFromList(list, att.config.scope, att.mode);
  };

  const dismissWrong = (q: Question) => mutateProgress(q, (p) => void ((p.inReview = false), (p.clearedAt = Date.now()))).then(() => toast.show('Đã bỏ câu này khỏi danh sách cần ôn. Nếu làm sai lại, câu sẽ hiện lại.'));
  const unfavorite = (q: Question) => toggleFavorite(q);

  const goBuilder = (scope: ExamConfig['scope'], extra: Partial<ExamConfig> = {}, mode: 'exam' | 'practice' = 'exam') => go(mode === 'exam' ? 'tao-de' : 'luyen-tap', { mode, cfg: { scope, ...extra } });

  const practiceFromStats = (pre: { scope: 'topics' | 'wrong' | 'unseen'; topics?: string[] }) => {
    const list = questions.filter((q) => {
      if (!q.gradable) return false;
      if (pre.scope === 'wrong') return isWrong(progress[q.id]);
      if (pre.scope === 'unseen') return isUnseen(progress[q.id]);
      return !!pre.topics?.includes(q.topic);
    });
    if (pre.scope === 'topics') goBuilder('topics', { topics: pre.topics ?? [] }, 'practice');
    else void startFromList(list.slice(0, 50), pre.scope);
  };

  /** Làm mới dữ liệu sau khi sao lưu/khôi phục/xóa. */
  const dataChanged = async (opts: { dropAttempts?: boolean; bankId?: string }) => {
    if (opts.dropAttempts && current && (!opts.bankId || current.bankId === opts.bankId)) setCurrentAttempt(null);
    const list = await refresh();
    setDataVersion((v) => v + 1);
    if (list.length === 0) {
      setQuestions([]);
      setProgress({});
      setAttempts([]);
      safeSet('currentAttempt', null);
    }
  };

  return (
    <div className="app">
      <a className="skip" href="#main">Bỏ qua điều hướng</a>
      <header className="topbar">
        <button className="icon-btn menu-btn" onClick={() => setMenu(!menu)} aria-label="Mở menu" aria-expanded={menu}>
          <Icon name={menu ? 'x' : 'menu'} />
        </button>
        <span className="brand-sm">yuplanha</span>
        <button className="icon-btn" onClick={theme.toggle} aria-label={theme.effective === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} data-testid="theme-toggle">
          <Icon name={theme.effective === 'dark' ? 'sun' : 'moon'} />
        </button>
      </header>
      <aside className={`sidebar ${menu ? 'open' : ''}`}>
        <div className="brand">
          <span className="logo" aria-hidden="true">
            <Icon name="check" size={18} />
          </span>
          <div>
            <strong className="brand-name">yuplanha</strong>
            <span className="brand-tag">Ôn thi trắc nghiệm</span>
            <span className="small muted" data-testid="sync-status" title={sync.message}>
              {sync.status === 'ok' ? 'Đã kết nối Supabase – Dữ liệu đồng bộ trên cloud' : sync.status === 'checking' ? 'Đang kiểm tra kết nối Supabase…' : sync.status === 'error' ? 'Không thể đồng bộ dữ liệu' : 'Đang sử dụng dữ liệu cục bộ'}
            </span>
            {sync.status === 'error' && (
              <span className="small" role="alert">{sync.message} <button className="btn small" onClick={() => void syncNow()}>Thử lại</button></span>
            )}
          </div>
        </div>
        <nav aria-label="Điều hướng chính">
          <ul>
            {(cs.configured && isAdmin ? [...NAV, { id: 'dam-may', label: 'Kết nối hệ thống', icon: 'database' as IconName }, { id: 'duyet-tai-lieu', label: 'Duyệt tài liệu cộng đồng', icon: 'check' as IconName }, { id: 'dong-gop', label: 'Quản lý đóng góp cộng đồng', icon: 'check' as IconName }] : NAV).map((n) => (
              <li key={n.id}>
                <button className={`nav-item ${page === n.id ? 'on' : ''}`} onClick={() => go(n.id)} aria-current={page === n.id ? 'page' : undefined} data-nav={n.id}>
                  <Icon name={n.icon} size={17} />
                  <span>{n.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        {serverRole ? (
          <div className="role-switch small" data-testid="role-badge" title="Vai trò do Supabase xác nhận">
            {cs.signedIn ? <>{cs.email}<br />Vai trò: <strong>{isAdmin ? 'Admin' : 'Người dùng'}</strong><br /><button className="btn small" onClick={() => go('dang-nhap')} data-testid="account-btn">Tài khoản / Đăng xuất</button></> : <>Bạn đang dùng với tư cách <strong>khách</strong>.<br /><span className="muted">Muốn lưu tiến độ và đồng bộ giữa các thiết bị?</span><br /><button className="btn small" onClick={() => go('dang-nhap')} data-testid="guest-login">Đăng nhập / Đăng ký</button></>}
          </div>
        ) : (
          <label className="role-switch small" title="Chưa kết nối Supabase: đây chỉ là công tắc tiện lợi trong máy, không phải bảo mật.">
            Vai trò
            <select value={role} onChange={(e) => setRole(e.target.value as 'admin' | 'user')} aria-label="Vai trò" data-testid="role-select">
              <option value="admin">Admin</option>
              <option value="user">Người dùng</option>
            </select>
          </label>
        )}
        <button className="btn theme-btn" onClick={theme.toggle}>
          <Icon name={theme.effective === 'dark' ? 'sun' : 'moon'} size={16} /> {theme.effective === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}
        </button>
      </aside>

      <main id="main" className="main" tabIndex={-1}>
        {dbError ? (
          <div className="page">
            <div className="callout bad">
              <Icon name="alert" />
              <div>
                <strong>Trình duyệt không cho phép lưu dữ liệu.</strong>
                <p>{dbError}</p>
                <p>Hãy thử mở bằng Chrome, Edge hoặc Firefox ở chế độ thường (không ở chế độ riêng tư) và bật lưu trữ dữ liệu trang web.</p>
              </div>
            </div>
          </div>
        ) : booting ? (
          <div className="page">
            <div className="spinner" role="progressbar" aria-label="Đang tải" />
          </div>
        ) : page === 'tong-quan' ? (
          <Dashboard
            banks={banks}
            active={active}
            progress={progress}
            attempts={attempts}
            onFile={(f) => startImport(f)}
            onOpenBank={() => go('ngan-hang')}
            onSelect={select}
            ready={questionsReady(active?.id)}
            onQuick={quickPractice}
            onNewExam={() => go('tao-de')}
            onGo={go}
            onPracticeUnseen={() => goBuilder('unseen', {}, 'practice')}
            onOpenAttempt={openAttempt}
            onDiscard={setDiscarding}
          />
        ) : page === 'tai-lieu' ? (
          <DrivePage key={cs.configured ? 'cloud' : 'local'} toast={toast.show} repo={driveRepo} source={cs.configured ? 'cloud' : 'local'} />
        ) : page === 'duyet-tai-lieu' ? (
          cs.configured && isAdmin ? <ReviewPage toast={toast.show} onChanged={() => undefined} /> : <AdminGate waiting={cs.signedIn && cs.role === null} onDeny={() => { toast.show('Trang này chỉ dành cho Admin.'); go('tong-quan'); }} />
        ) : page === 'dong-gop' ? (
          cs.configured && isAdmin ? <ContributionsPage toast={toast.show} /> : <AdminGate waiting={cs.signedIn && cs.role === null} onDeny={() => { toast.show('Trang này chỉ dành cho Admin.'); go('tong-quan'); }} />
        ) : page === 'dang-nhap' ? (
          cs.configured ? <CloudPage mode="login" banks={banks} toast={toast.show} onGo={go} onChanged={() => refresh()} onRecheck={syncNow} /> : <div className="page"><p className="callout warn">Website chưa được kết nối với hệ thống dùng chung nên chưa có đăng nhập.</p></div>
        ) : page === 'dam-may' ? (
          cs.configured && isAdmin ? (
            <CloudPage mode="system" banks={banks} toast={toast.show} onGo={go} onChanged={() => refresh()} onRecheck={syncNow} />
          ) : (
            <AdminGate waiting={cs.signedIn && cs.role === null} onDeny={() => { toast.show('Trang này chỉ dành cho Admin.'); go('tong-quan'); }} />
          )
        ) : page === 'huong-dan' ? (
          <Tutorial
            onStart={() => {
              go('ngan-hang');
              setImportFocus((n) => n + 1);
              setTimeout(() => setImportFocus(0), 4000);
            }}
          />
        ) : page === 'ngan-hang' ? (
          <BankPage
            banks={banks}
            active={active}
            questions={questions}
            progress={progress}
            onFavorite={toggleFavorite}
            loading={loadingQ}
            onSelect={select}
            onFile={(f) => startImport(f)}
            onReplace={() => {
              // chọn file mới rồi mở hộp thoại xem trước ở chế độ thay thế
              const inp = document.createElement('input');
              inp.type = 'file';
              inp.accept = '.xlsx,.xlsm,.xls';
              inp.onchange = () => inp.files?.[0] && active && startImport(inp.files[0], { mode: 'replace', bankId: active.id });
              inp.click();
            }}
            onDelete={async () => active && setDeleting({ bank: active, rel: await relatedCounts(active.id) })}
            onTopics={() => setTopicsOpen(true)}
            onAppend={(f) => active && startImport(f, { mode: 'append', bankId: active.id })}
            onHistory={() => setHistoryOpen(true)}
            importFocus={importFocus}
            canCreate={perms.canCreate}
            canEdit={perms.canEdit(active)}
            canDelete={perms.canDelete(active)}
            notice={active?.sharedToken ? 'Ngân hàng này được chia sẻ qua liên kết: bạn chỉ xem và làm bài, không sửa hay xóa được nội dung của chủ sở hữu.' : undefined}
            sharePanel={cs.configured && cs.signedIn && active?.ownerId && active.ownerId === cs.userId ? (
              <SharePanel key={active.id} bank={active} questions={questions} toast={toast.show} onUploadFirst={async () => {
                try { const r = await uploadBank(active.id, localPort, new RemoteBankRepository(cloud)); toast.show(`Đã lưu lên tài khoản: ${r.remoteCount}/${r.total} câu.`); await refresh(active.id); } catch (e) { toast.show('Không lưu được: ' + String((e as Error).message ?? e)); }
              }} />
            ) : undefined}
          />
        ) : page === 'tao-de' || page === 'luyen-tap' ? (
          <Builder
            key={page + JSON.stringify(preset ?? '')}
            mode={page === 'tao-de' ? 'exam' : 'practice'}
            active={active}
            questions={questionsReady(active?.id) ? questions : []}
            progress={progress}
            onStart={startAttempt}
            onUpload={() => go('tong-quan')}
            saved={lastCfg[page === 'tao-de' ? 'exam' : 'practice']}
            preset={preset && preset.mode === (page === 'tao-de' ? 'exam' : 'practice') ? preset.cfg : undefined}
          />
        ) : page === 'lam-bai' ? (
          current && current.status === 'in-progress' ? (
            questionsReady(current.bankId) && activeId === current.bankId ? (
              <Runner
                key={current.id}
                attempt={current}
                questions={questions}
                reveal={revealQs}
                favorites={new Set(Object.values(progress).filter((p) => p.favorite).map((p) => p.id))}
                onFavorite={toggleFavorite}
                onExit={() => go('tong-quan')}
                onSubmitted={onSubmitted}
              />
            ) : (
              <div className="page">
                <div className="spinner" role="progressbar" aria-label="Đang tải" />
              </div>
            )
          ) : (
            <NoAttempt onHome={() => go('tong-quan')} />
          )
        ) : page === 'ket-qua' ? (
          current && current.status === 'submitted' ? (
            questionsReady(current.bankId) && activeId === current.bankId ? (
              <ResultView
                attempt={current}
                questions={questions}
                progress={progress}
                onFavorite={toggleFavorite}
                onToggleReview={toggleReview}
                onOverride={overrideVerdict}
                onRetryWrong={retryWrong}
                onNew={() => go('tao-de')}
                onHome={() => go('tong-quan')}
              />
            ) : (
              <div className="page">
                <div className="spinner" role="progressbar" aria-label="Đang tải" />
              </div>
            )
          ) : (
            <NoAttempt onHome={() => go('tong-quan')} />
          )
        ) : page === 'yeu-thich' || page === 'da-sai' ? (
          <PersonalList
            kind={page === 'yeu-thich' ? 'favorite' : 'wrong'}
            banks={banks}
            active={active}
            questions={questions}
            progress={progress}
            ready={questionsReady(active?.id)}
            onSelect={select}
            onFavorite={unfavorite}
            onDismissWrong={dismissWrong}
            onPractice={(qs, scope) => void startFromList(qs, scope)}
            onBuild={(n) => goBuilder(page === 'yeu-thich' ? 'favorite' : 'wrong', { count: Math.min(n, 1000) })}
          />
        ) : page === 'thong-ke' ? (
          <Stats
            banks={banks}
            active={active}
            questions={questions}
            progress={progress}
            attempts={attempts}
            ready={questionsReady(active?.id)}
            onSelect={select}
            onOpen={openAttempt}
            onDiscard={setDiscarding}
            onRedo={redoAttempt}
            onPractice={practiceFromStats}
            onNavigate={go}
          />
        ) : (
          <DataPage banks={banks} activeId={activeId} onChanged={dataChanged} toast={toast.show} />
        )}
      </main>
      <footer className="app-footer"><span><strong>yuplanha</strong> · Learn Together. Grow Together.</span><span>Ôn thi trắc nghiệm và thư viện tài liệu cộng đồng</span></footer>

      {importFile && (
        <ImportDialog
          file={importFile}
          banks={banks.filter((b) => perms.canEdit(b))}
          initial={importTarget}
          onClose={() => setImportFile(null)}
          onDone={async (meta, mode, info) => {
            setImportFile(null);
            if (mode === 'replaced' && current?.bankId === meta.id) setCurrentAttempt(null);
            if (cs.signedIn && !isAdmin && mode === 'created') await setBankOwner(meta.id, cs.userId);
            await refresh(meta.id);
            setDataVersion((v) => v + 1);
            toast.show(info.message);
            if (cs.signedIn && (isAdmin || cs.userId)) {
              setSyncState({ status: 'checking' });
              try {
                const remote = new RemoteBankRepository(cloud);
                const had = (await getBankMeta(meta.id))?.remoteId;
                if (mode === 'replaced' && had) {
                  const r = await replaceRemote(meta.id, localPort, remote);
                  toast.show(`Đã thay thế trên Supabase: +${r.added}, gỡ ${r.removed}, hiện có ${r.remoteCount} câu${r.ok ? '' : ' (CHƯA KHỚP, hãy kiểm tra)'}.`);
                } else {
                  const r = await uploadBank(meta.id, localPort, remote);
                  toast.show(`Đã lưu lên Supabase: gửi ${r.sent} câu, trên cloud có ${r.remoteCount}/${r.total}${r.ok ? '' : ' (CHƯA KHỚP)'}.`);
                }
                await refresh(meta.id);
                setSyncState({ status: 'ok', message: 'Đã ghi và đọc lại database thành công' });
              } catch (e) {
                setSyncState({ status: 'error', message: String((e as Error)?.message ?? e) });
                toast.show('Đã nhập vào máy nhưng KHÔNG lưu được lên Supabase: ' + String((e as Error)?.message ?? e));
              }
            }
            if (page === 'tong-quan' && mode === 'created') go('ngan-hang');
          }}
        />
      )}

      {historyOpen && active && (
        <ImportHistory
          bank={active}
          onClose={() => setHistoryOpen(false)}
          onRestored={async (meta) => {
            if (current?.bankId === meta.id) setCurrentAttempt(null);
            await refresh(meta.id);
            setDataVersion((v) => v + 1);
            setHistoryOpen(false);
            toast.show(`Đã khôi phục ngân hàng "${meta.name}" (nay là phiên bản ${meta.version}).`);
          }}
        />
      )}

      {topicsOpen && active && (
        <TopicManager
          topics={active.topics}
          onClose={() => setTopicsOpen(false)}
          onSave={async (mapping) => {
            await remapTopics(active.id, mapping);
            await refresh(active.id);
            setTopicsOpen(false);
            toast.show('Đã cập nhật nhóm nội dung.');
          }}
          onReset={async () => {
            await resetTopics(active.id);
            await refresh(active.id);
            setTopicsOpen(false);
            toast.show('Đã khôi phục nhóm nội dung tự nhận diện.');
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Xóa ngân hàng câu hỏi?"
          confirmLabel="Xóa vĩnh viễn"
          danger
          busy={busy}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            setBusy(true);
            try {
              // Supabase là nguồn chính: xóa trên cloud TRƯỚC (theo UUID), thành công mới xóa bản trong máy.
              const rid = (await getBankMeta(deleting.bank.id))?.remoteId;
              if (cs.configured && rid) {
                if (!perms.canDelete(deleting.bank)) throw new Error(ADMIN_ONLY_MSG);
                await new RemoteBankRepository(cloud).deleteBank(rid);
              }
              await deleteBank(deleting.bank.id);
              if (current?.bankId === deleting.bank.id) setCurrentAttempt(null);
              await refresh();
              toast.show(`Đã xóa ngân hàng "${deleting.bank.name}".`);
              setDeleting(null);
            } catch (e) {
              toast.show('Không xóa được: ' + String((e as Error)?.message ?? e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <p>
            Ngân hàng <strong>{deleting.bank.name}</strong> với {deleting.bank.questionCount} câu hỏi sẽ bị xóa khỏi trình duyệt này{bankHasCloud ? ' và XÓA VĨNH VIỄN khỏi Supabase, mọi người dùng sẽ không còn thấy ngân hàng này' : ''}.
          </p>
          <p>
            Dữ liệu liên quan cũng bị xóa: <strong>{deleting.rel.attempts}</strong> lượt làm bài, <strong>{deleting.rel.progress}</strong> bản ghi đúng/sai/yêu thích. Không thể hoàn tác. File Excel gốc của bạn không bị ảnh hưởng.
          </p>
        </ConfirmDialog>
      )}
      {discarding && (
        <ConfirmDialog title="Xóa bài làm này?" confirmLabel="Xóa" danger onClose={() => setDiscarding(null)} onConfirm={() => void discardAttempt(discarding)}>
          <p>
            Bài {discarding.mode === 'exam' ? 'thi thử' : 'luyện tập'} {discarding.slots.length} câu sẽ bị xóa khỏi lịch sử. Tiến độ đúng/sai đã ghi nhận cho từng câu hỏi vẫn được giữ.
          </p>
        </ConfirmDialog>
      )}
      {toast.node}
    </div>
  );
}

function NoAttempt({ onHome }: { onHome: () => void }) {
  return (
    <div className="page">
      <div className="callout">
        <Icon name="info" />
        <div>
          <p>
            <strong>Không có bài làm nào đang mở.</strong>
          </p>
          <button className="btn" onClick={onHome}>
            Về trang Tổng quan
          </button>
        </div>
      </div>
    </div>
  );
}
