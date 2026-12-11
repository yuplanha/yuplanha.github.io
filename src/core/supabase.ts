// Máy khách Supabase tối giản, KHÔNG dùng thư viện ngoài (môi trường phát triển không có mạng để cài). Chỉ gọi:
//   - GoTrue (đăng nhập):  {url}/auth/v1/...
//   - PostgREST (dữ liệu): {url}/rest/v1/...
// Chỉ dùng Project URL + khóa CÔNG KHAI (publishable/anon). Mã từ chối mọi khóa bí mật (service role / secret).
// Mọi quyền thật do RLS ở phía Supabase quyết định; mã này không tự cấp quyền cho ai.

export interface CloudConfig {
  url: string;
  key: string;
}

export type ParsedConfig = { ok: true; config: CloudConfig } | { ok: false; error: string };

function jwtRole(key: string): string | null {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = typeof atob === 'function' ? atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)) : Buffer.from(b64, 'base64').toString();
    const role = (JSON.parse(json) as { role?: unknown }).role;
    return typeof role === 'string' ? role : null;
  } catch {
    return null;
  }
}

/** Kiểm tra Project URL và khóa công khai người dùng dán vào. Từ chối khóa bí mật. */
export function parseConfig(urlIn: string, keyIn: string): ParsedConfig {
  const key = (keyIn ?? '').trim();
  let raw = (urlIn ?? '').trim();
  if (!raw) return { ok: false, error: 'Chưa nhập Project URL.' };
  if (!key) return { ok: false, error: 'Chưa nhập Publishable key.' };
  if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, error: 'Project URL không hợp lệ. Nó có dạng https://abcdxyz.supabase.co' };
  }
  if (u.protocol !== 'https:') return { ok: false, error: 'Project URL phải bắt đầu bằng https://' };
  if (u.username || u.password) return { ok: false, error: 'Project URL không được chứa tên đăng nhập hay mật khẩu.' };
  if (!/\.supabase\.(co|in)$/i.test(u.hostname)) return { ok: false, error: 'Project URL phải có dạng https://<mã-dự-án>.supabase.co (đừng dán địa chỉ trang Dashboard).' };
  if (/^sb_secret_/i.test(key)) return { ok: false, error: 'Đây là khóa BÍ MẬT (secret). Tuyệt đối không dán vào đây. Hãy dùng "Publishable key" (bắt đầu bằng sb_publishable_).' };
  const role = jwtRole(key);
  if (role === 'service_role') return { ok: false, error: 'Đây là khóa service_role (BÍ MẬT). Tuyệt đối không dán vào đây. Hãy dùng "Publishable key" hoặc khóa "anon".' };
  if (!/^sb_publishable_/i.test(key) && role !== 'anon') return { ok: false, error: 'Khóa không đúng dạng. Hãy dùng "Publishable key" (bắt đầu bằng sb_publishable_) hoặc khóa "anon" cũ.' };
  if (/\s/.test(key)) return { ok: false, error: 'Khóa không được chứa khoảng trắng hay xuống dòng.' };
  return { ok: true, config: { url: u.origin, key } };
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  /** giây kể từ 1970 */
  expiresAt: number;
  userId: string;
  email: string;
}

export type Role = 'admin' | 'user';

export interface CloudState {
  configured: boolean;
  signedIn: boolean;
  email: string;
  userId: string;
  /** vai trò do máy chủ xác nhận (bảng profiles + hàm is_admin); null nếu chưa đăng nhập/chưa đọc được */
  role: Role | null;
  roleError: string;
}

export class CloudError extends Error {
  constructor(
    message: string,
    public status = 0,
    public code = '',
  ) {
    super(message);
  }
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface Storage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

const memStore = (): Storage => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

const CFG_KEY = 'cloudConfig';
const SES_KEY = 'cloudSession';

function viMessage(status: number, body: unknown, fallback: string): string {
  const b = (body ?? {}) as Record<string, unknown>;
  const msg = String(b.error_description ?? b.msg ?? b.message ?? b.error ?? '');
  if (/invalid login credentials/i.test(msg)) return 'Sai email hoặc mật khẩu.';
  if (/email not confirmed/i.test(msg)) return 'Email chưa được xác nhận. Hãy mở thư Supabase gửi cho bạn và bấm liên kết xác nhận.';
  if (/user already registered/i.test(msg)) return 'Email này đã được đăng ký. Hãy chuyển sang Đăng nhập.';
  if (/password should be at least/i.test(msg)) return 'Mật khẩu quá ngắn (tối thiểu 6 ký tự).';
  if (/rate limit|too many/i.test(msg)) return 'Thao tác quá nhanh, hãy đợi một lát rồi thử lại.';
  if (/permission denied for (table|schema|relation)/i.test(msg)) return 'Supabase chưa cấp quyền truy cập bảng này cho tài khoản đăng nhập (thiếu lệnh GRANT). Hãy chạy file 20261210000000_grants.sql trong SQL Editor.';
  if (status === 401) return 'Phiên đăng nhập hết hạn hoặc không hợp lệ. Hãy đăng nhập lại.';
  if (status === 403 || /row-level security|permission denied|42501/i.test(msg + String(b.code ?? ''))) return 'Bạn không có quyền thực hiện thao tác này (chỉ Admin).';
  if (status === 404 && /relation|table|schema cache/i.test(msg)) return 'Chưa có bảng dữ liệu trên Supabase. Hãy chạy file migration SQL theo hướng dẫn.';
  return msg ? `${fallback}: ${msg}` : fallback;
}

export class Cloud {
  private cfg: CloudConfig | null = null;
  private session: Session | null = null;
  private role: Role | null = null;
  private roleError = '';
  private listeners = new Set<() => void>();
  private snap: CloudState;
  private refreshing: Promise<void> | null = null;

  constructor(
    private fetchFn: FetchFn = (i, init) => fetch(i, init),
    private store: Storage = (() => {
      try {
        return localStorage;
      } catch {
        return memStore();
      }
    })(),
    private now: () => number = () => Math.floor(Date.now() / 1000),
    private defaults: CloudConfig | null = null,
  ) {
    this.cfg = defaults;
    try {
      // Cấu hình chính thức đã dựng sẵn (biến môi trường lúc build) thì KHÓA: bỏ qua mọi cấu hình lưu trong trình duyệt.
      if (this.defaults) this.store.removeItem(CFG_KEY);
      const c = this.defaults ? null : this.store.getItem(CFG_KEY);
      if (c) {
        const p = JSON.parse(c) as CloudConfig;
        const v = parseConfig(p.url, p.key); // kiểm tra lại mỗi lần nạp
        if (v.ok) this.cfg = v.config;
      }
      const s = this.store.getItem(SES_KEY);
      if (s && this.cfg) this.session = JSON.parse(s) as Session;
    } catch {
      /* bỏ qua dữ liệu hỏng */
    }
    this.snap = this.compute();
  }

  // ---------------------------------------------------------------- trạng thái
  private compute(): CloudState {
    return { configured: !!this.cfg, signedIn: !!this.session, email: this.session?.email ?? '', userId: this.session?.userId ?? '', role: this.session ? this.role : null, roleError: this.roleError };
  }
  private emit() {
    this.snap = this.compute();
    this.listeners.forEach((l) => l());
  }
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getState = () => this.snap;
  getConfig = () => this.cfg;

  /** true nếu website đã được dựng kèm cấu hình sẵn */
  hasBuiltIn = () => !!this.defaults;
  /** true nếu đang dùng cấu hình dựng sẵn (không có cấu hình riêng lưu trong trình duyệt) */
  usingBuiltIn = () => !!this.defaults && this.cfg?.url === this.defaults.url && this.cfg?.key === this.defaults.key;

  setConfig(c: CloudConfig | null) {
    if (this.defaults) return; // đã khóa theo cấu hình dựng sẵn: không ai đổi được từ trình duyệt
    this.cfg = c ?? this.defaults;
    this.session = null;
    this.role = null;
    this.roleError = '';
    try {
      this.store.removeItem(SES_KEY);
      c ? this.store.setItem(CFG_KEY, JSON.stringify(c)) : this.store.removeItem(CFG_KEY);
    } catch {
      /* bỏ qua */
    }
    this.emit();
  }

  private saveSession() {
    try {
      this.session ? this.store.setItem(SES_KEY, JSON.stringify(this.session)) : this.store.removeItem(SES_KEY);
    } catch {
      /* bỏ qua */
    }
  }

  // ---------------------------------------------------------------- HTTP
  private need(): CloudConfig {
    if (!this.cfg) throw new CloudError('Chưa cấu hình Supabase.');
    return this.cfg;
  }

  private async raw(path: string, init: RequestInit & { auth?: boolean } = {}): Promise<Response> {
    const cfg = this.need();
    const headers: Record<string, string> = { apikey: cfg.key, ...(init.headers as Record<string, string> | undefined) };
    if (init.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    // Authorization: token người dùng nếu có; nếu không, dùng chính khóa công khai (không bao giờ là khóa bí mật)
    headers.Authorization = 'Bearer ' + (init.auth !== false && this.session ? this.session.accessToken : cfg.key);
    try {
      return await this.fetchFn(cfg.url + path, { ...init, headers });
    } catch {
      throw new CloudError('Không kết nối được tới Supabase. Hãy kiểm tra mạng và Project URL.');
    }
  }

  private async json(res: Response): Promise<unknown> {
    const t = await res.text();
    if (!t) return null;
    try {
      return JSON.parse(t);
    } catch {
      return t;
    }
  }

  private async ensureFresh() {
    if (this.session && this.session.expiresAt - this.now() < 60) await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!this.session) return;
    if (this.refreshing) return this.refreshing;
    const rt = this.session.refreshToken;
    this.refreshing = (async () => {
      const res = await this.raw('/auth/v1/token?grant_type=refresh_token', { method: 'POST', auth: false, body: JSON.stringify({ refresh_token: rt }) });
      const body = await this.json(res);
      if (!res.ok) {
        this.session = null;
        this.role = null;
        this.saveSession();
        this.emit();
        throw new CloudError(viMessage(res.status, body, 'Không làm mới được phiên đăng nhập'), res.status);
      }
      this.takeSession(body);
    })().finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private takeSession(body: unknown) {
    const b = body as { access_token?: string; refresh_token?: string; expires_at?: number; expires_in?: number; user?: { id?: string; email?: string } };
    if (!b?.access_token || !b.refresh_token || !b.user?.id) throw new CloudError('Máy chủ trả về dữ liệu đăng nhập không hợp lệ.');
    this.session = {
      accessToken: b.access_token,
      refreshToken: b.refresh_token,
      expiresAt: b.expires_at ?? this.now() + (b.expires_in ?? 3600),
      userId: b.user.id,
      email: b.user.email ?? '',
    };
    this.saveSession();
  }

  /** Gọi PostgREST với phiên hiện tại; tự làm mới khi sắp hết hạn và thử lại một lần nếu 401. */
  async rest<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
    await this.ensureFresh();
    let res = await this.raw('/rest/v1' + path, init);
    if (res.status === 401 && this.session) {
      await this.refresh();
      res = await this.raw('/rest/v1' + path, init);
    }
    const body = await this.json(res);
    if (!res.ok) throw new CloudError(viMessage(res.status, body, 'Yêu cầu tới Supabase thất bại'), res.status, String((body as { code?: string })?.code ?? ''));
    return body as T;
  }

  /** Đếm số dòng khớp (không tải dữ liệu) nhờ header Content-Range. */
  async restCount(path: string): Promise<number> {
    await this.ensureFresh();
    const res = await this.raw('/rest/v1' + path, { method: 'GET', headers: { Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' } });
    const body = await this.json(res);
    if (!res.ok) throw new CloudError(viMessage(res.status, body, 'Không đếm được dữ liệu'), res.status);
    const m = /\/(\d+)$/.exec(res.headers.get('content-range') ?? '');
    return m ? Number(m[1]) : Array.isArray(body) ? body.length : 0;
  }

  /** Đọc toàn bộ kết quả theo trang (Supabase giới hạn mặc định 1000 dòng mỗi lần). */
  async restAll<T>(path: string, pageSize = 500): Promise<T[]> {
    const out: T[] = [];
    for (let off = 0; ; off += pageSize) {
      const sep = path.includes('?') ? '&' : '?';
      const page = await this.rest<T[]>(`${path}${sep}limit=${pageSize}&offset=${off}`);
      out.push(...page);
      if (page.length < pageSize) return out;
    }
  }

  // ---------------------------------------------------------------- đăng nhập
  async signIn(email: string, password: string): Promise<void> {
    const res = await this.raw('/auth/v1/token?grant_type=password', { method: 'POST', auth: false, body: JSON.stringify({ email: email.trim(), password }) });
    const body = await this.json(res);
    if (!res.ok) throw new CloudError(viMessage(res.status, body, 'Đăng nhập thất bại'), res.status);
    this.takeSession(body);
    this.role = null;
    this.roleError = '';
    this.emit();
    await this.loadRole();
  }

  /** Gửi email đặt lại mật khẩu. */
  async recover(email: string): Promise<void> {
    const res = await this.raw('/auth/v1/recover', { method: 'POST', auth: false, body: JSON.stringify({ email: email.trim() }) });
    const body = await this.json(res);
    if (!res.ok) throw new CloudError(viMessage(res.status, body, 'Không gửi được email đặt lại mật khẩu'), res.status);
  }

  /** Trả về 'signed-in' hoặc 'confirm-email' (Supabase yêu cầu xác nhận email trước). */
  async signUp(email: string, password: string): Promise<'signed-in' | 'confirm-email'> {
    const res = await this.raw('/auth/v1/signup', { method: 'POST', auth: false, body: JSON.stringify({ email: email.trim(), password }) });
    const body = await this.json(res);
    if (!res.ok) throw new CloudError(viMessage(res.status, body, 'Đăng ký thất bại'), res.status);
    if ((body as { access_token?: string })?.access_token) {
      this.takeSession(body);
      this.emit();
      await this.loadRole();
      return 'signed-in';
    }
    return 'confirm-email';
  }

  async signOut(): Promise<void> {
    const had = !!this.session;
    try {
      if (had) await this.raw('/auth/v1/logout', { method: 'POST' });
    } catch {
      /* dù mạng lỗi vẫn xóa phiên cục bộ */
    }
    this.session = null;
    this.role = null;
    this.roleError = '';
    this.saveSession();
    this.emit();
  }

  /**
   * Vai trò do MÁY CHỦ xác nhận: đọc profiles.role của chính mình và đối chiếu với hàm is_admin().
   * Chỉ coi là admin khi cả hai đều đồng ý; nếu có lỗi thì hạ xuống 'user' (an toàn hơn).
   */
  async loadRole(): Promise<Role> {
    if (!this.session) return 'user';
    try {
      const rows = await this.rest<{ role: string }[]>(`/profiles?id=eq.${encodeURIComponent(this.session.userId)}&select=role`);
      const isAdminFn = await this.rest<boolean>('/rpc/is_admin', { method: 'POST', body: '{}' });
      this.role = rows[0]?.role === 'admin' && isAdminFn === true ? 'admin' : 'user';
      this.roleError = rows.length === 0 ? 'Chưa có hồ sơ vai trò cho tài khoản này (bảng profiles). Coi như người dùng thường.' : '';
    } catch (e) {
      this.role = 'user';
      this.roleError = 'Không đọc được vai trò: ' + (e as Error).message;
    }
    this.emit();
    return this.role;
  }
}

// Cấu hình dựng sẵn lúc build (biến SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY; chỉ là KHÓA CÔNG KHAI) để mọi thiết bị tự kết nối.
declare const __SUPABASE_URL__: string | undefined;
declare const __SUPABASE_KEY__: string | undefined;
const builtIn = (): CloudConfig | null => {
  const u = typeof __SUPABASE_URL__ !== 'undefined' ? __SUPABASE_URL__ : '';
  const k = typeof __SUPABASE_KEY__ !== 'undefined' ? __SUPABASE_KEY__ : '';
  if (!u || !k) return null;
  const p = parseConfig(u, k);
  return p.ok ? p.config : null;
};

export const cloud = new Cloud(undefined, undefined, undefined, builtIn());
