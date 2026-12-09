// Thư viện tài liệu Google Drive: kiểu dữ liệu, kiểm tra liên kết, lọc/sắp xếp và ánh xạ sang bảng Supabase `drive_resources`.
// Hàm thuần (không đụng IndexedDB) nên kiểm thử được trong Node. Nơi lưu trữ nằm sau giao diện DriveRepository.

export type DriveKind = 'file' | 'doc' | 'sheet' | 'slides' | 'form' | 'folder';

export const KIND_LABEL: Record<DriveKind, string> = {
  file: 'Tệp trên Drive',
  doc: 'Google Docs',
  sheet: 'Google Sheets',
  slides: 'Google Slides',
  form: 'Google Forms',
  folder: 'Thư mục',
};
export const KINDS = Object.keys(KIND_LABEL) as DriveKind[];

export interface DriveResource {
  id: string;
  title: string;
  description: string;
  topic: string;
  resourceType: DriveKind;
  /** liên kết gốc do Admin dán vào, lưu nguyên văn (không viết lại) */
  driveUrl: string;
  createdAt: number;
  updatedAt: number;
  isPublished: boolean;
  displayOrder: number;
}

export type UrlCheck = { ok: true; url: string; kind: DriveKind; fileId: string } | { ok: false; error: string };

const ID_RE = /^[A-Za-z0-9_-]{10,}$/;
const DRIVE_HOST = 'drive.google.com';
const DOCS_HOST = 'docs.google.com';

/**
 * Chỉ chấp nhận liên kết https tới đúng drive.google.com hoặc docs.google.com và có dạng tệp/thư mục thật.
 * Chặn javascript:, data:, http thường, tên miền giả (drive.google.com.evil.com), liên kết có user:pass@.
 * Trả về liên kết gốc đã cắt khoảng trắng (không viết lại).
 */
export function validateDriveUrl(input: string): UrlCheck {
  const raw = (input ?? '').trim();
  if (!raw) return { ok: false, error: 'Chưa nhập liên kết.' };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, error: 'Liên kết không hợp lệ. Hãy dán nguyên đường dẫn bắt đầu bằng https://' };
  }
  if (u.protocol !== 'https:') return { ok: false, error: 'Chỉ chấp nhận liên kết https://.' };
  if (u.username || u.password) return { ok: false, error: 'Liên kết không được chứa tên đăng nhập hoặc mật khẩu.' };
  if (u.port) return { ok: false, error: 'Liên kết không hợp lệ (có cổng lạ).' };
  const host = u.hostname.toLowerCase();
  if (host !== DRIVE_HOST && host !== DOCS_HOST) return { ok: false, error: 'Chỉ chấp nhận liên kết Google Drive (drive.google.com) hoặc Google Docs/Sheets/Slides/Forms (docs.google.com).' };

  const path = u.pathname.replace(/\/u\/\d+(?=\/)/, ''); // bỏ /u/0/ (tài khoản đang đăng nhập)
  const qid = u.searchParams.get('id') ?? '';

  if (host === DOCS_HOST) {
    const m = path.match(/^\/(document|spreadsheets|presentation|forms)\/d\/(?:e\/)?([^/]+)/);
    if (m && ID_RE.test(m[2])) {
      const kind: DriveKind = m[1] === 'document' ? 'doc' : m[1] === 'spreadsheets' ? 'sheet' : m[1] === 'presentation' ? 'slides' : 'form';
      return { ok: true, url: raw, kind, fileId: m[2] };
    }
    return { ok: false, error: 'Không nhận ra liên kết Google Docs/Sheets/Slides/Forms. Hãy dùng nút "Chia sẻ" > "Sao chép đường liên kết".' };
  }

  let m = path.match(/^\/drive\/folders\/([^/]+)/) ?? path.match(/^\/drive\/(?:mobile\/)?folders\/([^/]+)/);
  if (m && ID_RE.test(m[1])) return { ok: true, url: raw, kind: 'folder', fileId: m[1] };
  if (path === '/folderview' && ID_RE.test(qid)) return { ok: true, url: raw, kind: 'folder', fileId: qid };
  m = path.match(/^\/file\/d\/([^/]+)/);
  if (m && ID_RE.test(m[1])) return { ok: true, url: raw, kind: 'file', fileId: m[1] };
  if ((path === '/open' || path === '/uc') && ID_RE.test(qid)) return { ok: true, url: raw, kind: 'file', fileId: qid };
  return { ok: false, error: 'Không nhận ra liên kết tệp hoặc thư mục Google Drive. Hãy dùng nút "Chia sẻ" > "Sao chép đường liên kết".' };
}

// ------------------------------------------------------------------ bản nháp, kiểm tra, sắp xếp, lọc

export interface DriveDraft {
  title: string;
  description: string;
  topic: string;
  resourceType: DriveKind | 'auto';
  driveUrl: string;
  isPublished: boolean;
}

export type DraftCheck = { ok: true; value: Omit<DriveResource, 'id' | 'createdAt' | 'updatedAt' | 'displayOrder'> } | { ok: false; errors: Partial<Record<keyof DriveDraft, string>> };

export const TITLE_MAX = 200;
export const DESC_MAX = 1000;

export function checkDraft(d: DriveDraft): DraftCheck {
  const errors: Partial<Record<keyof DriveDraft, string>> = {};
  const title = d.title.trim();
  if (!title) errors.title = 'Chưa nhập tiêu đề.';
  else if (title.length > TITLE_MAX) errors.title = `Tiêu đề tối đa ${TITLE_MAX} ký tự.`;
  if (d.description.trim().length > DESC_MAX) errors.description = `Mô tả tối đa ${DESC_MAX} ký tự.`;
  const url = validateDriveUrl(d.driveUrl);
  if (!url.ok) errors.driveUrl = url.error;
  if (Object.keys(errors).length || !url.ok) return { ok: false, errors };
  return {
    ok: true,
    value: {
      title,
      description: d.description.trim(),
      topic: d.topic.trim(),
      resourceType: d.resourceType === 'auto' ? url.kind : d.resourceType,
      driveUrl: url.url,
      isPublished: d.isPublished,
    },
  };
}

export const bySort = (a: DriveResource, b: DriveResource) => a.displayOrder - b.displayOrder || b.updatedAt - a.updatedAt;

export interface DriveFilter {
  q: string;
  topic: string; // '' = tất cả
  type: DriveKind | '';
  /** true: chỉ tài liệu đã công khai (người dùng thường) */
  publishedOnly: boolean;
}

const fold = (s: string) => s.normalize('NFD').toLowerCase().replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');

export function filterResources(list: DriveResource[], f: DriveFilter): DriveResource[] {
  const q = fold(f.q.trim());
  return list
    .filter((r) => (!f.publishedOnly || r.isPublished) && (!f.topic || r.topic === f.topic) && (!f.type || r.resourceType === f.type) && (!q || fold(`${r.title} ${r.description} ${r.topic}`).includes(q)))
    .sort(bySort);
}

export const topicsOf = (list: DriveResource[]) => [...new Set(list.map((r) => r.topic).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));

/** Đưa mục `id` lên/xuống một vị trí và đánh lại displayOrder liên tục 0..n-1. Trả về danh sách mới (đã sắp xếp). */
export function moveResource(list: DriveResource[], id: string, dir: -1 | 1): DriveResource[] {
  const s = [...list].sort(bySort);
  const i = s.findIndex((r) => r.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= s.length) return s.map((r, k) => ({ ...r, displayOrder: k }));
  [s[i], s[j]] = [s[j], s[i]];
  return s.map((r, k) => ({ ...r, displayOrder: k }));
}

// ------------------------------------------------------------------ ánh xạ sang Supabase (bảng drive_resources)

export interface DriveRow {
  id: string;
  title: string;
  description: string | null;
  topic: string | null;
  resource_type: DriveKind;
  drive_url: string;
  created_at: string;
  updated_at: string;
  is_published: boolean;
  display_order: number;
}

export const toRow = (r: DriveResource): DriveRow => ({
  id: r.id,
  title: r.title,
  description: r.description || null,
  topic: r.topic || null,
  resource_type: r.resourceType,
  drive_url: r.driveUrl,
  created_at: new Date(r.createdAt).toISOString(),
  updated_at: new Date(r.updatedAt).toISOString(),
  is_published: r.isPublished,
  display_order: r.displayOrder,
});

export const fromRow = (w: DriveRow): DriveResource => ({
  id: w.id,
  title: w.title,
  description: w.description ?? '',
  topic: w.topic ?? '',
  resourceType: w.resource_type,
  driveUrl: w.drive_url,
  createdAt: Date.parse(w.created_at),
  updatedAt: Date.parse(w.updated_at),
  isPublished: w.is_published,
  displayOrder: w.display_order,
});

/** Làm sạch một bản ghi đọc từ file sao lưu (không tin dữ liệu ngoài). Trả null nếu hỏng. */
export function sanitizeResource(x: unknown): DriveResource | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  if (typeof o.id !== 'string' || typeof o.title !== 'string' || typeof o.driveUrl !== 'string') return null;
  const v = validateDriveUrl(o.driveUrl);
  if (!v.ok || !o.title.trim()) return null;
  const kind = KINDS.includes(o.resourceType as DriveKind) ? (o.resourceType as DriveKind) : v.kind;
  const num = (n: unknown, d: number) => (typeof n === 'number' && Number.isFinite(n) ? n : d);
  return {
    id: o.id,
    title: o.title.trim().slice(0, TITLE_MAX),
    description: typeof o.description === 'string' ? o.description.slice(0, DESC_MAX) : '',
    topic: typeof o.topic === 'string' ? o.topic : '',
    resourceType: kind,
    driveUrl: v.url,
    createdAt: num(o.createdAt, Date.now()),
    updatedAt: num(o.updatedAt, Date.now()),
    isPublished: o.isPublished === true,
    displayOrder: num(o.displayOrder, 0),
  };
}

// ------------------------------------------------------------------ kho lưu trữ (thay được: IndexedDB hôm nay, Supabase sau này)

export interface DriveRepository {
  list(): Promise<DriveResource[]>;
  put(r: DriveResource): Promise<void>;
  putMany(rs: DriveResource[]): Promise<void>;
  remove(id: string): Promise<void>;
}
