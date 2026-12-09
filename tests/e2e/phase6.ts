// E2E Giai đoạn 6: kết nối Supabase (GIẢ lập trong bộ nhớ, chặn mọi yêu cầu tới *.supabase.co), đăng nhập, vai trò do máy chủ, Drive dùng chung, đẩy/tải ngân hàng.
import { chromium, BrowserContext, Page } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createFakeSupabase } from '../fakeSupabase';

const root = path.resolve(import.meta.dirname, '../..');
const URL = 'file://' + path.join(root, 'dist/index.html');
const BASE = path.join(root, 'tests/fixtures/mau-700-cau.xlsx');
const SHOTS = process.env.SHOTS_DIR || path.join(root, 'tests/screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const PROJECT = 'https://abcdefghijklmnopqrst.supabase.co';
const KEY = 'sb_publishable_abcdefghijklmnopqrstuvwxyz012345';

const fake = createFakeSupabase();
fake.addUser('admin@x.vn', 'matkhau1', 'admin');
fake.addUser('user@x.vn', 'matkhau2', 'user');

let passed = 0;
const step = async (n: string, f: () => Promise<void>) => {
  await f();
  passed++;
  console.log('  ✓', n);
};

const browser = await chromium.launch();
const errors: string[] = [];
const secretSeen: string[] = [];

async function newCtx(): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'vi-VN' });
  await ctx.addInitScript(() => { (window as any).__name = (f: unknown) => f; });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'content-range' };
  await ctx.route(`${PROJECT}/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const hdrs = req.headers();
    if (!hdrs['apikey']?.startsWith('sb_publishable_')) secretSeen.push(hdrs['apikey'] ?? '(none)');
    const res = await fake.handle(req.url(), { method: req.method(), headers: hdrs, body: req.postData() ?? undefined });
    const body = await res.text();
    const h: Record<string, string> = { ...cors };
    res.headers.forEach((v, k) => (h[k] = v));
    await route.fulfill({ status: res.status, headers: h, body });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text()) && errors.push('console: ' + m.text()));
  return { ctx, page };
}

const toast = (p: Page) => p.locator('[data-testid=toast]').last().textContent();
const login = async (p: Page, email: string, pw: string) => {
  await p.fill('#cloud-email', email);
  await p.fill('#cloud-pw', pw);
  await p.click('[data-testid=cloud-login]');
};

console.log('E2E Giai đoạn 6 (Supabase giả):', URL);
const A = await newCtx();
const page = A.page;
await page.goto(URL);

await step('chưa cấu hình: vẫn dùng cục bộ với công tắc vai trò; trang Kết nối có hướng dẫn', async () => {
  assert.equal(await page.locator('[data-testid=role-select]').count(), 1);
  await page.click('[data-nav=dam-may]');
  await page.waitForSelector('[data-testid=cloud-page]');
  assert.match(await page.locator('[data-testid=cloud-status]').innerText(), /Chưa kết nối/);
  assert.match(await page.locator('[data-testid=cloud-page]').innerText(), /Publishable key/);
});

await step('từ chối khóa bí mật và URL sai; chấp nhận khóa công khai', async () => {
  await page.fill('#cloud-url', PROJECT);
  await page.fill('#cloud-key', 'sb_secret_abcdefghijklmnopqrstuvwxyz');
  await page.click('[data-testid=cloud-save]');
  assert.match(await page.locator('[data-testid=cfg-err]').innerText(), /BÍ MẬT/);
  await page.fill('#cloud-url', 'https://supabase.com/dashboard/project/x');
  await page.fill('#cloud-key', KEY);
  await page.click('[data-testid=cloud-save]');
  assert.match(await page.locator('[data-testid=cfg-err]').innerText(), /supabase\.co/);
  await page.fill('#cloud-url', PROJECT);
  await page.click('[data-testid=cloud-save]');
  await page.waitForSelector('#cloud-email');
  assert.equal(await page.locator('[data-testid=role-select]').count(), 0); // công tắc cục bộ biến mất
  const stored = await page.evaluate(() => localStorage.getItem('cloudConfig') ?? '');
  assert.ok(!/secret|service_role/i.test(stored));
});

await step('sai mật khẩu báo rõ; người dùng thường đăng nhập: vai trò User, không import/xóa/thay thế được', async () => {
  await login(page, 'user@x.vn', 'sai');
  assert.match(await page.locator('[data-testid=auth-msg]').innerText(), /Sai email hoặc mật khẩu/);
  await login(page, 'user@x.vn', 'matkhau2');
  await page.waitForSelector('[data-testid=cloud-signout]');
  assert.equal((await page.locator('[data-testid=cloud-role]').innerText()).trim(), 'Người dùng');
  assert.match(await page.locator('[data-testid=role-badge]').innerText(), /Người dùng/);
  assert.match(await page.locator('[data-testid=push-panel]').innerText(), /Chỉ Admin/);
  await page.click('[data-testid=cloud-diag]');
  await page.waitForSelector('[data-testid=diag-list]');
  const t = await page.locator('[data-testid=diag-list]').innerText();
  assert.match(t, /người dùng thường/);
  assert.equal(await page.locator('[data-testid=diag-list] >> text=Lỗi').count(), 0);
});

await step('đăng xuất rồi đăng nhập Admin: máy chủ xác nhận Admin; chẩn đoán đạt', async () => {
  await page.click('[data-testid=cloud-signout]');
  await page.waitForSelector('#cloud-email');
  assert.match(await page.locator('[data-testid=role-badge]').innerText(), /Đăng nhập Supabase/);
  await login(page, 'admin@x.vn', 'matkhau1');
  await page.waitForSelector('[data-testid=cloud-signout]');
  assert.equal((await page.locator('[data-testid=cloud-role]').innerText()).trim(), 'Admin');
  await page.click('[data-testid=cloud-diag]');
  await page.waitForSelector('[data-testid=diag-list]');
  assert.match(await page.locator('[data-testid=diag-list]').innerText(), /Đúng: bạn là Admin/);
  await page.screenshot({ path: path.join(SHOTS, '30-ket-noi-supabase.png'), fullPage: true });
});

await step('phiên đăng nhập còn sau khi tải lại trang; vai trò vẫn là Admin', async () => {
  await page.reload();
  await page.waitForSelector('[data-testid=role-badge]');
  await page.waitForFunction(() => /Admin/.test(document.querySelector('[data-testid=role-badge]')?.textContent ?? ''));
});

await step('Admin nhập file Excel vào máy rồi đẩy lên Supabase: nút bị khóa tới khi xác nhận sao lưu; đủ 700 câu; chạy lại không gửi lại', async () => {
  await page.click('[data-nav=tong-quan]');
  await page.setInputFiles('#file-input', BASE);
  await page.waitForSelector('[data-testid=preview-stats]');
  await page.click('[data-testid=import-confirm]');
  await page.waitForSelector('[data-testid=toast]');
  await page.click('[data-nav=dam-may]');
  assert.equal(await page.locator('[data-testid=push-bank]').first().isDisabled(), true);
  await page.check('[data-testid=backed-up]');
  await page.click('[data-testid=push-bank]');
  await page.waitForFunction(() => /Đã đẩy/.test(document.querySelector('[data-testid=cloud-result]')?.textContent ?? ''), null, { timeout: 30000 });
  assert.equal(fake.tables.questions.length, 700);
  assert.equal(fake.tables.question_banks.length, 1);
  assert.match(await page.locator('[data-testid=cloud-result]').innerText(), /700 câu/);
  assert.match(await page.locator('[data-testid=push-panel]').innerText(), /đã liên kết/);
  await page.click('[data-testid=push-bank]');
  await page.waitForFunction(() => /gửi 0 câu mới, 700 câu đã có/.test(document.querySelector('[data-testid=cloud-result]')?.textContent ?? ''));
  assert.equal(fake.tables.questions.length, 700);
  // câu trong máy không đổi
  const n = await page.evaluate(async () => { const d = (window as any).__quizDb; const [b] = await d.listBanks(); return (await d.getQuestions(b.id)).length; });
  assert.equal(n, 700);
});

await step('Drive dùng chung: Admin thêm tài liệu lên Supabase (ghi vào bảng thật của máy chủ giả)', async () => {
  await page.click('[data-nav=tai-lieu]');
  await page.waitForSelector('[data-testid=drive-add]');
  assert.match(await page.locator('[data-testid=drive-source]').innerText(), /Supabase/);
  const add = async (title: string, pub: boolean) => {
    await page.click('[data-testid=drive-add]');
    await page.fill('#drive-title', title);
    await page.fill('#drive-url', 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp12345/view');
    if (!pub) await page.uncheck('#drive-published');
    await page.click('[data-testid=drive-save]');
    await page.locator('[data-testid=drive-card] h3', { hasText: title }).waitFor();
  };
  await add('Tài liệu công khai', true);
  await add('Tài liệu ẩn', false);
  assert.equal(fake.tables.drive_resources.length, 2);
  await page.screenshot({ path: path.join(SHOTS, '31-drive-cloud-admin.png') });
});
await A.ctx.close();

// ---------- Thiết bị khác: máy trống, người dùng thường
const B = await newCtx();
const p2 = B.page;
await p2.goto(URL);

await step('thiết bị khác: người dùng đăng nhập thấy chỉ tài liệu công khai, không có nút quản trị', async () => {
  await p2.click('[data-nav=dam-may]');
  await p2.fill('#cloud-url', PROJECT);
  await p2.fill('#cloud-key', KEY);
  await p2.click('[data-testid=cloud-save]');
  await login(p2, 'user@x.vn', 'matkhau2');
  await p2.waitForSelector('[data-testid=cloud-signout]');
  await p2.click('[data-nav=tai-lieu]');
  await p2.waitForSelector('[data-testid=drive-card]');
  assert.equal(await p2.locator('[data-testid=drive-card]').count(), 1);
  assert.equal(await p2.locator('text=Tài liệu ẩn').count(), 0);
  assert.equal(await p2.locator('[data-testid=drive-add]').count(), 0);
  assert.equal(await p2.locator('[data-testid=drive-delete]').count(), 0);
  await p2.screenshot({ path: path.join(SHOTS, '32-drive-cloud-user.png') });
});

await step('thiết bị khác: tải ngân hàng về máy (700 câu), luyện tập được; người dùng không import/xóa được', async () => {
  await p2.click('[data-nav=dam-may]');
  await p2.click('[data-testid=remote-list]');
  await p2.waitForSelector('[data-testid=remote-banks]');
  assert.match(await p2.locator('[data-testid=remote-banks]').innerText(), /700 câu/);
  await p2.click('[data-testid=pull-bank]');
  await p2.waitForFunction(() => /Đã tải/.test(document.querySelector('[data-testid=cloud-result]')?.textContent ?? ''), null, { timeout: 30000 });
  await p2.waitForFunction(() => /Đã có trong máy/.test(document.querySelector('[data-testid=remote-banks]')?.textContent ?? ''));
  const info = await p2.evaluate(async () => { const d = (window as any).__quizDb; const [b] = await d.listBanks(); const q = await d.getQuestions(b.id); return { n: q.length, remote: b.remoteId, uids: new Set(q.map((x: any) => x.uid)).size, sample: q[0] }; });
  assert.equal(info.n, 700);
  assert.equal(info.uids, 700);
  assert.ok(info.remote);
  assert.ok(info.sample.text && info.sample.parsed && info.sample.answerRaw);
  await p2.click('[data-nav=ngan-hang]');
  await p2.waitForSelector('[data-testid=import-area]');
  assert.equal(await p2.locator('[data-testid=open-replace]').isDisabled(), true);
  assert.equal(await p2.locator('[data-testid=open-delete]').isDisabled(), true);
  // tạo đề và làm bài trên bản đã tải
  await p2.click('[data-nav=tao-de]');
  await p2.waitForSelector('[data-testid=start-exam]');
});

await B.ctx.close();
await browser.close();
assert.deepEqual(secretSeen, [], 'có yêu cầu dùng khóa không phải publishable: ' + secretSeen.join(','));
if (errors.length) {
  console.log(errors.join('\n'));
  throw new Error('Có lỗi console');
}
console.log(`Đạt ${passed} bước kiểm thử Giai đoạn 6, không có lỗi console.`);
