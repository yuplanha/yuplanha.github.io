// Kiểm thử đầu-cuối trên Chromium thật: mở dist/index.html bằng file:// (giống bấm đúp).
import { chromium, Page } from 'playwright';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';

const root = path.resolve(import.meta.dirname, '../..');
const URL = 'file://' + path.join(root, 'dist/index.html');
const FIX = path.join(root, 'tests/fixtures');
const GEN = path.join(FIX, 'generated');
const SHOTS = process.env.SHOTS_DIR || path.join(root, 'tests/screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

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
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'vi-VN', deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)|ERR_(INTERNET|NAME|CONNECTION|BLOCKED|FAILED|PROXY|TUNNEL)|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text());
});

const text = async (sel: string) => ((await page.locator(sel).first().textContent()) ?? '').trim();
const noOverflow = async (label: string) => {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  assert.ok(o.sw <= o.cw + 1, `${label}: tràn ngang ${o.sw} > ${o.cw}`);
};
const jumpTo = async (n: number) => {
  await page.fill('#jump', String(n));
  await page.click('[data-testid=jump-go]');
  await page.locator(`li[data-stt="${n}"]`).waitFor();
};
const reveal = async (n: number) => {
  const li = page.locator(`li[data-stt="${n}"]`);
  if ((await li.locator('[data-testid=reveal]').count()) === 0) await li.locator('[data-testid=toggle-answer]').click();
  return li;
};

console.log('E2E:', URL);
await page.goto(URL);

await step('mở trang: trạng thái rỗng, điều hướng tiếng Việt', async () => {
  await page.waitForSelector('[data-testid=upload-zone]');
  assert.match(await text('h1'), /Bắt đầu/);
  assert.equal(await page.locator('.nav-item').count(), 11);
  await page.screenshot({ path: path.join(SHOTS, '01-trang-rong.png') });
});

await step('tải file mẫu 700 câu: màn hình xem trước', async () => {
  await page.setInputFiles('#file-input', path.join(FIX, 'mau-700-cau.xlsx'));
  await page.waitForSelector('[data-testid=preview-stats]');
  assert.equal(await text('[data-testid=stat-total]'), '700');
  assert.equal(await text('[data-testid=stat-review]'), '0');
  const topics = await page.locator('[data-testid=preview-topics] .badge').allTextContents();
  assert.equal(topics.length, 8);
  assert.ok(topics.some((t) => t.includes('Hội chứng thiếu máu')));
  assert.match((await page.locator('.dialog-body').textContent()) ?? '', /7 nhóm chính, 1 nhóm nhỏ/);
  assert.match((await page.locator('.dialog-body').textContent()) ?? '', /Không phát hiện lỗi hay cảnh báo nào/);
  const typeText = (await page.locator('.dialog-body .bars').first().textContent()) ?? '';
  for (const t of ['473', '101', '70', '28', '21']) assert.ok(typeText.includes(t), 'thiếu số ' + t);
  await page.screenshot({ path: path.join(SHOTS, '02-xem-truoc.png') });
});

await step('nhập chính thức: toast, chuyển sang trang Ngân hàng, đủ 700 câu', async () => {
  await page.click('[data-testid=import-confirm]');
  await page.waitForSelector('[data-testid=toast]');
  assert.match(await text('[data-testid=toast]'), /700 câu hỏi/);
  await page.waitForSelector('[data-testid=qlist]');
  await page.waitForFunction(() => /700 \/ 700/.test(document.querySelector('[data-testid=result-count]')?.textContent ?? ''));
  assert.equal(await page.locator('[data-testid=qlist] > li').count(), 20);
  assert.equal(await page.locator('[data-testid=review-banner]').count(), 0);
  await page.screenshot({ path: path.join(SHOTS, '03-ngan-hang.png') });
});

await step('7 câu bắt buộc: đúng dạng và đáp án hiển thị đúng sau khi bấm xem', async () => {
  const cases: [number, string, string][] = [
    [1, 'single', 'C'],
    [3, 'multiple', 'A, B, C'],
    [4, 'truefalse', 'A-Đúng; B-Sai; C-Đúng; D-Sai'],
    [171, 'ordering', 'C → B → A → D → E'],
    [308, 'matching', '1-c; 2-d; 3-a; 4-b'],
    [528, 'fill', 'Đêm; gắng sức'],
    [693, 'fill', '3; 6'],
  ];
  for (const [n, type, expected] of cases) {
    await jumpTo(n);
    const li = page.locator(`li[data-stt="${n}"]`);
    assert.equal(await li.getAttribute('data-type'), type, `câu ${n}`);
    assert.equal(await li.locator('[data-testid=reveal]').count(), 0, `câu ${n}: đáp án không được hiện sẵn`);
    await (await reveal(n)).scrollIntoViewIfNeeded();
    const rv = (await li.locator('[data-testid=reveal]').textContent()) ?? '';
    assert.equal(((await li.locator('[data-testid=reveal] .answer').textContent()) ?? '').trim(), expected, `câu ${n}`);
    assert.ok(rv.length > 60, `câu ${n}: có giải thích và trích dẫn`);
  }
  await jumpTo(171);
  await page.screenshot({ path: path.join(SHOTS, '04-cau-171-sap-xep.png') });
  await jumpTo(308);
  await page.screenshot({ path: path.join(SHOTS, '05-cau-308-ghep-cap.png') });
});

await step('đáp án đúng được đánh dấu trên phương án (câu 1 -> C; câu 4 -> Đúng/Sai)', async () => {
  await jumpTo(1);
  assert.equal(await page.locator('li[data-stt="1"] .opts li.correct .opt-label').textContent(), 'C.');
  await jumpTo(4);
  const badges = await page.locator('li[data-stt="4"] .opts li .badge').allTextContents();
  assert.deepEqual(badges.map((b) => b.trim()), ['Đúng', 'Sai', 'Đúng', 'Sai']);
});

await step('tìm kiếm không dấu, lọc dạng, lọc chủ đề, báo "không có kết quả"', async () => {
  await page.fill('#search', 'nhoi mau co tim');
  assert.match(await text('[data-testid=result-count]'), /Hiển thị \d+ \/ 700/);
  const n1 = Number(((await text('[data-testid=result-count]')).match(/Hiển thị (\d+)/) ?? [])[1]);
  assert.ok(n1 > 50, 'tìm không dấu phải khớp có dấu, n=' + n1);
  await page.fill('#search', '');
  await page.selectOption('#f-type', 'fill');
  assert.match(await text('[data-testid=result-count]'), /Hiển thị 7 \/ 700/);
  await page.selectOption('#f-type', '');
  await page.selectOption('#f-topic', 'Suy thận mạn');
  assert.match(await text('[data-testid=result-count]'), /Hiển thị 1 \/ 700/);
  await page.selectOption('#f-topic', '');
  await page.fill('#search', 'zzzkhongtontai');
  assert.match(await page.locator('.empty').textContent() ?? '', /Không có câu hỏi nào khớp/);
  await page.fill('#search', '');
  await page.fill('#jump', '9999');
  await page.click('[data-testid=jump-go]');
  assert.match((await page.locator('.callout.bad').textContent()) ?? '', /Không có câu số 9999/);
});

await step('phân trang', async () => {
  await page.fill('#jump', '');
  await page.selectOption('#f-topic', '');
  await page.waitForSelector('[data-testid=page-next]');
  const before = await page.locator('[data-testid=qlist] > li').first().getAttribute('data-stt');
  await page.click('[data-testid=page-next]');
  const after = await page.locator('[data-testid=qlist] > li').first().getAttribute('data-stt');
  assert.notEqual(before, after);
});

await step('tải lại trang: ngân hàng vẫn còn', async () => {
  await page.reload();
  await page.waitForSelector('[data-testid=qlist]');
  await page.waitForFunction(() => /700 \/ 700/.test(document.querySelector('[data-testid=result-count]')?.textContent ?? ''));
  await page.click('[data-nav=tong-quan]');
  assert.equal(await text('[data-testid=dash-total]'), '700');
  await page.screenshot({ path: path.join(SHOTS, '06-tong-quan.png'), fullPage: true });
});

await step('giao diện tối', async () => {
  await page.emulateMedia({ colorScheme: 'light' });
  const light = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(light, 'rgb(251, 250, 243)');
  await page.click('.theme-btn');
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(21, 27, 13)');
  await page.waitForTimeout(400); // chờ hiệu ứng chuyển màu kết thúc
  await page.screenshot({ path: path.join(SHOTS, '07-giao-dien-toi.png') });
  await page.reload(); // lưu lựa chọn
  await page.waitForSelector('.theme-btn');
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
  await page.click('.theme-btn');
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'light');
});

await step('nhập file thứ hai (đổi tên cột/sheet) mà không sửa code; có câu cần kiểm tra', async () => {
  await page.setInputFiles('#file-input', path.join(GEN, 'ngan-hang-thu-2.xlsx'));
  await page.waitForSelector('[data-testid=preview-stats]');
  assert.equal(await text('[data-testid=stat-total]'), '6');
  assert.equal(await text('[data-testid=stat-review]'), '1');
  const body = (await page.locator('.dialog-body').textContent()) ?? '';
  assert.match(body, /Sheet: Bài tập/);
  assert.match(body, /Nhóm/); // cột chủ đề được nhận diện
  assert.match(body, /Dược lý · 2/);
  assert.match(body, /Sinh lý · 4/);
  assert.match(body, /Cảnh báo/);
  await page.fill('#bank-name', 'Bộ thử nghiệm 2');
  await page.screenshot({ path: path.join(SHOTS, '08-xem-truoc-file-2.png') });
  await page.click('[data-testid=import-confirm]');
  await page.waitForSelector('[data-testid=toast]');
  await page.waitForSelector('[data-testid=review-banner]');
  assert.match(await text('[data-testid=review-banner]'), /1 câu cần kiểm tra/);
  assert.match(await text('[data-testid=result-count]'), /6 \/ 6/);
  const sel = await page.locator('#bank-select option').allTextContents();
  assert.equal(sel.length, 2);
});

await step('ngân hàng hai: các dạng + câu không nhận diện được hiển thị nội dung gốc', async () => {
  await jumpTo(6);
  const li = await reveal(6);
  assert.equal(await li.getAttribute('data-type'), 'unknown');
  assert.match((await li.textContent()) ?? '', /đáp án lạ không theo mẫu/);
  assert.match((await li.textContent()) ?? '', /Chưa nhận diện được dạng câu hỏi/);
  await jumpTo(5);
  assert.equal(await page.locator('li[data-stt="5"]').getAttribute('data-type'), 'fill');
  await page.selectOption('#f-status', 'review');
  assert.match(await text('[data-testid=result-count]'), /1 \/ 6/);
  await page.selectOption('#f-status', 'all');
});

await step('quản lý nhóm: đổi tên và gộp', async () => {
  await page.click('[data-testid=open-topics]');
  await page.fill('#topic-name-0', 'Gộp chung');
  await page.fill('#topic-name-1', 'Gộp chung');
  await page.click('[data-testid=topics-save]');
  await page.waitForFunction(() => /Gộp chung \(6\)/.test(document.querySelector('#f-topic')?.textContent ?? ''));
  const opts = await page.locator('#f-topic option').allTextContents();
  assert.ok(opts.some((o) => /Gộp chung \(6\)/.test(o)), opts.join('|'));
  await page.click('[data-testid=open-topics]');
  await page.getByRole('button', { name: 'Khôi phục tự động' }).click();
  await page.waitForFunction(() => /Dược lý \(2\)/.test(document.querySelector('#f-topic')?.textContent ?? ''));
  const opts2 = await page.locator('#f-topic option').allTextContents();
  assert.ok(opts2.some((o) => /Dược lý \(2\)/.test(o)), opts2.join('|'));
});

await step('thay thế ngân hàng: có cảnh báo trước khi xóa dữ liệu liên quan', async () => {
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-testid=open-replace]');
  await (await chooser).setFiles(path.join(FIX, 'mau-700-cau.xlsx'));
  await page.waitForSelector('[data-testid=preview-stats]');
  assert.match((await page.locator('input[name=mode]:checked + span').textContent()) ?? '', /^Thay thế một ngân hàng đã có bằng file này/);
  assert.match(await page.locator('#replace-target option:checked').textContent() ?? '', /Bộ thử nghiệm 2/);
  await page.click('[data-testid=import-confirm]');
  await page.waitForSelector('#confirm-title');
  assert.match((await page.locator('.dialog').last().textContent()) ?? '', /lưu thành một phiên bản/);
  await page.click('[data-testid=confirm-ok]');
  await page.waitForSelector('[data-testid=toast]');
  await page.waitForFunction(() => /700 \/ 700/.test(document.querySelector('[data-testid=result-count]')?.textContent ?? ''));
  assert.equal(await page.locator('#bank-select option').count(), 2); // vẫn 2 ngân hàng, không tạo thêm
});

await step('xóa ngân hàng: có xác nhận', async () => {
  await page.click('[data-testid=open-delete]');
  await page.waitForSelector('#confirm-title');
  await page.click('[data-testid=confirm-ok]');
  await page.waitForFunction(() => /Đã xóa/.test(document.querySelector('[data-testid=toast]')?.textContent ?? ''));
  // còn lại 1 ngân hàng, chọn tự động
  await page.waitForFunction(() => document.querySelector('#bank-select') === null);
});

await step('lỗi file: không phải Excel, .xls cũ, đều có hướng dẫn xử lý', async () => {
  await page.click('[data-nav=tong-quan]');
  await page.setInputFiles('#file-input', path.join(GEN, 'khong-phai-excel.xlsx'));
  await page.waitForSelector('[data-testid=import-error]');
  assert.match(await text('[data-testid=import-error]'), /Không đọc được file/);
  await page.getByRole('button', { name: 'Đã hiểu' }).click();
  await page.setInputFiles('#file-input', path.join(GEN, 'cu.xls'));
  await page.waitForSelector('[data-testid=import-error]');
  assert.match(await text('[data-testid=import-error]'), /\.xls cũ[\s\S]*Save As|\.xls cũ[\s\S]*Lưu thành/);
  await page.screenshot({ path: path.join(SHOTS, '09-loi-file.png') });
  await page.getByRole('button', { name: 'Đã hiểu' }).click();
});

await step('file không có tiêu đề chuẩn: ánh xạ cột thủ công rồi phân tích', async () => {
  await page.setInputFiles('#file-input', path.join(GEN, 'khong-tieu-de.xlsx'));
  await page.waitForSelector('[data-testid=mapping-editor]');
  assert.match((await page.locator('[data-testid=mapping-editor]').textContent()) ?? '', /Chưa nhận diện được cấu trúc file/);
  assert.equal(await page.locator('[data-testid=import-confirm]').isDisabled(), true);
  await page.selectOption('#map-question', '0');
  await page.selectOption('#map-options', '1');
  await page.selectOption('#map-answer', '2');
  await page.click('[data-testid=apply-mapping]');
  await page.waitForSelector('[data-testid=preview-stats]');
  assert.equal(await text('[data-testid=stat-total]'), '1');
  await page.getByRole('button', { name: 'Hủy' }).click();
});

await step('điện thoại 390px: không tràn ngang, menu mở được', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await page.waitForSelector('.topbar');
  await noOverflow('tổng quan');
  await page.screenshot({ path: path.join(SHOTS, '10-dien-thoai-tong-quan.png') });
  await page.click('.menu-btn');
  await page.click('[data-nav=ngan-hang]');
  await page.waitForSelector('[data-testid=qlist]');
  await noOverflow('ngân hàng');
  await jumpTo(171);
  await (await reveal(171)).scrollIntoViewIfNeeded();
  await noOverflow('câu 171');
  await page.screenshot({ path: path.join(SHOTS, '11-dien-thoai-ngan-hang.png') });
  await jumpTo(308);
  await noOverflow('câu 308');
  await page.click('[data-nav=tong-quan]').catch(async () => {
    await page.click('.menu-btn');
    await page.click('[data-nav=tong-quan]');
  });
  await page.setInputFiles('#file-input', path.join(FIX, 'mau-700-cau.xlsx'));
  await page.waitForSelector('[data-testid=preview-stats]');
  await noOverflow('hộp thoại xem trước');
  await page.screenshot({ path: path.join(SHOTS, '12-dien-thoai-xem-truoc.png') });
});

assert.deepEqual(errors, [], 'có lỗi console: ' + errors.join('\n'));
console.log(`\nĐạt ${passed} bước kiểm thử đầu-cuối, không có lỗi console.`);
await browser.close();
