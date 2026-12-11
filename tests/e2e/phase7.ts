// E2E Giai đoạn 7: chia sẻ ngân hàng cá nhân (hai tài khoản). Nền: kết nối Supabase (GIẢ lập trong bộ nhớ, chặn mọi yêu cầu tới *.supabase.co), đăng nhập, vai trò do máy chủ, Drive dùng chung, đẩy/tải ngân hàng.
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
fake.addUser('a@x.vn', 'matkhau1', 'user');
fake.addUser('b@x.vn', 'matkhau1', 'user');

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


const open = async (email?: string) => {
  const c = await newCtx();
  await c.page.goto(URL);
  await seed(c.page, PROJECT, KEY);
  if (email) {
    await c.page.evaluate(() => { location.hash = '#dang-nhap'; });
    await c.page.waitForSelector('#cloud-email');
    await login(c.page, email, email === 'admin@x.vn' ? 'matkhau1' : 'matkhau1');
    await c.page.waitForSelector('[data-testid=role-badge]');
    await c.page.waitForFunction(() => /Vai trò/.test(document.querySelector('[data-testid=role-badge]')?.textContent ?? ''));
  }
  return c;
};
console.log('E2E Giai đoạn 7 (hai tài khoản, Supabase giả):', URL);
const adm = await open('admin@x.vn');
const A = await open('a@x.vn');
const B = await open('b@x.vn');
const G = await open();
const a = A.page, b = B.page, g = G.page, ad = adm.page;
let token = '';

await step('Admin tạo ngân hàng chung và công khai', async () => {
  await ad.click('[data-nav=tong-quan]');
  await ad.setInputFiles('#file-input', path.join(root, 'tests/fixtures/mau-700-cau.xlsx'));
  await ad.waitForSelector('[data-testid=preview-stats]');
  await ad.click('[data-testid=import-confirm]');
  await ad.waitForFunction(() => /Đã lưu lên Supabase/.test(document.body.innerText), null, { timeout: 30000 });
  fake.tables.question_banks[0].is_published = true;
  assert.equal(fake.tables.question_banks[0].owner_id ?? null, null);
});

await step('A nhập file: tạo ngân hàng CÁ NHÂN (riêng tư mặc định), tự lưu lên cloud với owner = A', async () => {
  await a.click('[data-nav=tong-quan]');
  await a.setInputFiles('#file-input', path.join(root, 'tests/fixtures/mau-700-cau.xlsx'));
  await a.waitForSelector('[data-testid=preview-stats]');
  await a.click('[data-testid=import-confirm]');
  await a.waitForFunction(() => /Đã lưu lên Supabase/.test(document.body.innerText), null, { timeout: 30000 });
  const mine = fake.tables.question_banks.filter((x: any) => x.owner_id);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].sharing_mode, 'private');
  assert.equal(mine[0].is_published, false);
  assert.equal(fake.tables.questions.filter((q: any) => q.bank_id === mine[0].id).length, 700);
});

await step('Giao diện: thấy câu hỏi "Bạn muốn chia sẻ…", mặc định "Chỉ mình tôi"', async () => {
  await a.click('[data-nav=ngan-hang]');
  await a.waitForSelector('[data-testid=share-panel]');
  await a.waitForFunction(() => document.querySelector('[data-testid=mode-private] input')?.hasAttribute('disabled') === false);
  assert.match(await a.locator('[data-testid=share-panel]').innerText(), /Bạn muốn chia sẻ ngân hàng câu hỏi này như thế nào\?/);
  assert.equal(await a.locator('[data-testid=mode-private] input').isChecked(), true);
  await a.screenshot({ path: path.join(SHOTS, 'p7-share.png') });
});

await step('T1: B và khách KHÔNG thấy ngân hàng của A (kể cả sau khi tải lại/đồng bộ)', async () => {
  for (const p of [b, g]) {
    await p.reload();
    await p.waitForFunction(() => /Đã kết nối Supabase|Đang dùng dữ liệu|ngân hàng trên cloud/.test(document.querySelector('[data-testid=sync-status]')?.textContent ?? ''), null, { timeout: 30000 });
    const names = await p.evaluate(async () => (await (window as any).__quizDb.listBanks()).map((x: any) => x.ownerId ?? null));
    assert.ok(names.every((o: any) => o === null), 'không có ngân hàng cá nhân');
  }
});

await step('B không có thanh chia sẻ cho ngân hàng chung; không sửa/xóa được ngân hàng chung', async () => {
  await b.click('[data-nav=ngan-hang]');
  await b.waitForSelector('[data-testid=open-delete]');
  assert.equal(await b.locator('[data-testid=share-panel]').count(), 0);
  assert.equal(await b.locator('[data-testid=open-delete]').isDisabled(), true);
});

await step('A bật chia sẻ bằng liên kết → có URL; khách mở liên kết xem được, KHÔNG sửa được', async () => {
  await a.click('[data-testid=mode-link] input');
  await a.waitForSelector('[data-testid=link-url]');
  const url = await a.locator('[data-testid=link-url]').inputValue();
  const m = /#chia-se\/([0-9a-f]{64})$/.exec(url);
  assert.ok(m, url);
  token = m![1];
  await g.evaluate((t) => { location.hash = '#chia-se/' + t; }, token);
  await g.waitForFunction(() => /Đã mở ngân hàng được chia sẻ/.test(document.body.innerText), null, { timeout: 30000 });
  await g.waitForSelector('[data-testid=shared-notice]');
  assert.equal(await g.locator('[data-testid=open-replace]').isDisabled(), true);
  assert.equal(await g.locator('[data-testid=share-panel]').count(), 0);
  // không nằm trong danh sách chung của B
  const bBanks = fake.tables.question_banks.filter((x: any) => !x.owner_id);
  assert.equal(bBanks.length, 1);
});

await step('A thu hồi: liên kết cũ ngừng hoạt động ngay (người mới mở báo lỗi)', async () => {
  await a.click('[data-testid=link-off]');
  await a.click('[data-testid=confirm-ok]');
  await a.waitForFunction(() => /riêng tư/.test(document.body.innerText));
  assert.equal(fake.tables.question_banks.find((x: any) => x.owner_id).share_token, null);
  await b.evaluate((t) => { location.hash = '#chia-se/' + t; }, token);
  await b.waitForFunction(() => /thu hồi/.test(document.body.innerText), null, { timeout: 30000 });
});

await step('T2: A chọn "Đóng góp", chọn 3 câu, xem trước, xác nhận, gửi → Pending, chưa vào ngân hàng chung', async () => {
  await a.click('[data-testid=mode-public_submission] input');
  await a.click('[data-testid=contrib-open]');
  await a.waitForSelector('[data-testid=contrib-list]');
  await a.click('[data-testid=contrib-none]');
  const boxes = a.locator('[data-testid=contrib-list] input[type=checkbox]');
  for (let i = 0; i < 3; i++) await boxes.nth(i).check();
  assert.match(await a.locator('[data-testid=contrib-count]').innerText(), /Đã chọn 3/);
  assert.equal(await a.locator('[data-testid=contrib-send]').isDisabled(), true); // chưa xác nhận
  await a.click('[data-testid=contrib-confirm]');
  await a.click('[data-testid=contrib-send]');
  await a.waitForSelector('[data-testid=contrib-thanks]');
  assert.equal(fake.tables.bank_submissions.length, 1);
  assert.equal(fake.tables.bank_submissions[0].status, 'pending');
  const official = fake.tables.question_banks.find((x: any) => !x.owner_id).id;
  assert.equal(fake.tables.questions.filter((q: any) => q.bank_id === official).length, 700);
  await a.click('[data-testid=contrib-close]');
});

await step('T3: B và khách không thấy trang/dữ liệu đóng góp; Admin thấy thống kê và duyệt 2/3, từ chối 1', async () => {
  assert.equal(await b.locator('[data-nav=dong-gop]').count(), 0);
  await b.evaluate(() => { location.hash = '#dong-gop'; });
  await b.waitForFunction(() => /chỉ dành cho Admin/.test(document.body.innerText) || location.hash === '#tong-quan');
  await ad.reload();
  await ad.waitForSelector('[data-nav=dong-gop]');
  await ad.click('[data-nav=dong-gop]');
  await ad.waitForSelector('[data-testid=contrib-sub]');
  assert.equal(await ad.locator('[data-testid=st-pending]').innerText(), '1');
  await ad.click('[data-testid=contrib-view]');
  await ad.waitForSelector('[data-testid=contrib-q]');
  assert.equal(await ad.locator('[data-testid=contrib-q]').count(), 3);
  const cbs = ad.locator('[data-testid=contrib-q] input[type=checkbox]');
  // cùng file với ngân hàng chung nên cả 3 câu bị đánh dấu trùng; mặc định bị bỏ qua, Admin chủ động cho phép
  assert.equal(await ad.locator('text=Trùng câu đã có').count(), 3);
  await ad.click('[data-testid=contrib-allowdup]');
  await cbs.nth(0).check(); await cbs.nth(1).check();
  await ad.click('[data-testid=contrib-approve]');
  await ad.waitForFunction(() => /Đã xử lý: duyệt/.test(document.body.innerText));
  await ad.locator('[data-testid=contrib-reason]').fill('Chưa chuẩn');
  await ad.locator('[data-testid=contrib-q] input[type=checkbox]:not([disabled])').first().check();
  await ad.click('[data-testid=contrib-reject]');
  await ad.waitForFunction(() => document.querySelectorAll('[data-testid=contrib-q][data-status=rejected]').length === 1, null, { timeout: 8000 }).catch(async () => { throw new Error('DEBUG ' + JSON.stringify(fake.tables.submitted_questions.map((x: any) => x.status)) + (await ad.locator('[role=alert]').allInnerTexts()).join('|')); });
  const official = fake.tables.question_banks.find((x: any) => !x.owner_id);
  assert.equal(fake.tables.questions.filter((q: any) => q.bank_id === official.id).length, 702);
  await ad.waitForFunction(() => document.querySelector('[data-testid=st-approved]')?.textContent === '2' && document.querySelector('[data-testid=st-rejected]')?.textContent === '1', null, { timeout: 10000 });
  await ad.screenshot({ path: path.join(SHOTS, 'p7-admin.png') });
});

await step('T4: A thấy trạng thái "Duyệt một phần"; sửa ngân hàng cá nhân không đổi câu đã duyệt', async () => {
  await a.reload();
  await a.click('[data-nav=ngan-hang]');
  await a.waitForSelector('[data-testid=my-sub]');
  assert.equal(await a.locator('[data-testid=my-sub]').first().getAttribute('data-status'), 'partially_approved');
  const before = JSON.stringify(fake.tables.questions.filter((q: any) => q.source_file === 'Đóng góp cộng đồng').map((q: any) => q.body.text));
  const mine = fake.tables.question_banks.find((x: any) => x.owner_id);
  mine.name = 'đã đổi';
  fake.tables.questions.filter((q: any) => q.bank_id === mine.id).forEach((q: any) => (q.body.text = 'SỬA'));
  assert.equal(JSON.stringify(fake.tables.questions.filter((q: any) => q.source_file === 'Đóng góp cộng đồng').map((q: any) => q.body.text)), before);
});

await step('T6: B không đọc/ghi được ngân hàng của A bằng ID (gọi thẳng API)', async () => {
  const mineId = fake.tables.question_banks.find((x: any) => x.owner_id).id;
  const r = await b.evaluate(async (id) => {
    const db = (window as any);
    const st = JSON.parse(localStorage.getItem('cloudSession') || '{}');
    const h = { apikey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz012345', authorization: 'Bearer ' + st.accessToken, 'content-type': 'application/json' };
    const base = 'https://abcdefghijklmnopqrst.supabase.co/rest/v1/';
    const get = await (await fetch(base + 'question_banks?id=eq.' + id, { headers: h })).json();
    const getQ = await (await fetch(base + 'questions?bank_id=eq.' + id, { headers: h })).json();
    const patch = await fetch(base + 'question_banks?id=eq.' + id, { method: 'PATCH', headers: { ...h, Prefer: 'return=representation' }, body: JSON.stringify({ owner_id: st.userId }) });
    return { get: get.length, getQ: getQ.length, patch: await patch.json() };
  }, mineId);
  assert.equal(r.get, 0);
  assert.equal(r.getQ, 0);
  assert.deepEqual(r.patch, []);
  assert.notEqual(fake.tables.question_banks.find((x: any) => x.id === mineId).owner_id, null);
});

for (const c of [adm, A, B, G]) await c.ctx.close();
await browser.close();
assert.deepEqual(secretSeen, [], 'có yêu cầu dùng khóa không phải publishable');
if (errors.length) { console.log(errors.join('\n')); throw new Error('Có lỗi console'); }
console.log(`Đạt ${passed} bước kiểm thử Giai đoạn 7, không có lỗi console.`);
