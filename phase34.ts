// Kiểm thử đầu-cuối Giai đoạn 3 và 4 trên Chromium thật (mở dist/index.html bằng file://).
import { chromium, Page } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readXlsx } from '../../src/core/xlsx';
import { analyzeWorkbook } from '../../src/core/importer';
import type { ParsedQuestion } from '../../src/core/types';

const root = path.resolve(import.meta.dirname, '../..');
const URL = 'file://' + path.join(root, 'dist/index.html');
const FIX = path.join(root, 'tests/fixtures');
const SHOTS = process.env.SHOTS_DIR || path.join(root, 'tests/screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const wb = await readXlsx(new Uint8Array(fs.readFileSync(path.join(FIX, 'mau-700-cau.xlsx'))));
const Q: ParsedQuestion[] = analyzeWorkbook(wb).result!.questions;
const byText = new Map<string, ParsedQuestion[]>();
for (const q of Q) byText.set(q.text, [...(byText.get(q.text) ?? []), q]);
const byStt = (n: number) => Q.find((q) => q.stt === n)!;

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
const page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)|ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text());
});

const text = async (sel: string) => ((await page.locator(sel).first().textContent()) ?? '').trim();
const goto = async (nav: string) => {
  await page.evaluate((n) => (location.hash = n), nav);
  await page.waitForTimeout(100);
};
const noOverflow = async (label: string) => {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  assert.ok(o.sw <= o.cw + 1, `${label}: tràn ngang ${o.sw} > ${o.cw}`);
};
const toast = (re: RegExp) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('[data-testid=toast]')?.textContent ?? ''), re.source);

/** Tìm câu hỏi trong dữ liệu gốc từ nội dung đang hiển thị. */
async function currentQuestion(): Promise<ParsedQuestion> {
  const t = (await page.locator('[data-testid=qtext]').textContent()) ?? '';
  const c = byText.get(t);
  assert.ok(c, 'không tìm thấy câu hỏi theo nội dung: ' + t.slice(0, 60));
  if (c.length === 1) return c[0];
  const first = ((await page.locator('.qcard .opt-text').first().textContent()) ?? '').trim();
  return c.find((q) => q.optionsRaw.includes(first)) ?? c[0];
}

/** Trả lời câu đang hiển thị qua giao diện. right=false: cố ý trả lời sai. */
async function answer(q: ParsedQuestion, right: boolean) {
  const p = q.parsed;
  const card = page.locator('.qcard');
  switch (p.type) {
    case 'single': {
      const k = right ? p.correct : p.options.find((o) => o.key !== p.correct)!.key;
      await card.locator(`input[data-key="${k}"]`).check();
      break;
    }
    case 'multiple': {
      const keys = right ? p.correct : p.correct.slice(0, 1);
      for (const k of keys) await card.locator(`input[data-key="${k}"]`).check();
      break;
    }
    case 'truefalse': {
      for (const s of p.statements) {
        const v = right || s.key !== p.statements[0].key ? p.correct[s.key] : !p.correct[s.key];
        await card.locator(`label.seg-radio:has(input[data-key="${s.key}"][data-val="${v}"])`).click();
      }
      break;
    }
    case 'matching': {
      for (const l of p.left) {
        let v = p.correct[l.key];
        if (!right && l.key === p.left[0].key) v = p.right.find((r) => r.key !== v)!.key;
        await card.locator(`select[data-key="${l.key}"]`).selectOption(v);
      }
      break;
    }
    case 'ordering': {
      const target = right ? p.correct : [p.correct[1], p.correct[0], ...p.correct.slice(2)];
      for (let i = 0; i < target.length; i++) {
        let cur = await card.locator('.order-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-key')!));
        let j = cur.indexOf(target[i]);
        while (j > i) {
          await card.locator(`.order-item[data-key="${target[i]}"] [data-act=up]`).click();
          j--;
        }
      }
      // thứ tự ban đầu đã đúng ý muốn: xác nhận giữ nguyên
      if (await card.locator('[data-act=keep]').count()) await card.locator('[data-act=keep]').click();
      break;
    }
    case 'fill': {
      for (let i = 0; i < p.correct.length; i++) await card.locator(`input[data-blank="${i}"]`).fill(right || i > 0 ? p.correct[i] : p.correct[i] + ' sai');
      break;
    }
    default:
      await card.locator('textarea').fill('ý kiến của tôi');
  }
}

async function build(opts: {
  mode?: 'practice' | 'exam';
  scope?: string;
  topics?: string[];
  from?: number;
  to?: number;
  count?: number | 'custom';
  custom?: number;
  type?: string;
  timed?: boolean;
  minutes?: number;
  instant?: boolean;
  ungradable?: boolean;
  shuffleOptions?: boolean;
}) {
  await goto(opts.mode === 'practice' ? 'luyen-tap' : 'tao-de');
  await page.waitForSelector('[data-testid=exam-summary]');
  if (opts.scope) {
    await page.locator(`input[data-scope=${opts.scope}]`).check();
    for (const t of opts.topics ?? []) await page.locator(`label.chip-check:has(input[data-topic="${t}"])`).click();
    if (opts.from !== undefined) await page.fill('#range-from', String(opts.from));
    if (opts.to !== undefined) await page.fill('#range-to', String(opts.to));
  }
  if (opts.ungradable) await page.locator('#opt-ungradable').check();
  if (opts.type) await page.selectOption('#exam-type', opts.type);
  if (opts.count === 'custom') {
    await page.click('[data-count=custom]');
    await page.fill('#count-custom', String(opts.custom));
  } else if (opts.count) await page.click(`[data-count="${opts.count}"]`);
  if (opts.shuffleOptions !== undefined) await page.locator('#opt-shuffle-o').setChecked(opts.shuffleOptions);
  if (opts.timed !== undefined && (opts.mode ?? 'exam') === 'exam') await page.locator('#opt-timed').setChecked(opts.timed);
  if (opts.minutes) await page.fill('#opt-minutes', String(opts.minutes));
  if (opts.instant !== undefined && opts.mode === 'practice') await page.locator('#opt-instant').setChecked(opts.instant);
}
const start = async () => {
  await page.click('[data-testid=start-exam]');
  await page.waitForSelector('[data-testid=runner]');
  await page.waitForSelector('[data-testid=qtext]');
};
const total = async () => Number(await text('[data-testid=count-done] strong')) + Number(await text('[data-testid=count-todo] strong'));
const submit = async () => {
  await page.click('[data-testid=submit-open]');
  await page.click('[data-testid=confirm-ok]');
  await page.waitForSelector('[data-testid=result]');
};


console.log('E2E Giai đoạn 3-4:', URL);
await page.goto(URL);
const TMP = process.env.TMP_DIR || path.join(root, 'tests/screenshots');
const qCount = (sel: string) => page.locator(sel).count();
const num = async (sel: string) => Number((await text(sel)).replace(/\D/g, ''));
const answerAll = async (right: (i: number) => boolean, n: number, onEach?: (i: number) => Promise<void>) => {
  for (let i = 0; i < n; i++) {
    const q = await currentQuestion();
    await answer(q, right(i));
    if (onEach) await onEach(i);
    if (i < n - 1) await page.click('[data-testid=next]');
  }
};

await step('chuẩn bị: nhập 700 câu, luyện tập 10 câu đầu (4 sai, 6 đúng), yêu thích 2 câu đã làm đúng', async () => {
  await page.setInputFiles('#file-input', path.join(FIX, 'mau-700-cau.xlsx'));
  await page.waitForSelector('[data-testid=preview-stats]');
  await page.click('[data-testid=import-confirm]');
  await page.waitForSelector('[data-testid=qlist]');
  await build({ mode: 'practice', scope: 'range', from: 1, to: 10, count: 10 });
  await page.locator('#opt-shuffle-q').setChecked(false);
  await start();
  await answerAll((i) => i >= 4, 10, async (i) => {
    if (i === 5 || i === 6) await page.click('[data-testid=fav]');
  });
  await submit();
  assert.equal(await text('[data-testid=r-wrong]'), '4');
  assert.equal(await text('[data-testid=r-correct]'), '6');
});

await step('Tổng quan: ô ôn tập cá nhân hiện đúng số câu yêu thích, câu sai, chưa làm', async () => {
  await goto('tong-quan');
  await page.waitForSelector('[data-testid=personal-links]');
  assert.equal(await text('[data-testid=ql-fav] strong'), '2');
  assert.equal(await text('[data-testid=ql-wrong] strong'), '4');
  assert.equal(await text('[data-testid=ql-unseen] strong'), '690');
  assert.equal(await text('[data-testid=dash-review]'), '4');
  assert.equal(await page.locator('.soon').count(), 0, 'không còn mục "Sắp có"');
  await page.click('[data-testid=ql-fav]');
  await page.waitForSelector('[data-testid=list-favorite]');
});

await step('trang Câu hỏi yêu thích: danh sách, tìm kiếm, bỏ yêu thích, luyện tập từ danh sách', async () => {
  assert.equal(await text('[data-testid=list-count]'), '2');
  assert.equal(await qCount('[data-testid=plist] > li'), 2);
  const sttList = await page.locator('[data-testid=plist] > li').evaluateAll((els) => els.map((e) => e.getAttribute('data-stt')));
  assert.deepEqual(sttList, ['6', '7'], 'các câu STT 6 và 7 (thứ 6, 7 của đề không xáo)');
  // tìm kiếm
  await page.fill('input[type=search]', 'zzzkhongco');
  assert.ok(await page.getByText('Không có câu nào khớp bộ lọc').isVisible());
  await page.fill('input[type=search]', '');
  // mở câu, xem đáp án, bỏ yêu thích
  await page.locator('[data-testid=plist] > li').first().locator('.qhead').click();
  await page.locator('[data-testid=toggle-answer]').click();
  assert.ok(await page.locator('[data-testid=reveal]').isVisible());
  await page.locator('[data-testid=bank-fav]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid=list-count]')?.textContent === '1');
  assert.equal(await qCount('[data-testid=plist] > li'), 1);
  await page.screenshot({ path: path.join(SHOTS, 'p3-01-yeu-thich.png'), fullPage: true });
  // luyện tập từ danh sách
  await page.click('[data-testid=list-practice]');
  await page.waitForSelector('[data-testid=runner]');
  assert.equal(await total(), 1);
  const q = await currentQuestion();
  assert.equal(q.stt, 7);
  await answer(q, true);
  await submit();
  assert.equal(await text('[data-testid=r-correct]'), '1');
  await goto('yeu-thich');
  assert.equal(await text('[data-testid=list-count]'), '1', 'vẫn còn 1 câu yêu thích sau khi làm');
});

await step('trang Câu hỏi đã làm sai: gom đúng 4 câu sai, bỏ khỏi danh sách, tạo đề từ danh sách', async () => {
  await goto('da-sai');
  await page.waitForSelector('[data-testid=list-wrong]');
  assert.equal(await text('[data-testid=list-count]'), '4');
  const stts = await page.locator('[data-testid=plist] > li').evaluateAll((els) => els.map((e) => e.getAttribute('data-stt')));
  assert.deepEqual(stts, ['1', '2', '3', '4']);
  assert.match(await text('[data-testid=plist] > li'), /Sai 1\/1 lượt/);
  await page.selectOption('select[aria-label="Sắp xếp"]', 'stt');
  // bỏ câu STT 1 khỏi danh sách
  await page.locator('[data-testid=plist] > li').first().locator('.qhead').click();
  await page.locator('[data-testid=dismiss-wrong]').click();
  await toast(/Đã bỏ câu này khỏi danh sách cần ôn/);
  assert.equal(await text('[data-testid=list-count]'), '3');
  await page.screenshot({ path: path.join(SHOTS, 'p3-02-da-sai.png'), fullPage: true });
  // tạo đề thi từ danh sách -> Builder đặt sẵn phạm vi
  await page.click('[data-testid=list-build]');
  await page.waitForSelector('[data-testid=exam-summary]');
  assert.equal(await page.locator('input[data-scope=wrong]').isChecked(), true);
  assert.equal(await text('[data-testid=pool-size]'), '3');
  assert.equal(await text('[data-testid=final-count]'), '3');
  // đi từ menu thì không còn đặt sẵn
  await goto('da-sai');
  await goto('tao-de');
  assert.equal(await page.locator('input[data-scope=all]').isChecked(), true, 'phạm vi đặt sẵn chỉ dùng một lần');
  // luyện tập 3 câu và làm đúng cả 3
  await goto('da-sai');
  await page.click('[data-testid=list-practice]');
  await page.waitForSelector('[data-testid=runner]');
  assert.equal(await total(), 3);
  await answerAll(() => true, 3);
  await submit();
  assert.equal(await text('[data-testid=r-correct]'), '3');
  await goto('da-sai');
  assert.ok(await page.getByText('Không có câu nào cần ôn').isVisible(), 'làm đúng hết thì danh sách trống');
  assert.equal(await text('[data-testid=dash-review]').catch(() => '0'), '0');
});

await step('trang Thống kê: số liệu khớp với những gì đã làm, biểu đồ, nhóm cần ôn', async () => {
  await goto('thong-ke');
  await page.waitForSelector('[data-testid=stats-cards]');
  assert.equal(await text('[data-testid=st-attempts]'), '3');
  assert.equal(await text('[data-testid=st-avg]'), '8.7');
  assert.equal(await text('[data-testid=st-acc]'), '71%');
  assert.equal(await text('[data-testid=st-streak]'), '1');
  const seg = async (k: string) => Number(await text(`[data-seg=${k}] strong`));
  assert.equal(await seg('mastered'), 9);
  assert.equal(await seg('wrong'), 0);
  assert.equal(await seg('other'), 1);
  assert.equal(await seg('unseen'), 690);
  // đường biểu đồ có 3 điểm; cột 14 ngày; hôm nay 14 câu
  assert.equal(await qCount('[data-testid=line-chart] circle.dot'), 3);
  assert.equal(await qCount('[data-testid=column-chart] .col'), 14);
  const lastTip = await page.locator('[data-testid=column-chart] .col').last().getAttribute('data-tip');
  assert.match(lastTip!, /14 câu \(10 đúng\)/);
  // rê chuột hiện chú thích
  const box = (await page.locator('[data-testid=line-chart] svg').boundingBox())!;
  await page.mouse.move(box.x + box.width - 20, box.y + 100);
  await page.waitForSelector('.line-chart .tip');
  assert.match(await text('.line-chart .tip'), /Luyện tập · 100% \(10\.0\/10, 3 câu\)/);
  // bảng thay thế
  await page.locator('.data-table summary').first().click();
  assert.equal(await page.locator('.data-table').first().locator('tbody tr').count(), 3);
  // nhóm nội dung
  assert.ok((await qCount('[data-testid=topic-acc] li')) >= 5);
  assert.ok(await page.locator('[data-testid=weak-panel]').isVisible());
  await page.screenshot({ path: path.join(SHOTS, 'p3-03-thong-ke.png'), fullPage: true });
  // đổi cách sắp xếp không lỗi
  await page.getByRole('button', { name: 'Nhiều câu nhất' }).click();
  await page.getByRole('button', { name: 'Yếu nhất trước' }).click();
  // luyện nhóm yếu -> Builder luyện tập, đã chọn sẵn chủ đề
  await page.locator('[data-testid=weak-panel] .link').first().click();
  await page.waitForSelector('[data-testid=exam-summary]');
  assert.equal(await page.locator('input[data-scope=topics]').isChecked(), true);
  assert.equal(await qCount('label.chip-check input:checked'), 1);
});

await step('Lịch sử bài làm: 3 bài, làm lại đề cũ tạo bài mới cùng số câu', async () => {
  await goto('thong-ke');
  await page.click('[data-tab=lich-su]');
  assert.equal(await qCount('[data-testid=history-list] > li'), 3);
  // bài cũ nhất là bài 10 câu; hiển thị theo thứ tự mới nhất trước
  await page.locator('[data-testid=history-list] > li').last().locator('[data-act=redo]').click();
  await page.waitForSelector('[data-testid=runner]');
  assert.equal(await total(), 10);
  await submit(); // nộp trắng
  assert.equal(await text('[data-testid=r-blank]'), '10');
  await goto('thong-ke');
  assert.equal(await text('[data-testid=st-attempts]'), '4');
  // bài nộp trắng không làm tụt điểm trung bình vì không có câu nào được chấm trả lời... nhưng vẫn là bài đã nộp
});

await step('thiết lập đề gần nhất được ghi nhớ nhưng phạm vi thì không', async () => {
  await goto('luyen-tap');
  await page.waitForSelector('[data-testid=exam-summary]');
  assert.equal(await text('[data-testid=final-count]'), '10');
  assert.equal(await page.locator('input[data-scope=all]').isChecked(), true);
  assert.equal(await page.locator('#opt-shuffle-q').isChecked(), false);
});

let backupPath = '';
let before = { attempts: 0, progress: 0 };
await step('Quản lý dữ liệu: số liệu, tải bản sao lưu, nội dung file đúng nguyên văn Excel', async () => {
  await goto('du-lieu');
  await page.waitForSelector('[data-testid=data-page]');
  await page.waitForFunction(() => document.querySelector('[data-testid=cnt-attempts]')?.textContent !== '…');
  before = { attempts: await num('[data-testid=cnt-attempts]'), progress: await num('[data-testid=cnt-progress]') };
  assert.equal(before.attempts, 4);
  assert.equal(before.progress, 10);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid=export-btn]')]);
  assert.match(dl.suggestedFilename(), /^on-thi-trac-nghiem-sao-luu-\d{4}-\d{2}-\d{2}\.json$/);
  backupPath = path.join(TMP, 'sao-luu.json');
  await dl.saveAs(backupPath);
  await page.waitForSelector('[data-testid=data-notice]');
  assert.match(await text('[data-testid=data-notice]'), /1 ngân hàng, 700 câu hỏi, 4 bài làm, 10 bản ghi tiến độ/);
  const f = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
  assert.equal(f.app, 'on-thi-trac-nghiem');
  assert.equal(f.banks.length, 1);
  assert.equal(f.banks[0].questions.length, 700);
  for (const q of f.banks[0].questions) {
    const o = Q[q.order];
    assert.equal(q.text, o.text);
    assert.equal(q.answerRaw, o.answerRaw);
    assert.equal(q.optionsRaw, o.optionsRaw);
    assert.equal(q.explanation, o.explanation);
  }
  assert.ok(f.settings.lastConfig?.practice?.count === 10, 'có kèm thiết lập đề gần nhất');
  await page.screenshot({ path: path.join(SHOTS, 'p4-01-du-lieu.png'), fullPage: true });
});

await step('xóa lịch sử làm bài: xác nhận, giữ nguyên tiến độ đúng/sai', async () => {
  await page.click('[data-testid=clear-attempts]');
  assert.match(await text('[role=dialog]'), /Xóa lịch sử làm bài/);
  await page.getByRole('button', { name: 'Hủy' }).click();
  assert.equal(await num('[data-testid=cnt-attempts]'), 4, 'hủy thì không mất gì');
  await page.click('[data-testid=clear-attempts]');
  await page.click('[data-testid=confirm-ok]');
  await toast(/Đã xóa 4 bài làm/);
  await page.waitForFunction(() => document.querySelector('[data-testid=cnt-attempts]')?.textContent === '0');
  assert.equal(await num('[data-testid=cnt-progress]'), 10);
  await goto('thong-ke');
  assert.equal(await text('[data-testid=st-attempts]'), '0');
  assert.equal(await text('[data-testid=st-acc]'), '71%', 'tiến độ vẫn còn');
});

await step('đặt lại tiến độ: giữ yêu thích, mọi câu khác về "chưa làm"', async () => {
  await goto('du-lieu');
  await page.click('[data-testid=clear-progress]');
  assert.ok(await page.locator('#keep-favs').isChecked());
  await page.click('[data-testid=confirm-ok]');
  await toast(/Đã đặt lại tiến độ của 10 câu hỏi/);
  await page.waitForFunction(() => document.querySelector('[data-testid=cnt-progress]')?.textContent === '1');
  await goto('tong-quan');
  await page.waitForSelector('[data-testid=personal-links]');
  assert.equal(await text('[data-testid=ql-fav] strong'), '1');
  assert.equal(await text('[data-testid=ql-wrong] strong'), '0');
  assert.equal(await text('[data-testid=ql-unseen] strong'), '700');
  assert.equal(await text('[data-testid=dash-acc]'), '—');
});

await step('khôi phục (gộp): bản xem trước, lịch sử, tiến độ, câu đã bỏ khỏi danh sách sai đều trở lại', async () => {
  await goto('du-lieu');
  await page.setInputFiles('#backup-input', backupPath);
  await page.waitForSelector('[data-testid=restore-plan]');
  const row = await text('[data-testid=restore-plan] tbody tr');
  assert.match(row, /Bổ sung lịch sử và tiến độ/);
  assert.equal(await page.locator('input[data-mode=merge]').isChecked(), true);
  assert.equal(await page.locator('[data-testid=replace-warn]').count(), 0);
  await page.screenshot({ path: path.join(SHOTS, 'p4-02-khoi-phuc.png') });
  await page.click('[data-testid=restore-confirm]');
  await toast(/Đã khôi phục/);
  await page.waitForFunction(() => document.querySelector('[data-testid=cnt-attempts]')?.textContent === '4');
  assert.equal(await num('[data-testid=cnt-progress]'), 10);
  await goto('thong-ke');
  assert.equal(await text('[data-testid=st-attempts]'), '4');
  const seg = async (k: string) => Number(await text(`[data-seg=${k}] strong`));
  assert.equal(await seg('mastered'), 9);
  assert.equal(await seg('wrong'), 0, 'câu đã bỏ khỏi danh sách sai không hiện lại');
  assert.equal(await seg('other'), 1);
  assert.equal(await seg('unseen'), 690);
  // chạy lại lần nữa không nhân đôi bài làm
  await goto('du-lieu');
  await page.setInputFiles('#backup-input', backupPath);
  await page.waitForSelector('[data-testid=restore-plan]');
  await page.click('[data-testid=restore-confirm]');
  await toast(/Đã khôi phục/);
  await page.waitForTimeout(200);
  assert.equal(await num('[data-testid=cnt-attempts]'), 4);
  assert.equal(await num('[data-testid=cnt-progress]'), 10);
});

await step('file không hợp lệ bị từ chối rõ ràng, dữ liệu không đổi', async () => {
  const bad1 = path.join(TMP, 'hong.json');
  fs.writeFileSync(bad1, '{"khong": "dung"}');
  await page.setInputFiles('#backup-input', bad1);
  await page.waitForSelector('[data-testid=data-notice]');
  assert.match(await text('[data-testid=data-notice]'), /không phải bản sao lưu/);
  assert.equal(await qCount('[data-testid=restore-plan]'), 0);
  const bad2 = path.join(FIX, 'mau-700-cau.xlsx');
  await page.setInputFiles('#backup-input', bad2);
  await page.waitForFunction(() => /không phải là bản sao lưu hợp lệ/.test(document.querySelector('[data-testid=data-notice]')?.textContent ?? ''));
  assert.equal(await num('[data-testid=cnt-attempts]'), 4);
});

await step('khôi phục (thay thế toàn bộ): cảnh báo số liệu sẽ mất, kết quả giống bản sao lưu', async () => {
  // tạo thêm một bài để thấy việc thay thế xóa nó
  await build({ mode: 'practice', scope: 'range', from: 20, to: 22, count: 'custom', custom: 2 });
  await start();
  await submit();
  await goto('du-lieu');
  await page.waitForFunction(() => document.querySelector('[data-testid=cnt-attempts]')?.textContent === '5');
  await page.setInputFiles('#backup-input', backupPath);
  await page.waitForSelector('[data-testid=restore-plan]');
  await page.locator('input[data-mode=replace]').check();
  assert.match(await text('[data-testid=replace-warn]'), /1 ngân hàng, 700 câu hỏi, 5 bài làm/);
  assert.match(await text('[data-testid=restore-plan] tbody tr'), /Thêm mới/);
  await page.click('[data-testid=restore-confirm]');
  await toast(/Đã khôi phục/);
  await page.waitForFunction(() => document.querySelector('[data-testid=cnt-attempts]')?.textContent === '4');
  assert.equal(await num('[data-testid=cnt-progress]'), 10);
});

await step('xóa toàn bộ dữ liệu: phải gõ XÓA; sau khi tải lại vẫn trống; khôi phục từ sao lưu đưa mọi thứ trở lại', async () => {
  await page.click('[data-testid=wipe-all]');
  assert.equal(await page.locator('[data-testid=confirm-ok]').isDisabled(), true);
  await page.fill('#wipe-confirm', 'xoa');
  assert.equal(await page.locator('[data-testid=confirm-ok]').isDisabled(), true);
  await page.fill('#wipe-confirm', 'XÓA');
  await page.click('[data-testid=confirm-ok]');
  await toast(/Đã xóa toàn bộ dữ liệu/);
  await page.waitForFunction(() => document.querySelector('[data-testid=cnt-attempts]')?.textContent === '0');
  assert.equal(await num('[data-testid=cnt-progress]'), 0);
  await page.reload();
  await page.waitForSelector('[data-testid=data-page]');
  await page.waitForFunction(() => document.querySelector('[data-testid=data-counts] .stat-num')?.textContent === '0');
  // các trang cá nhân không lỗi khi chưa có ngân hàng
  for (const p of ['yeu-thich', 'da-sai', 'thong-ke', 'tong-quan']) {
    await goto(p);
    await page.waitForTimeout(150);
    assert.ok(await page.getByText(/Chưa có ngân hàng câu hỏi|Nhập ngân hàng|Kéo/i).first().isVisible().catch(() => true));
  }
  await goto('du-lieu');
  await page.setInputFiles('#backup-input', backupPath);
  await page.waitForSelector('[data-testid=restore-plan]');
  assert.match(await text('[data-testid=restore-plan] tbody tr'), /Thêm mới/);
  await page.click('[data-testid=restore-confirm]');
  await toast(/Đã khôi phục/);
  await page.waitForFunction(() => document.querySelector('[data-testid=cnt-attempts]')?.textContent === '4');
  assert.equal(await num('[data-testid=data-counts] .stat-num'), 1);
  await goto('ngan-hang');
  await page.waitForSelector('[data-testid=qlist]');
  await goto('thong-ke');
  assert.equal(await text('[data-testid=st-attempts]'), '4');
  await goto('luyen-tap');
  assert.equal(await text('[data-testid=final-count]'), '10', 'thiết lập đề gần nhất cũng được khôi phục');
});

await step('giao diện điện thoại và chế độ tối: không tràn ngang ở các trang mới', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  for (const p of ['yeu-thich', 'da-sai', 'thong-ke', 'du-lieu', 'tong-quan']) {
    await goto(p);
    await page.waitForTimeout(250);
    await noOverflow(p);
  }
  await goto('thong-ke');
  await page.waitForSelector('[data-testid=line-chart] svg');
  await noOverflow('thong-ke');
  await page.screenshot({ path: path.join(SHOTS, 'p3-04-thong-ke-mobile.png'), fullPage: true });
  await goto('du-lieu');
  await page.screenshot({ path: path.join(SHOTS, 'p4-03-du-lieu-mobile.png'), fullPage: true });
  await page.emulateMedia({ colorScheme: 'dark' });
  await goto('thong-ke');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(SHOTS, 'p3-05-thong-ke-toi.png'), fullPage: true });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1280, height: 900 });
});

assert.deepEqual(errors, [], 'không có lỗi console/trang');
await browser.close();
console.log(`Đạt ${passed} bước kiểm thử Giai đoạn 3-4, không có lỗi console.`);
