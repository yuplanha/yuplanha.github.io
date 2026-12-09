// Kiểm thử đầu-cuối Giai đoạn 2 trên Chromium thật (mở dist/index.html bằng file://).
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
  if ((opts.mode ?? 'exam') === 'exam') await page.locator('#opt-timed').setChecked(opts.timed ?? true); // từ Giai đoạn 4 thiết lập được nhớ, nên đặt lại rõ ràng
  if (opts.minutes) await page.fill('#opt-minutes', String(opts.minutes));
  if (opts.mode === 'practice') await page.locator('#opt-instant').setChecked(opts.instant ?? true);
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

console.log('E2E Giai đoạn 2:', URL);
await page.goto(URL);

await step('chuẩn bị: nhập ngân hàng mẫu 700 câu', async () => {
  await page.setInputFiles('#file-input', path.join(FIX, 'mau-700-cau.xlsx'));
  await page.waitForSelector('[data-testid=preview-stats]');
  await page.click('[data-testid=import-confirm]');
  await page.waitForSelector('[data-testid=qlist]');
});

await step('trang Tạo đề: tóm tắt, số câu, phạm vi và dạng đề hoạt động; báo khi không có câu phù hợp', async () => {
  await goto('tao-de');
  await page.waitForSelector('[data-testid=exam-summary]');
  assert.equal(await text('[data-testid=pool-size]'), '700');
  assert.equal(await text('[data-testid=final-count]'), '20');
  for (const n of [10, 30, 40, 50, 100]) {
    await page.click(`[data-count="${n}"]`);
    assert.equal(await text('[data-testid=final-count]'), String(n));
  }
  await page.click('[data-count=custom]');
  await page.fill('#count-custom', '37');
  assert.equal(await text('[data-testid=final-count]'), '37');
  // thời gian mặc định = 1 phút/câu
  assert.equal(await page.inputValue('#opt-minutes'), '37');
  // chủ đề
  await page.locator('input[data-scope=topics]').check();
  assert.equal(await page.locator('[data-testid=start-exam]').isDisabled(), true, 'chưa chọn chủ đề thì không bắt đầu được');
  await page.locator('label.chip-check:has(input[data-topic="COPD"])').click();
  assert.equal(await text('[data-testid=pool-size]'), '100');
  await page.locator('label.chip-check:has(input[data-topic="Suy tim"])').click();
  assert.equal(await text('[data-testid=pool-size]'), '200');
  // khoảng STT
  await page.locator('input[data-scope=range]').check();
  await page.fill('#range-from', '10');
  await page.fill('#range-to', '19');
  assert.equal(await text('[data-testid=pool-size]'), '10');
  assert.equal(await text('[data-testid=final-count]'), '10', 'chỉ có 10 câu nên đề có 10 câu');
  // dạng đề
  await page.locator('input[data-scope=all]').check();
  await page.selectOption('#exam-type', 'fill');
  assert.equal(await text('[data-testid=pool-size]'), '7');
  assert.equal(await text('[data-testid=final-count]'), '7');
  const opts = await page.locator('#exam-type option').allTextContents();
  assert.ok(opts.some((o) => /Chỉ câu điền khuyết \(7\)/.test(o)), opts.join('|'));
  // chưa có câu sai / yêu thích
  await page.selectOption('#exam-type', 'mixed');
  await page.locator('input[data-scope=wrong]').check();
  assert.equal(await text('[data-testid=pool-size]'), '0');
  assert.ok(await page.locator('[data-testid=empty-pool]').isVisible());
  assert.equal(await page.locator('[data-testid=start-exam]').isDisabled(), true);
  await page.locator('input[data-scope=unseen]').check();
  assert.equal(await text('[data-testid=pool-size]'), '700');
  await page.screenshot({ path: path.join(SHOTS, 'p2-01-tao-de.png'), fullPage: true });
});

await step('mỗi dạng câu hỏi: trả lời đúng và sai bằng giao diện, luyện tập kiểm tra đúng/sai ngay', async () => {
  for (const type of ['single', 'multiple', 'truefalse', 'matching', 'ordering', 'fill']) {
    console.log('    dạng', type);
    await build({ mode: 'practice', type, count: 'custom', custom: 2 });
    await start();
    assert.equal(await total(), 2, type);
    const verdicts: string[] = [];
    for (let i = 0; i < 2; i++) {
      const q = await currentQuestion();
      assert.equal(q.type, type);
      assert.equal(await page.locator('[data-testid=explain]').count(), 0, 'chưa kiểm tra thì không hiện đáp án');
      assert.equal(await page.locator('[data-testid=check-answer]').isDisabled(), true, 'chưa trả lời không kiểm tra được');
      await answer(q, i === 0);
      await page.click('[data-testid=check-answer]');
      await page.waitForSelector('[data-testid=explain]');
      verdicts.push((await page.locator('[data-testid=explain]').getAttribute('data-verdict'))!);
      const ex = (await text('[data-testid=explain]')) + '';
      assert.ok(ex.includes('Giải thích') && ex.includes('Trích dẫn tài liệu') && ex.includes('Đáp án chuẩn'));
      if (i === 0) await page.click('[data-testid=next]');
    }
    assert.deepEqual(verdicts, ['correct', 'wrong'], `dạng ${type}`);
    await submit();
    assert.equal(await text('[data-testid=r-correct]'), '1', type);
    assert.equal(await text('[data-testid=r-wrong]'), '1', type);
    assert.equal(await text('[data-testid=r-pct]'), '50%', type);
    await page.screenshot({ path: path.join(SHOTS, `p2-02-dang-${type}.png`) }).catch(() => {});
  }
});

await step('thi thử 10 câu (STT 1-10): không lộ đáp án, đánh dấu xem lại, điều hướng, tiến độ', async () => {
  await build({ mode: 'exam', scope: 'range', from: 1, to: 10, count: 10, timed: true, minutes: 15 });
  assert.equal(await text('[data-testid=final-count]'), '10');
  await start();
  assert.equal(await total(), 10);
  assert.match(await text('[data-testid=timer]'), /^1[45]:\d\d$/);
  const seen = new Set<number>();
  let flagged = -1;
  const plan: Record<number, 'right' | 'wrong' | 'skip'> = {};
  for (let i = 0; i < 10; i++) {
    const q = await currentQuestion();
    seen.add(q.stt!);
    assert.equal(await page.locator('[data-testid=check-answer]').count(), 0, 'thi thử không có nút kiểm tra');
    assert.equal(await page.locator('[data-testid=explain]').count(), 0);
    const html = await page.locator('.qcard').innerHTML();
    assert.ok(!html.includes(q.explanation.slice(0, 40)), 'không được lộ giải thích khi đang làm');
    plan[q.stt!] = i === 3 ? 'wrong' : i === 5 || i === 8 ? 'skip' : 'right';
    if (plan[q.stt!] !== 'skip') await answer(q, plan[q.stt!] === 'right');
    if (i === 6) {
      await page.click('[data-testid=flag]');
      flagged = q.stt!;
    }
    if (i < 9) await page.click('[data-testid=next]');
  }
  assert.equal(seen.size, 10, 'đủ 10 câu khác nhau');
  assert.equal(await text('[data-testid=count-done] strong'), '8');
  assert.equal(await text('[data-testid=count-todo] strong'), '2');
  assert.equal(await page.locator('.nav-grid .nav-num.done').count(), 8, 'ô đã làm màu xanh');
  assert.equal(await page.locator('.nav-grid .nav-num.flag').count(), 1);
  // chuyển nhanh bằng thanh điều hướng
  await page.click('.nav-grid [data-i="0"]');
  assert.match(await text('.qcard-num'), /Câu 1/);
  await page.screenshot({ path: path.join(SHOTS, 'p2-03-thi-thu.png') });
  (globalThis as any).__plan = { plan, flagged };
});

await step('tải lại trang giữa chừng: bài làm và đồng hồ được khôi phục', async () => {
  await page.waitForTimeout(700); // chờ tự lưu
  await page.reload();
  await page.waitForSelector('[data-testid=runner]');
  assert.equal(await text('[data-testid=count-done] strong'), '8');
  assert.equal(await page.locator('.nav-grid .nav-num.flag').count(), 1);
  assert.match(await text('[data-testid=timer]'), /^1[45]:\d\d$/);
  // đồng hồ chạy
  const t1 = await text('[data-testid=timer]');
  await page.waitForTimeout(2200);
  assert.notEqual(await text('[data-testid=timer]'), t1);
  // thoát tạm và quay lại bằng banner
  await page.click('[data-testid=runner-exit]');
  await page.waitForSelector('[data-testid=resume-banner]');
  await page.click('[data-testid=resume]');
  await page.waitForSelector('[data-testid=runner]');
  assert.equal(await text('[data-testid=count-done] strong'), '8');
});

await step('nộp bài: hộp thoại xác nhận báo số câu chưa làm; dashboard kết quả đúng', async () => {
  await page.click('[data-testid=submit-open]');
  const ct = await text('[data-testid=confirm-text]');
  assert.match(ct, /8<?.*\/10|8\/10/);
  assert.match(ct, /Còn 2 câu chưa làm/);
  await page.getByRole('button', { name: 'Hủy' }).click();
  await page.click('[data-testid=submit-open]');
  await page.click('[data-testid=confirm-ok]');
  await page.waitForSelector('[data-testid=result]');
  assert.equal(await text('[data-testid=r-total]'), '10');
  assert.equal(await text('[data-testid=r-correct]'), '7');
  assert.equal(await text('[data-testid=r-wrong]'), '1');
  assert.equal(await text('[data-testid=r-blank]'), '2');
  assert.equal(await text('[data-testid=r-pct]'), '70%');
  assert.match(await text('[data-testid=r-score]'), /^7\s*\/ 10$/);
  assert.match(await text('[data-testid=r-time]'), /^\d+:\d\d$/);
  const topics = await page.locator('.stack-list li').count();
  assert.ok(topics >= 2, 'có biểu đồ theo chủ đề và theo dạng');
  assert.ok((await page.locator('.stack-list [data-label="Một đáp án"]').count()) === 1);
  await page.screenshot({ path: path.join(SHOTS, 'p2-04-ket-qua.png'), fullPage: true });
});

await step('chữa đề: lọc câu sai, xem đáp án của bạn, đáp án đúng, giải thích, trích dẫn; yêu thích; đưa vào ôn tập', async () => {
  await page.click('[data-filter=wrong]');
  assert.equal(await page.locator('[data-testid=review-list] > li').count(), 1);
  await page.locator('[data-testid=review-list] > li .qhead').click();
  const li = page.locator('[data-testid=review-list] > li').first();
  await li.locator('[data-testid=explain]').waitFor();
  assert.equal(await li.locator('[data-testid=explain]').getAttribute('data-verdict'), 'wrong');
  const t = (await li.textContent()) ?? '';
  assert.ok(t.includes('Đáp án chuẩn') && t.includes('Giải thích') && t.includes('Trích dẫn tài liệu'));
  assert.ok((await li.locator('.choice.wrong, .tf-row.wrong, .order-item.wrong, .match-row.wrong').count()) > 0, 'đánh dấu rõ phần sai');
  await li.locator('[data-testid=rv-fav]').click();
  await li.locator('[data-testid=rv-review]').click();
  await page.waitForFunction(() => /Đã yêu thích/.test(document.querySelector('[data-testid=rv-fav]')?.textContent ?? ''));
  await page.click('[data-filter=blank]');
  assert.equal(await page.locator('[data-testid=review-list] > li').count(), 2);
  await page.click('[data-filter=correct]');
  assert.equal(await page.locator('[data-testid=review-list] > li').count(), 7);
});

await step('làm lại các câu sai: luyện tập 1 câu, kết quả 100%', async () => {
  await page.click('[data-testid=retry-wrong]');
  await page.waitForSelector('[data-testid=runner][data-mode=practice]');
  assert.equal(await total(), 1);
  const q = await currentQuestion();
  await answer(q, true);
  await page.click('[data-testid=check-answer]');
  assert.equal(await page.locator('[data-testid=explain]').getAttribute('data-verdict'), 'correct');
  await submit();
  assert.equal(await text('[data-testid=r-pct]'), '100%');
});

await step('dashboard: tiến độ, tỷ lệ đúng, câu cần ôn, bài gần đây; lịch sử có đủ bài', async () => {
  await goto('tong-quan');
  await page.waitForSelector('[data-testid=dash-done]');
  const done = Number((await text('[data-testid=dash-done]')).split('/')[0]);
  assert.ok(done >= 10, 'đã làm: ' + done);
  assert.match(await text('[data-testid=dash-acc]'), /^\d+%$/);
  assert.equal(await text('[data-testid=dash-review]'), '7', '6 câu sai ở các phiên theo dạng + 1 câu đã đưa vào danh sách ôn');
  assert.ok((await page.locator('[data-testid=recent-list] > li').count()) >= 3);
  assert.equal(await page.locator('[data-testid=resume-banner]').count(), 0);
  await page.click('[data-nav=thong-ke]');
  await page.click('[data-tab=lich-su]'); // từ Giai đoạn 3, lịch sử nằm ở thẻ thứ hai của trang thống kê
  await page.waitForSelector('[data-testid=history-list]');
  assert.ok((await page.locator('[data-testid=history-list] > li').count()) >= 8);
  // mở lại kết quả cũ từ lịch sử
  await page.locator('[data-testid=history-list] [data-act=open]').first().click();
  await page.waitForSelector('[data-testid=result]');
});

await step('phạm vi "đã làm sai / yêu thích / chưa làm" dùng đúng dữ liệu tiến độ', async () => {
  await goto('tao-de');
  await page.waitForSelector('[data-testid=exam-summary]');
  await page.locator('input[data-scope=wrong]').check();
  assert.equal(await text('[data-testid=pool-size]'), '7');
  await page.locator('input[data-scope=favorite]').check();
  assert.equal(await text('[data-testid=pool-size]'), '1');
  await page.locator('input[data-scope=unseen]').check();
  const unseen = Number(await text('[data-testid=pool-size]'));
  assert.ok(unseen < 700 && unseen > 600, 'chưa làm: ' + unseen);
});

await step('luyện tập tắt "hiện đáp án ngay": không có nút kiểm tra, đáp án chỉ có ở phần chữa đề', async () => {
  await build({ mode: 'practice', scope: 'range', from: 1, to: 3, count: 10, instant: false });
  await start();
  assert.equal(await total(), 3);
  const q = await currentQuestion();
  await answer(q, true);
  assert.equal(await page.locator('[data-testid=check-answer]').count(), 0);
  assert.equal(await page.locator('[data-testid=explain]').count(), 0);
  await submit();
  assert.equal(await text('[data-testid=r-blank]'), '2');
});

await step('thi thử không giới hạn thời gian: không có đồng hồ', async () => {
  await build({ mode: 'exam', count: 10, timed: false });
  await start();
  assert.equal(await page.locator('[data-testid=timer]').count(), 0);
  await page.click('[data-testid=runner-exit]');
  await page.click('[data-testid=resume-banner] .btn.small:not(.primary)'); // bỏ bài này
  await page.getByRole('button', { name: 'Xóa', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid=resume-banner]') === null);
});

await step('hết giờ tự động nộp bài', async () => {
  await build({ mode: 'exam', count: 10, timed: true, minutes: 1 });
  await start();
  await page.waitForTimeout(800);
  await page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((r) => {
      const q = indexedDB.open('on-thi-trac-nghiem');
      q.onsuccess = () => r(q.result);
    });
    const tx = db.transaction('attempts', 'readwrite');
    const st = tx.objectStore('attempts');
    const all: any[] = await new Promise((r) => {
      const g = st.getAll();
      g.onsuccess = () => r(g.result);
    });
    for (const a of all) if (a.status === 'in-progress') (a.startedAt -= 57_000), st.put(a);
    await new Promise((r) => (tx.oncomplete = () => r(null)));
  });
  await page.reload();
  await page.waitForSelector('[data-testid=runner]');
  assert.match(await text('[data-testid=timer]'), /^0:0\d$/);
  await page.waitForSelector('[data-testid=result]', { timeout: 10000 });
  assert.match((await page.locator('.hero .lead').textContent()) ?? '', /Hết giờ, hệ thống đã tự nộp bài/);
  assert.equal(await text('[data-testid=r-blank]'), '10');
  assert.equal(await text('[data-testid=r-correct]'), '0');
});

await step('sắp xếp: kéo thả đổi vị trí và nút mũi tên; kết quả đúng sau khi sắp xếp', async () => {
  await build({ mode: 'practice', type: 'ordering', count: 'custom', custom: 1 });
  await start();
  const q = await currentQuestion();
  assert.ok(q.parsed.type === 'ordering');
  const keys0 = await page.locator('.order-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-key')));
  await page.locator('.order-item').nth(0).dragTo(page.locator('.order-item').nth(2));
  const keys1 = await page.locator('.order-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-key')));
  assert.notDeepEqual(keys1, keys0, 'kéo thả phải đổi thứ tự');
  assert.deepEqual([...keys1].sort(), [...keys0].sort());
  assert.equal(await page.locator('[data-testid=check-answer]').isDisabled(), false, 'đã thao tác thì tính là đã trả lời');
  await answer(q, true);
  await page.click('[data-testid=check-answer]');
  assert.equal(await page.locator('[data-testid=explain]').getAttribute('data-verdict'), 'correct');
  await page.screenshot({ path: path.join(SHOTS, 'p2-05-sap-xep.png') });
  await submit();
});

await step('tự đối chiếu câu điền khuyết: chọn "Tôi đã đúng" cập nhật điểm', async () => {
  await build({ mode: 'exam', type: 'fill', count: 'custom', custom: 1, timed: false });
  await start();
  const q = await currentQuestion();
  await answer(q, false);
  await submit();
  assert.equal(await text('[data-testid=r-wrong]'), '1');
  await page.locator('[data-testid=review-list] > li .qhead').first().click();
  await page.locator('[data-act=self-correct]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid=r-correct]')?.textContent === '1');
  assert.equal(await text('[data-testid=r-wrong]'), '0');
  assert.equal(await text('[data-testid=r-pct]'), '100%');
  await page.locator('[data-act=self-clear]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid=r-wrong]')?.textContent === '1');
});

await step('trộn phương án: giữ nhãn gốc, đáp án vẫn chấm đúng', async () => {
  await build({ mode: 'practice', type: 'single', count: 'custom', custom: 6, shuffleOptions: true });
  await start();
  let moved = 0;
  for (let i = 0; i < 6; i++) {
    const q = await currentQuestion();
    const labels = await page.locator('.choice .opt-label').allTextContents();
    const sorted = [...labels].sort();
    if (labels.join() !== sorted.join()) moved++;
    await answer(q, true);
    await page.click('[data-testid=check-answer]');
    assert.equal(await page.locator('[data-testid=explain]').getAttribute('data-verdict'), 'correct');
    if (i < 5) await page.click('[data-testid=next]');
  }
  assert.ok(moved >= 3, 'phần lớn câu được trộn, moved=' + moved);
  await submit();
});

await step('câu cần kiểm tra (không tự chấm): không bị tính sai, báo cần đối chiếu', async () => {
  await page.setInputFiles('#file-input', path.join(FIX, 'generated/ngan-hang-thu-2.xlsx')).catch(async () => {
    await goto('tong-quan');
    await page.setInputFiles('#file-input', path.join(FIX, 'generated/ngan-hang-thu-2.xlsx'));
  });
  await page.waitForSelector('[data-testid=preview-stats]');
  await page.fill('#bank-name', 'Bộ cần kiểm tra');
  await page.click('[data-testid=import-confirm]');
  await page.waitForSelector('[data-testid=qlist]');
  await build({ mode: 'exam', scope: 'range', from: 5, to: 6, count: 10, ungradable: true, timed: false });
  assert.equal(await text('[data-testid=final-count]'), '2');
  await start();
  for (let i = 0; i < 2; i++) {
    const t = (await page.locator('[data-testid=qtext]').textContent()) ?? '';
    if (t.startsWith('Điền')) {
      await page.locator('input[data-blank="0"]').fill('Mạch');
      await page.locator('input[data-blank="1"]').fill('Huyết áp'); // đúng sau chuẩn hóa chữ hoa/thường
    } else {
      assert.ok(await page.locator('textarea[data-unknown]').isVisible());
      await page.locator('textarea[data-unknown]').fill('ý kiến của tôi');
    }
    if (i === 0) await page.click('[data-testid=next]');
  }
  await submit();
  assert.equal(await text('[data-testid=r-wrong]'), '0', 'không tính sai câu chưa nhận diện');
  assert.equal(await text('[data-testid=r-correct]'), '1');
  assert.ok(await page.locator('[data-testid=manual-note]').isVisible());
  assert.match(await text('[data-testid=manual-note]'), /1 câu cần bạn tự đối chiếu/);
  await page.click('[data-filter=manual]');
  assert.equal(await page.locator('[data-testid=review-list] > li').count(), 1);
});

await step('luyện tập nhanh từ dashboard: 20 câu chưa làm', async () => {
  await goto('tong-quan');
  await page.waitForSelector('[data-testid=quick-practice]');
  // chuyển về ngân hàng mẫu (có 700 câu)
  const opt = await page.locator('[data-testid=bank-list] li:not(.current) button').first();
  await opt.click();
  await page.waitForFunction(() => document.querySelector('[data-testid=dash-total]')?.textContent === '700');
  await page.click('[data-testid=quick-practice]');
  await page.waitForSelector('[data-testid=runner][data-mode=practice]');
  assert.equal(await total(), 20);
  await page.click('[data-testid=runner-exit]');
  await page.click('[data-testid=resume-banner] .btn.small:not(.primary)');
  await page.getByRole('button', { name: 'Xóa', exact: true }).click();
});

await step('điện thoại 390px: tạo đề, làm bài (cả 6 dạng), kết quả không tràn ngang', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await goto('tao-de');
  await page.waitForSelector('[data-testid=exam-summary]');
  await noOverflow('tạo đề');
  await page.screenshot({ path: path.join(SHOTS, 'p2-06-dt-tao-de.png'), fullPage: true });
  for (const type of ['single', 'multiple', 'truefalse', 'matching', 'ordering', 'fill']) {
    await build({ mode: 'practice', type, count: 'custom', custom: 1 });
    await start();
    await noOverflow('làm bài ' + type);
    const q = await currentQuestion();
    await answer(q, false);
    await page.click('[data-testid=check-answer]');
    await page.waitForSelector('[data-testid=explain]');
    await noOverflow('chữa ' + type);
    await page.screenshot({ path: path.join(SHOTS, `p2-07-dt-${type}.png`) });
    await submit();
    await noOverflow('kết quả ' + type);
  }
  await page.screenshot({ path: path.join(SHOTS, 'p2-08-dt-ket-qua.png'), fullPage: true });
});

assert.deepEqual(errors, [], 'có lỗi console: ' + errors.join('\n'));
console.log(`\nĐạt ${passed} bước kiểm thử Giai đoạn 2, không có lỗi console.`);
await browser.close();
