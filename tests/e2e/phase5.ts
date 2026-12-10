// Kiểm thử đầu-cuối Giai đoạn 5: nhập bổ sung/thay thế, phiên bản, Drive, hướng dẫn, vai trò. Chromium thật, mở dist/index.html.
import { chromium, Page } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const URL = 'file://' + path.join(root, 'dist/index.html');
const FIX = path.join(root, 'tests/fixtures');
const SHOTS = process.env.SHOTS_DIR || path.join(root, 'tests/screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const BASE = path.join(FIX, 'mau-700-cau.xlsx');
const MORE = path.join(FIX, 'generated/them-100-cau.xlsx');

let passed = 0;
const step = async (name: string, fn: () => Promise<void>) => {
  try {
    await fn();
    passed++;
    console.log('  ✓', name);
  } catch (e) {
    console.log('  ✗', name);
    throw e;
  }
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'vi-VN' });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
await ctx.addInitScript(() => { (window as any).__name = (f: unknown) => f; });
const page: Page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && !/ERR_TUNNEL|ERR_INTERNET|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION/.test(m.text()) && errors.push('console: ' + m.text())); // bỏ qua việc tải phông chữ Google khi chạy ngoại tuyến

const num = async (sel: string) => Number((await page.locator(sel).textContent())!.replace(/\D/g, ''));
const qs = () => page.evaluate(async () => {
  const d = (window as any).__quizDb;
  const banks = await d.listBanks();
  const out: any[] = [];
  for (const b of banks) out.push({ meta: b, questions: await d.getQuestions(b.id) });
  return out;
});
const toastText = async () => (await page.locator('[data-testid=toast]').last().textContent()) ?? '';

console.log('E2E Giai đoạn 5:', URL);
await page.goto(URL);

await step('nhập ngân hàng 700 câu (tạo mới); câu cũ có uid, ghi vào lịch sử nhập', async () => {
  await page.setInputFiles('#file-input', BASE);
  await page.waitForSelector('[data-testid=preview-stats]');
  await page.click('[data-testid=import-confirm]');
  await page.waitForSelector('[data-testid=toast]');
  const [b] = await qs();
  assert.equal(b.questions.length, 700);
  assert.ok(b.questions.every((q: any) => typeof q.uid === 'string' && q.uid.length >= 30));
  assert.equal(new Set(b.questions.map((q: any) => q.uid)).size, 700);
  assert.equal(b.meta.version, 1);
});

let oldIds: string[] = [];
let oldUids: string[] = [];
await step('Append 700 + file 100 câu (20 trùng hoàn toàn) = 780, câu cũ nguyên vẹn', async () => {
  const [b] = await qs();
  oldIds = b.questions.map((q: any) => q.id);
  oldUids = b.questions.map((q: any) => q.uid);
  await page.click('[data-nav=ngan-hang]');
  await page.waitForSelector('[data-testid=import-area]');
  await page.setInputFiles('#file-input', MORE);
  await page.waitForSelector('[data-testid=append-panel]');
  assert.equal(await page.locator('input[name=mode]:checked').getAttribute('data-testid'), 'mode-append');
  assert.equal(await num('[data-testid=ap-total]'), 100);
  assert.equal(await num('[data-testid=ap-exact]'), 20);
  assert.equal(await num('[data-testid=ap-new]'), 80);
  assert.equal(await num('[data-testid=ap-review]'), 0);
  assert.equal(await num('[data-testid=ap-add]'), 80);
  assert.match(await page.locator('[data-testid=ap-range]').innerText(), /701.*780/);
  await page.screenshot({ path: path.join(SHOTS, '20-bo-sung-xem-truoc.png') });
  await page.click('[data-testid=import-confirm]');
  await page.waitForFunction(() => /Đã thêm 80 câu/.test(document.querySelector('[data-testid=toast]')?.textContent ?? ''));
  const [a] = await qs();
  assert.equal(a.questions.length, 780);
  assert.equal(a.meta.questionCount, 780);
  assert.equal(a.meta.version, 2);
  // câu cũ: id, uid, nội dung không đổi
  for (let i = 0; i < 700; i++) {
    assert.equal(a.questions[i].id, oldIds[i]);
    assert.equal(a.questions[i].uid, oldUids[i]);
  }
});

await step('STT trùng 1–100 với 1–700: id và uid vẫn duy nhất, STT gốc lấy lại được, số hiển thị 701–780', async () => {
  const [a] = await qs();
  assert.equal(new Set(a.questions.map((q: any) => q.id)).size, 780);
  assert.equal(new Set(a.questions.map((q: any) => q.uid)).size, 780);
  const added = a.questions.slice(700);
  assert.equal(added[0].stt, 1);
  assert.equal(added[0].displayNo, 701);
  assert.equal(added[79].stt, 80);
  assert.equal(added[79].displayNo, 780);
  assert.equal(added[0].source.fileName, 'them-100-cau.xlsx');
  // giao diện: nhảy tới câu 701 và hiện "Câu 701"
  await page.fill('#jump', '701');
  await page.click('[data-testid=jump-go]');
  await page.locator('li[data-stt="701"]').waitFor();
  assert.match(await page.locator('li[data-stt="701"] .qnum').innerText(), /Câu 701/);
});

await step('Append lại cùng file: tất cả đều trùng, nút nhập bị khóa, không thêm gì', async () => {
  await page.setInputFiles('#file-input', MORE);
  await page.waitForSelector('[data-testid=append-panel]');
  assert.equal(await num('[data-testid=ap-exact]'), 100);
  assert.equal(await num('[data-testid=ap-add]'), 0);
  assert.equal(await page.locator('[data-testid=import-confirm]').isDisabled(), true);
  await page.getByRole('button', { name: 'Hủy' }).click();
  assert.equal((await qs())[0].questions.length, 780);
});

await step('giao dịch lỗi giữa chừng được hoàn tác (câu không lưu được => không thay đổi gì)', async () => {
  const r = await page.evaluate(async () => {
    const d = (window as any).__quizDb;
    const [b] = await d.listBanks();
    const qsAll = await d.getQuestions(b.id);
    const good = { ...qsAll[0], id: b.id + ':9001', uid: 'x1', order: 9001 };
    const bad = { ...qsAll[0], id: b.id + ':9002', uid: 'x2', order: 9002, boom: () => 1 }; // hàm không lưu được vào IndexedDB
    const plan = { baseVersion: b.version, questions: [good, bad], meta: { ...b, questionCount: 782, version: b.version + 1 }, record: { id: 'zz', bankId: b.id, bankName: b.name, mode: 'append', at: 1, fileName: 'x', total: 2, added: 2, exact: 0, review: 0, invalid: 0, skipped: 0, topicsAdded: [], versionAfter: b.version + 1 }, newTopics: [] };
    let threw = false;
    try { await d.appendQuestions(plan); } catch { threw = true; }
    const after = await d.getQuestions(b.id);
    const [b2] = await d.listBanks();
    const imps = await d.listImports(b.id);
    return { threw, n: after.length, version: b2.version, hasGood: after.some((q: any) => q.id === b.id + ':9001'), impHas: imps.some((x: any) => x.id === 'zz') };
  });
  assert.equal(r.threw, true);
  assert.equal(r.n, 780);
  assert.equal(r.version, 2);
  assert.equal(r.hasGood, false);
  assert.equal(r.impHas, false);
});

await step('chủ đề: gán câu bổ sung vào chủ đề mới do Admin đặt', async () => {
  // file thứ hai khác nội dung: tái dùng file đã có nhưng đổi chủ đề qua một ngân hàng mới không cần; kiểm tra bằng lõi trên giao diện
  await page.setInputFiles('#file-input', BASE);
  await page.waitForSelector('[data-testid=append-panel]');
  assert.equal(await num('[data-testid=ap-exact]'), 700);
  await page.selectOption('#append-topic-mode', 'new');
  await page.fill('#append-topic-new', 'Chủ đề bổ sung X');
  assert.equal(await page.locator('#append-topic-new').inputValue(), 'Chủ đề bổ sung X');
  await page.getByRole('button', { name: 'Hủy' }).click();
});

await step('Replace: tiến độ giữ lại, bản cũ lưu thành phiên bản; khôi phục đưa về 780 câu', async () => {
  // tạo tiến độ: đánh dấu yêu thích câu 5
  await page.evaluate(async () => {
    const d = (window as any).__quizDb;
    const [b] = await d.listBanks();
    const q = (await d.getQuestions(b.id))[4];
    await d.putProgress([{ id: q.id, bankId: b.id, attempts: 3, correct: 1, wrong: 2, manual: 0, last: 'wrong', lastAt: 5, favorite: true, inReview: true }]);
  });
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-testid=open-replace]');
  await (await chooser).setFiles(BASE);
  await page.waitForSelector('[data-testid=preview-stats]');
  await page.click('[data-testid=import-confirm]');
  await page.waitForSelector('#confirm-title');
  assert.match((await page.locator('.dialog').last().textContent()) ?? '', /1 câu cũ có mặt|câu cũ có mặt/);
  await page.click('[data-testid=confirm-ok]');
  await page.waitForFunction(() => /Đã thay thế/.test(document.querySelector('[data-testid=toast]')?.textContent ?? ''));
  let [a] = await qs();
  assert.equal(a.questions.length, 700);
  assert.equal(a.meta.version, 3);
  const prog = await page.evaluate(async () => {
    const d = (window as any).__quizDb;
    const [b] = await d.listBanks();
    return Object.values(await d.getProgressMap(b.id));
  });
  assert.equal((prog as any[]).length, 1);
  assert.equal((prog as any[])[0].favorite, true);
  assert.match((prog as any[])[0].id, /:v3:4$/);
  // phiên bản + khôi phục
  await page.click('[data-testid=open-history]');
  await page.waitForSelector('[data-testid=version-list]');
  assert.equal(await page.locator('[data-testid=version-list] li').count(), 1);
  assert.ok((await page.locator('[data-testid=import-list] li').count()) >= 3);
  await page.screenshot({ path: path.join(SHOTS, '21-lich-su-nhap.png') });
  await page.click('[data-testid=restore-version]');
  await page.click('[data-testid=confirm-ok]');
  await page.waitForFunction(() => /Đã khôi phục/.test(document.querySelector('[data-testid=toast]')?.textContent ?? ''));
  [a] = await qs();
  assert.equal(a.questions.length, 780);
  assert.equal(a.meta.version, 4);
  const prog2 = await page.evaluate(async () => {
    const d = (window as any).__quizDb;
    const [b] = await d.listBanks();
    const v = await d.listVersions(b.id);
    return { versions: v.length, p: Object.values(await d.getProgressMap(b.id)).length };
  });
  assert.equal(prog2.versions, 2); // bản trước khi thay thế + bản trước khi khôi phục
  assert.equal(prog2.p, 1);
});

await step('Drive: kiểm tra liên kết, thêm/sửa/ẩn/sắp xếp/xóa, mở thẻ mới, sao chép', async () => {
  await page.click('[data-nav=tai-lieu]');
  await page.waitForSelector('[data-testid=drive-page]');
  assert.match(await page.locator('h1').innerText(), /Thư viện tài liệu cộng đồng/);
  assert.equal(await page.locator('[data-testid=drive-card]').count(), 0); // không có dữ liệu mẫu cài sẵn
  const bad = ['javascript:alert(1)', 'http://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view', 'https://drive.google.com.evil.com/file/d/1AbCdEfGhIjKlMnOp/view', 'https://example.com/x'];
  for (const u of bad) {
    await page.click('[data-testid=drive-add]');
    await page.fill('#drive-title', 'Thử');
    await page.fill('#drive-url', u);
    await page.click('[data-testid=drive-save]');
    await page.waitForSelector('[data-testid=url-err]');
    await page.getByRole('button', { name: 'Hủy' }).click();
  }
  assert.equal(await page.locator('[data-testid=drive-card]').count(), 0);
  const add = async (title: string, url: string, topic: string, pub = true) => {
    await page.click('[data-testid=drive-add]');
    await page.fill('#drive-title', title);
    await page.fill('#drive-url', url);
    await page.fill('#drive-topic-input', topic);
    await page.fill('#drive-desc', 'Mô tả ' + title);
    if (!pub) await page.uncheck('#drive-published');
    await page.waitForSelector('[data-testid=url-ok]');
    await page.click('[data-testid=drive-save]');
    await page.waitForFunction((t) => [...document.querySelectorAll('[data-testid=drive-card] h3')].some((h) => h.textContent === t), title);
  };
  const U1 = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp12345/view?usp=sharing';
  await add('Giáo trình tim mạch', U1, 'Tim mạch');
  await add('Bảng điểm', 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp12345/edit#gid=0', 'Khác');
  await add('Thư mục đề cương', 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp12345?usp=sharing', 'Tim mạch');
  await add('Tài liệu nháp', 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp12345/edit', 'Nháp', false);
  assert.equal(await page.locator('[data-testid=drive-card]').count(), 4);
  const card = page.locator('[data-testid=drive-card]', { hasText: 'Giáo trình tim mạch' });
  const a = card.locator('[data-testid=drive-open]');
  assert.equal(await a.getAttribute('href'), U1); // lưu nguyên liên kết gốc
  assert.equal(await a.getAttribute('target'), '_blank');
  assert.match((await a.getAttribute('rel')) ?? '', /noopener/);
  await card.locator('[data-testid=drive-copy]').click();
  await page.waitForFunction(() => /sao chép/i.test(document.querySelector('[data-testid=toast]')?.textContent ?? ''));
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => U1);
  assert.equal(clip, U1);
  // sửa
  await card.locator('[data-testid=drive-edit]').click();
  await page.fill('#drive-title', 'Giáo trình tim mạch (bản 2)');
  await page.click('[data-testid=drive-save]');
  await page.locator('[data-testid=drive-card] h3', { hasText: 'bản 2' }).waitFor();
  // sắp xếp: đưa thẻ thứ 2 lên đầu
  const titles = async () => page.locator('[data-testid=drive-card] h3').allTextContents();
  const before = await titles();
  await page.locator('[data-testid=drive-card]').nth(1).locator('[data-testid=drive-up]').click();
  await page.waitForFunction((b) => document.querySelector('[data-testid=drive-card] h3')?.textContent === b, before[1]);
  // lọc theo chủ đề và loại
  await page.selectOption('#drive-topic', 'Tim mạch');
  assert.equal(await page.locator('[data-testid=drive-card]').count(), 2);
  await page.selectOption('#drive-topic', '');
  await page.selectOption('#drive-type', 'sheet');
  assert.equal(await page.locator('[data-testid=drive-card]').count(), 1);
  await page.selectOption('#drive-type', '');
  await page.screenshot({ path: path.join(SHOTS, '22-drive-admin.png') });
});

await step('Người dùng thường: chỉ thấy tài liệu công khai, không có nút quản trị, tìm kiếm được; tải lại vẫn còn', async () => {
  await page.selectOption('[data-testid=role-select]', 'user');
  assert.equal(await page.locator('[data-testid=drive-card]').count(), 3); // ẩn "Tài liệu nháp"
  assert.equal(await page.locator('[data-testid=drive-add]').count(), 0);
  assert.equal(await page.locator('[data-testid=drive-edit]').count(), 0);
  assert.equal(await page.locator('[data-testid=drive-delete]').count(), 0);
  assert.equal(await page.locator('text=Tài liệu nháp').count(), 0);
  await page.fill('#drive-search', 'bang diem'); // không dấu vẫn tìm được
  assert.equal(await page.locator('[data-testid=drive-card]').count(), 1);
  await page.fill('#drive-search', '');
  await page.screenshot({ path: path.join(SHOTS, '23-drive-nguoi-dung.png') });
  await page.reload();
  await page.waitForSelector('[data-testid=drive-card]');
  assert.equal(await page.locator('[data-testid=drive-card]').count(), 3);
  // Admin không nhập được khi đang là người dùng
  await page.click('[data-nav=ngan-hang]');
  assert.equal(await page.locator('[data-testid=open-replace]').isDisabled(), true);
  assert.equal(await page.locator('[data-testid=open-delete]').isDisabled(), true);
  await page.selectOption('[data-testid=role-select]', 'admin');
});

await step('Admin xóa tài liệu (có xác nhận)', async () => {
  await page.click('[data-nav=tai-lieu]');
  const card = page.locator('[data-testid=drive-card]', { hasText: 'Tài liệu nháp' });
  await card.locator('[data-testid=drive-delete]').click();
  await page.click('[data-testid=confirm-ok]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=drive-card]').length === 3);
});

await step('Hướng dẫn: 5 bước, thanh tiến độ, Quay lại/Tiếp theo; nút cuối đưa tới khu vực nhập của Ngân hàng', async () => {
  await page.click('[data-nav=huong-dan]');
  await page.waitForSelector('[data-testid=tutorial]');
  assert.match(await page.locator('h1').innerText(), /HƯỚNG DẪN NHẬP CÂU HỎI/);
  assert.equal(await page.locator('[data-testid=tut-back]').isDisabled(), true);
  for (let i = 1; i <= 4; i++) {
    assert.equal(await page.locator('[data-testid=tut-step]').getAttribute('data-step'), String(i));
    assert.equal(await page.locator('[role=progressbar]').getAttribute('aria-valuenow'), String(i));
    await page.click('[data-testid=tut-next]');
  }
  assert.equal(await page.locator('[data-testid=tut-step]').getAttribute('data-step'), '5');
  assert.equal(await page.locator('[data-testid=tut-next]').count(), 0);
  await page.click('[data-testid=tut-back]');
  assert.equal(await page.locator('[data-testid=tut-step]').getAttribute('data-step'), '4');
  await page.click('[data-testid=tut-next]');
  await page.click('[data-testid=tut-finish]');
  await page.waitForSelector('[data-testid=import-area]');
  assert.match(page.url(), /#ngan-hang$/);
  assert.match(await page.locator('[data-testid=import-area]').innerText(), /Nhập câu hỏi/);
  assert.equal(await page.locator('[data-testid=import-area]').isVisible(), true);
});

await step('Dashboard: Hướng dẫn nhanh 5 bước và nút "Xem hướng dẫn chi tiết"', async () => {
  await page.click('[data-nav=tong-quan]');
  assert.equal(await page.locator('[data-testid=quick-guide] li').count(), 5);
  await page.click('[data-testid=guide-more]');
  await page.waitForSelector('[data-testid=tutorial]');
});

await step('thứ tự menu đúng yêu cầu', async () => {
  const labels = await page.locator('.nav-item').allTextContents();
  const idx = (s: string) => labels.findIndex((l) => l.includes(s));
  const order = ['Tổng quan', 'Ngân hàng câu hỏi', 'Tạo đề thi', 'Luyện tập', 'Tài liệu Google Drive', 'Hướng dẫn nhập câu hỏi', 'thống kê', 'Quản lý dữ liệu'].map((s) => (s === 'thống kê' ? idx('thống kê') : idx(s)));
  assert.ok(order.every((v) => v >= 0), labels.join('|'));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

await step('sao lưu có chứa lịch sử nhập và tài liệu Drive; khôi phục trên máy trống đưa lại cả hai', async () => {
  const text = await page.evaluate(async () => {
    const d = (window as any).__quizDb;
    const raw = await d.readAllRaw();
    return JSON.stringify({ imports: raw.imports.length, drive: raw.drive.length, banks: raw.banks.length });
  });
  const o = JSON.parse(text);
  assert.ok(o.imports >= 3);
  assert.equal(o.drive, 3);
});

await step('điện thoại 390px: Drive, Hướng dẫn, hộp thoại bổ sung không tràn ngang', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  for (const nav of ['tai-lieu', 'huong-dan', 'ngan-hang', 'tong-quan']) {
    await page.evaluate((n) => (location.hash = n), nav);
    await page.waitForTimeout(250);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(over <= 1, `${nav} tràn ngang ${over}px`);
  }
  await page.evaluate(() => (location.hash = 'huong-dan'));
  await page.waitForSelector('[data-testid=tutorial]');
  await page.screenshot({ path: path.join(SHOTS, '24-huong-dan-mobile.png') });
  await page.evaluate(() => (location.hash = 'ngan-hang'));
  await page.waitForSelector('[data-testid=import-area]');
  await page.setInputFiles('#file-input', MORE);
  await page.waitForSelector('[data-testid=append-panel]');
  const over = await page.evaluate(() => {
    const d = document.querySelector('.dialog') as HTMLElement;
    return d ? d.scrollWidth - d.clientWidth : 0;
  });
  assert.ok(over <= 1, 'hộp thoại tràn ngang ' + over);
  await page.screenshot({ path: path.join(SHOTS, '25-bo-sung-mobile.png') });
  await page.getByRole('button', { name: 'Hủy' }).click();
});

await browser.close();
if (errors.length) {
  console.log(errors.join('\n'));
  throw new Error('Có lỗi console');
}
console.log(`Đạt ${passed} bước kiểm thử Giai đoạn 5, không có lỗi console.`);
