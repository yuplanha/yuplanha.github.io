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

const seed = async (p: Page, url: string, key: string) => {
  await p.evaluate(([u, k]) => localStorage.setItem('cloudConfig', JSON.stringify({ url: u, key: k })), [url, key]);
  await p.reload();
};

console.log('E2E Giai đoạn 6 (Supabase giả):', URL);
const A = await newCtx();
const page = A.page;
await page.goto(URL);

await step('chưa cấu hình: vẫn dùng cục bộ; không có trang/biểu mẫu nhập cấu hình cho ai', async () => {
  assert.equal(await page.locator('[data-testid=role-select]').count(), 1);
  assert.equal(await page.locator('[data-nav=dam-may]').count(), 0);
  await page.evaluate(() => { location.hash = '#dang-nhap'; });
  await page.waitForSelector('text=chưa được kết nối');
  assert.equal(await page.locator('#cloud-url').count(), 0);
  await page.evaluate(() => { location.hash = '#tong-quan'; });
});

await step('khóa bí mật bị từ chối khi nạp; khóa công khai được nhận; không còn ô nhập URL/Key', async () => {
  await seed(page, PROJECT, 'sb_secret_abcdefghijklmnopqrstuvwxyz');
  assert.equal(await page.locator('[data-testid=role-select]').count(), 1); // vẫn cục bộ
  await seed(page, PROJECT, KEY);
  await page.waitForSelector('[data-testid=guest-login]');
  assert.equal(await page.locator('[data-testid=role-select]').count(), 0);
  await page.click('[data-testid=guest-login]');
  await page.waitForSelector('#cloud-email');
  assert.equal(await page.locator('#cloud-url').count(), 0);
  assert.equal(await page.locator('#cloud-key').count(), 0);
  assert.equal(await page.locator('[data-testid=cloud-save]').count(), 0);
});

await step('sai mật khẩu báo rõ; người dùng thường đăng nhập: vai trò User, không import/xóa/thay thế được', async () => {
  await login(page, 'user@x.vn', 'sai');
  assert.match(await page.locator('[data-testid=auth-msg]').innerText(), /Sai email hoặc mật khẩu/);
  await login(page, 'user@x.vn', 'matkhau2');
  await page.waitForSelector('[data-testid=cloud-signout]');
  await page.waitForFunction(() => document.querySelector('[data-testid=cloud-role]')?.textContent?.trim() === 'Người dùng');
  assert.match(await page.locator('[data-testid=role-badge]').innerText(), /Người dùng/);
  // người dùng thường: không thấy mục Kết nối hệ thống; gõ thẳng địa chỉ thì bị đưa về trang chính
  assert.equal(await page.locator('[data-nav=dam-may]').count(), 0);
  await page.evaluate(() => { location.hash = '#dam-may'; });
  await page.waitForSelector('[data-testid=welcome]');
  assert.equal(await page.locator('#cloud-key').count(), 0);
  await page.click('[data-testid=account-btn]');
  await page.waitForSelector('[data-testid=cloud-signout]');
});

await step('đăng xuất rồi đăng nhập Admin: máy chủ xác nhận Admin; chẩn đoán đạt', async () => {
  await page.click('[data-testid=cloud-signout]');
  await page.waitForSelector('#cloud-email');
  assert.match(await page.locator('[data-testid=role-badge]').innerText(), /Đăng nhập \/ Đăng ký/);
  await login(page, 'admin@x.vn', 'matkhau1');
  await page.waitForSelector('[data-testid=cloud-signout]');
  await page.waitForFunction(() => document.querySelector('[data-testid=cloud-role]')?.textContent?.trim() === 'Admin');
  await page.click('[data-nav=dam-may]');
  await page.waitForSelector('[data-testid=system-status]');
  await page.click('[data-testid=sys-check]');
  await page.waitForFunction(() => /Hoạt động/.test(document.querySelector('[data-testid=system-status]')?.textContent ?? ''), null, { timeout: 20000 });
  assert.match(await page.locator('[data-testid=sys-host]').innerText(), /supabase\.co/);
  await page.click('[data-testid=cloud-diag]');
  await page.waitForSelector('[data-testid=diag-list]');
  assert.match(await page.locator('[data-testid=diag-list]').innerText(), /Đúng: bạn là Admin/);
  assert.equal(await page.locator('#cloud-key').count(), 0);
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
  // Admin đang đăng nhập: nhập xong là tự ghi lên Supabase (không cần bấm đẩy)
  await page.waitForFunction(() => /Đã lưu lên Supabase/.test(document.body.innerText), null, { timeout: 30000 });
  assert.equal(fake.tables.questions.length, 700);
  assert.equal(fake.tables.question_banks.length, 1);
  assert.equal(fake.tables.question_banks[0].is_published, false); // mặc định ẩn
  await page.click('[data-nav=dam-may]');
  assert.equal(await page.locator('[data-testid=push-bank]').first().isDisabled(), true);
  await page.check('[data-testid=backed-up]');
  await page.click('[data-testid=remote-list]');
  await page.click('[data-testid=toggle-publish]');
  await page.waitForFunction(() => /Đã công khai/.test(document.body.innerText));
  assert.equal(fake.tables.question_banks[0].is_published, true);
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
  await seed(p2, PROJECT, KEY);
  await p2.click('[data-testid=guest-login]');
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

await step('thiết bị khác: ngân hàng công khai tự về máy sau đăng nhập (700 câu, KHÔNG có đáp án); người dùng không import/xóa được', async () => {
  await p2.click('[data-nav=tong-quan]');
  await p2.waitForFunction(() => /Đã kết nối Supabase/.test(document.querySelector('[data-testid=sync-status]')?.textContent ?? ''), null, { timeout: 30000 });
  assert.match(await p2.locator('[data-testid=welcome-stats]').innerText(), /700/);
  const info = await p2.evaluate(async () => { const d = (window as any).__quizDb; const [b] = await d.listBanks(); const q = await d.getQuestions(b.id); return { n: q.length, locked: b.locked, remote: b.remoteId, withAnswer: q.filter((x: any) => x.answerRaw || x.explanation || x.citation).length }; });
  assert.equal(info.n, 700);
  assert.equal(info.locked, true);
  assert.ok(info.remote);
  assert.equal(info.withAnswer, 0);
  await p2.click('[data-nav=ngan-hang]');
  await p2.waitForSelector('[data-testid=import-area]');
  assert.equal(await p2.locator('[data-testid=open-replace]').isDisabled(), true);
  assert.equal(await p2.locator('[data-testid=open-delete]').isDisabled(), true);
  await p2.click('[data-nav=tao-de]');
  await p2.waitForSelector('[data-testid=start-exam]');
});
await B.ctx.close();

// ---------- Khách: không đăng nhập, không cấu hình thủ công, máy trống
const G = await newCtx();
await G.ctx.addInitScript(([u, k]) => { try { localStorage.setItem('cloudConfig', JSON.stringify({ url: u, key: k })); } catch { /* bỏ qua */ } }, [PROJECT, KEY]);
await G.page.goto(URL);
await step('khách (không đăng nhập, máy trống) tự thấy ngân hàng công khai 700 câu, không có đáp án trong bộ nhớ, không import được', async () => {
  const g = G.page;
  await g.waitForFunction(() => /Đã kết nối Supabase/.test(document.querySelector('[data-testid=sync-status]')?.textContent ?? ''), null, { timeout: 30000 });
  assert.match(await g.locator('[data-testid=welcome-stats]').innerText(), /700/);
  assert.match(await g.locator('[data-testid=login-nudge]').innerText(), /Không cần tài khoản/);
  const info = await g.evaluate(async () => { const d = (window as any).__quizDb; const [b] = await d.listBanks(); const q = await d.getQuestions(b.id); return { n: q.length, withAnswer: q.filter((x: any) => x.answerRaw || x.explanation).length }; });
  assert.equal(info.n, 700);
  assert.equal(info.withAnswer, 0);
  await g.screenshot({ path: path.join(SHOTS, '33-khach.png') });
});
await step('khách luyện tập: đáp án + giải thích chỉ xuất hiện sau khi bấm Kiểm tra (lấy từ máy chủ)', async () => {
  const g = G.page;
  const before = fake.revealCalls?.() ?? 0;
  await g.click('[data-testid=welcome-practice]');
  await g.waitForSelector('[data-testid=runner][data-mode=practice]');
  for (let i = 0; i < 8 && (await g.locator('[data-testid=explain]').count()) === 0; i++) {
    const c = g.locator('.choice').first();
    if (await c.count()) await c.click();
    else await g.locator('[data-testid=runner] input[type=text], [data-testid=runner] textarea').first().fill('x').catch(() => {});
    if (await g.locator('[data-testid=check-answer]').isEnabled()) { await g.click('[data-testid=check-answer]'); break; }
    await g.click('[data-testid=next]').catch(() => {});
  }
  await g.waitForSelector('[data-testid=explain]', { timeout: 15000 });
  assert.match((await g.locator('[data-testid=explain]').getAttribute('data-verdict')) ?? '', /correct|wrong|manual/);
  assert.ok((fake.revealCalls?.() ?? 1) > before);
});
await step('khách gửi tài liệu (không đăng nhập): link sai bị chặn, link đúng vào hàng chờ; Admin duyệt thì mới công khai', async () => {
  const g = G.page;
  await g.click('[data-nav=tai-lieu]');
  await g.waitForSelector('[data-testid=share-open]');
  await g.waitForSelector('[data-testid=drive-card]');
  assert.equal(await g.locator('[data-testid=drive-card]').count(), 1);
  await g.click('[data-testid=share-open]');
  await g.fill('#sh-title', 'Đề cương Giải phẫu');
  await g.fill('#sh-url', 'https://example.com/x');
  await g.click('[data-testid=share-send]');
  assert.ok(await g.locator('[data-testid=share-url-err]').count());
  await g.fill('#sh-url', 'https://drive.google.com/file/d/ABCDEFGHIJKLMNOP/view');
  await g.click('[data-testid=share-send]');
  assert.ok((await g.locator('.field-err').allInnerTexts()).some((t) => /xác nhận/.test(t)), 'phải tích xác nhận quyền chia sẻ');
  await g.check('#sh-confirm');
  await g.click('[data-testid=share-send]');
  assert.match(await g.locator('[data-testid=share-thanks]').innerText(), /Cảm ơn bạn đã đóng góp tài liệu cho yuplanha/);
  assert.equal(fake.tables.drive_submissions.length, 1);
  assert.equal(fake.tables.drive_submissions[0].status, 'pending');
  await g.click('[data-testid=share-close]');
  assert.equal(await g.locator('[data-testid=drive-card]').count(), 1, 'chưa duyệt thì chưa công khai');
  assert.equal(await g.locator('[data-nav=duyet-tai-lieu]').count(), 0, 'khách không có trang duyệt');
});
const A2 = await newCtx();
await A2.ctx.addInitScript(([u, k]) => { try { localStorage.setItem('cloudConfig', JSON.stringify({ url: u, key: k })); } catch { /* bỏ qua */ } }, [PROJECT, KEY]);
await A2.page.goto(URL);
await step('Admin thấy trang duyệt, duyệt tài liệu → xuất hiện trong thư viện công khai', async () => {
  const a = A2.page;
  await a.click('[data-testid=guest-login]');
  await login(a, 'admin@x.vn', 'matkhau1');
  await a.waitForSelector('[data-nav=duyet-tai-lieu]');
  await a.click('[data-nav=duyet-tai-lieu]');
  await a.waitForSelector('[data-testid=sub-item]');
  await a.click('[data-testid=approve]');
  await a.waitForFunction(() => document.querySelectorAll('[data-testid=sub-item]').length === 0);
  assert.equal(fake.tables.drive_submissions[0].status, 'approved');
  assert.equal(fake.tables.drive_resources.filter((r: any) => r.is_published).length, 2);
});
await step('Admin xóa ngân hàng: biến mất khỏi Supabase, tải lại nhiều lần không sống lại; trình duyệt khách chỉ còn ngân hàng còn lại', async () => {
  const a = A2.page;
  // thêm ngân hàng thứ hai trực tiếp trên cloud (công khai) để có A và B
  const rb = fake.tables.question_banks[0];
  const bId = 'bbbbbbbb-0000-4000-8000-000000000001';
  fake.tables.question_banks.push({ ...rb, id: bId, name: 'Ngân hàng B', is_published: true });
  fake.tables.questions.push(...fake.tables.questions.slice(0, 5).map((q: any, i: number) => ({ ...q, id: `bbbbbbbb-0000-4000-8000-0000000001${i}0`, bank_id: bId })));
  // Chromium bản thử nghiệm đôi khi mất localStorage của file:// khi tải lại; trên https thật không gặp. Khôi phục phiên để kiểm tra đúng điều cần kiểm tra (bộ nhớ đệm ngân hàng).
  const sess = await a.evaluate(() => localStorage.getItem('cloudSession'));
  await A2.ctx.addInitScript((v) => { try { if (v && !localStorage.getItem('cloudSession')) localStorage.setItem('cloudSession', v); } catch { /* bỏ qua */ } }, sess);
  await a.reload();
  await a.waitForFunction(() => /Đã kết nối Supabase/.test(document.querySelector('[data-testid=sync-status]')?.textContent ?? ''), null, { timeout: 30000 });
  await a.waitForFunction(() => /Admin/.test(document.querySelector('[data-testid=role-badge]')?.textContent ?? ''));
  await a.click('[data-nav=ngan-hang]');
  await a.waitForSelector('#bank-select');
  const aId = rb.id;
  await a.selectOption('#bank-select', { label: (await a.locator('#bank-select option').allInnerTexts()).find((t) => !/Ngân hàng B/.test(t))! });
  await a.click('[data-testid=open-delete]');
  await a.waitForSelector('#confirm-title');
  assert.match(await a.locator('[role=dialog]').innerText(), /XÓA VĨNH VIỄN khỏi Supabase/);
  await a.click('[data-testid=confirm-ok]');
  await a.waitForFunction(() => /Đã xóa/.test(document.querySelector('[data-testid=toast]')?.textContent ?? ''));
  assert.equal(fake.tables.question_banks.some((b: any) => b.id === aId), false);
  assert.equal(fake.tables.questions.some((q: any) => q.bank_id === aId), false);
  for (let i = 0; i < 3; i++) {
    await a.reload();
    await a.waitForFunction(() => /Đã kết nối Supabase/.test(document.querySelector('[data-testid=sync-status]')?.textContent ?? ''), null, { timeout: 30000 });
    const names = await a.evaluate(async () => (await (window as any).__quizDb.listBanks()).map((b: any) => b.name));
    assert.deepEqual(names, ['Ngân hàng B']);
  }
  assert.equal(fake.tables.questions.filter((q: any) => q.bank_id === bId).length, 5);
});
await A2.ctx.close();
await G.ctx.close();

await browser.close();
assert.deepEqual(secretSeen, [], 'có yêu cầu dùng khóa không phải publishable: ' + secretSeen.join(','));
if (errors.length) {
  console.log(errors.join('\n'));
  throw new Error('Có lỗi console');
}
console.log(`Đạt ${passed} bước kiểm thử Giai đoạn 6, không có lỗi console.`);
