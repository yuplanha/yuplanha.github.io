import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readXlsx } from '../src/core/xlsx';
import { analyzeWorkbook } from '../src/core/importer';
import { Attempt, emptyProgress, isWrong, progressAfterOverride, Progress, ProgressMap, summarize, newAttempt, DEFAULT_CONFIG } from '../src/core/exam';
import { dailyActivity, overview, streak, topicStats, trend, typeStats, weakest } from '../src/core/stats';
import {
  buildBackup,
  fingerprint,
  localStateFrom,
  mergeProgress,
  parseBackup,
  planImport,
  RawData,
} from '../src/core/backup';
import type { Question, BankMeta } from '../src/core/types';

const FIX = path.resolve(import.meta.dirname, 'fixtures');
const wb = await readXlsx(new Uint8Array(fs.readFileSync(path.join(FIX, 'mau-700-cau.xlsx'))));
const parsed = analyzeWorkbook(wb).result!;
const mk = (bankId: string): Question[] => parsed.questions.map((q) => ({ ...q, id: `${bankId}:${q.order}`, bankId }));

const meta = (id: string, qs: Question[], name = 'Ngân hàng ' + id): BankMeta => ({
  id,
  name,
  fileName: 'f.xlsx',
  sheetName: 'Câu hỏi',
  createdAt: 1,
  updatedAt: 2,
  questionCount: qs.length,
  byType: parsed.stats.byType,
  needsReview: 0,
  topics: parsed.stats.topics,
});

const prog = (q: Question, over: Partial<Progress> = {}): Progress => ({ ...emptyProgress(q), ...over });

function attemptOf(bankId: string, qs: Question[], id: string, at: number, correct: number, wrong: number): Attempt {
  const slots = qs.slice(0, correct + wrong).map((q) => ({ qid: q.id, order: [] }));
  const a = newAttempt(bankId, 'x', DEFAULT_CONFIG, slots, 1);
  a.id = id;
  a.status = 'submitted';
  a.startedAt = at - 60000;
  a.finishedAt = at;
  a.summary = { total: slots.length, graded: slots.length, correct, wrong, blank: 0, manual: 0, pct: (correct / slots.length) * 100, score10: (correct / slots.length) * 10, durationSec: 60, byTopic: {}, byType: {} };
  return a;
}

// ------------------------------------------------------------------ thống kê

test('isWrong: câu đã bỏ khỏi danh sách chỉ hiện lại khi sai lần nữa', () => {
  const q = mk('b')[0];
  const p = prog(q, { last: 'wrong', lastAt: 100, wrong: 1, attempts: 1 });
  assert.equal(isWrong(p), true);
  assert.equal(isWrong({ ...p, clearedAt: 100 }), false);
  assert.equal(isWrong({ ...p, clearedAt: 99 }), true);
  assert.equal(isWrong({ ...p, clearedAt: 100, inReview: true }), true);
  // sai lại sau mốc xóa
  assert.equal(isWrong({ ...p, clearedAt: 100, lastAt: 200 }), true);
  // tự đối chiếu đổi sang sai thì cập nhật lastAt nên hiện lại
  const np = progressAfterOverride({ ...p, last: 'correct', correct: 1, wrong: 0, clearedAt: Date.now() - 5 }, q, 'correct', 'wrong');
  assert.equal(isWrong(np), true);
});

test('thống kê theo chủ đề và dạng cộng đúng tổng', () => {
  const Q = mk('b');
  const progress: ProgressMap = {};
  Q.slice(0, 10).forEach((q, i) => (progress[q.id] = prog(q, i < 6 ? { attempts: 1, correct: 1, last: 'correct', lastAt: 5 } : { attempts: 2, wrong: 2, last: 'wrong', lastAt: 5 })));
  const ts = topicStats(Q, progress);
  assert.equal(ts.reduce((a, g) => a + g.total, 0), Q.length);
  assert.equal(ts.reduce((a, g) => a + g.done, 0), 10);
  assert.equal(ts.reduce((a, g) => a + g.correct, 0), 6);
  assert.equal(ts.reduce((a, g) => a + g.wrong, 0), 8);
  assert.equal(ts.reduce((a, g) => a + g.wrongNow, 0), 4);
  const ys = typeStats(Q, progress);
  assert.equal(ys.reduce((a, g) => a + g.total, 0), Q.length);
  assert.equal(ys.reduce((a, g) => a + g.done, 0), 10);
  for (const g of ts) assert.ok(g.accuracy === null || (g.accuracy >= 0 && g.accuracy <= 1));
  const w = weakest(ts, 3, 1);
  for (let i = 1; i < w.length; i++) assert.ok(w[i - 1].accuracy! <= w[i].accuracy!);
});

test('tổng quan: đã làm, đã nắm, chưa làm, tỷ lệ đúng', () => {
  const Q = mk('b');
  const progress: ProgressMap = {
    [Q[0].id]: prog(Q[0], { attempts: 2, correct: 2, last: 'correct', lastAt: 1, favorite: true }),
    [Q[1].id]: prog(Q[1], { attempts: 1, wrong: 1, last: 'wrong', lastAt: 1 }),
    [Q[2].id]: prog(Q[2], { favorite: true }), // chỉ yêu thích, chưa làm
    ['other:1']: prog({ id: 'other:1', bankId: 'other' }, { attempts: 5, correct: 5, last: 'correct', lastAt: 1 }), // ngân hàng khác bị bỏ qua
  };
  const attempts = [attemptOf('b', Q, 'a1', 1000, 3, 1), attemptOf('b', Q, 'a2', 2000, 4, 0)];
  const o = overview(Q, progress, attempts);
  assert.equal(o.total, Q.length);
  assert.equal(o.done, 2);
  assert.equal(o.unseen, Q.length - 2);
  assert.equal(o.mastered, 1);
  assert.equal(o.wrongNow, 1);
  assert.equal(o.favorites, 2);
  assert.ok(Math.abs(o.accuracy! - 2 / 3) < 1e-9);
  assert.equal(o.attemptsSubmitted, 2);
  assert.ok(Math.abs(o.avgScore10! - (7.5 + 10) / 2) < 1e-9);
  assert.equal(o.bestScore10, 10);
  assert.equal(o.totalSeconds, 120);
});

test('xu hướng, hoạt động theo ngày và chuỗi ngày', () => {
  const Q = mk('b');
  const day = (d: number, h = 10) => new Date(2026, 11, d, h).getTime();
  const attempts = [
    attemptOf('b', Q, 'a3', day(7), 5, 5),
    attemptOf('b', Q, 'a1', day(5), 2, 8),
    attemptOf('b', Q, 'a2', day(6, 23), 8, 2),
    { ...attemptOf('b', Q, 'a4', day(7), 1, 1), status: 'in-progress' as const },
  ];
  const t = trend(attempts);
  assert.deepEqual(t.map((x) => x.id), ['a1', 'a2', 'a3']);
  assert.deepEqual(t.map((x) => Math.round(x.pct)), [20, 80, 50]);
  const act = dailyActivity(attempts, 4, day(7, 12));
  assert.equal(act.length, 4);
  assert.deepEqual(act.map((d) => d.answered), [0, 10, 10, 10]);
  assert.equal(act[3].correct, 5);
  assert.equal(streak(attempts, day(7, 12)), 3);
  assert.equal(streak(attempts, day(9, 12)), 0); // cách hai ngày thì đứt chuỗi
  assert.equal(streak(attempts, day(8, 12)), 3); // hôm nay chưa làm nhưng hôm qua có
});

// ------------------------------------------------------------------ sao lưu

function sampleRaw(): RawData {
  const A = mk('bA');
  const B = mk('bB').slice(0, 50);
  const att = attemptOf('bA', A, 'aA1', 1000, 3, 2);
  return {
    banks: [meta('bA', A), meta('bB', B)],
    questions: [...A, ...B],
    attempts: [att, attemptOf('bB', B, 'aB1', 2000, 1, 1)],
    progress: [prog(A[0], { attempts: 1, correct: 1, last: 'correct', lastAt: 10, favorite: true }), prog(A[1], { attempts: 1, wrong: 1, last: 'wrong', lastAt: 10 }), prog(B[0], { favorite: true })],
    settings: { lastConfig: { exam: { count: 33 } } },
  };
}
let seq = 0;
const genId = (p: string) => `${p}new${++seq}`;
const roundTrip = (b: unknown) => parseBackup(JSON.stringify(b));

test('xuất rồi nhập lại (thay thế) cho đúng dữ liệu cũ, không đổi chữ nào của câu hỏi', () => {
  const raw = sampleRaw();
  const file = buildBackup(raw, undefined, new Date(2026, 11, 7));
  const r = roundTrip(file);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.warnings, []);
  const plan = planImport(r.backup, localStateFrom({ banks: [], questions: [], attempts: [], progress: [], settings: {} }), 'replace', genId);
  assert.equal(plan.clearFirst, true);
  assert.deepEqual(plan.banks, raw.banks);
  assert.deepEqual(plan.questions, [...raw.questions].sort((a, b) => a.bankId.localeCompare(b.bankId) || a.order - b.order));
  assert.deepEqual(plan.attempts, raw.attempts);
  assert.deepEqual(plan.progress, raw.progress);
  assert.deepEqual(plan.settings, raw.settings);
  // đáp án chuẩn nguyên văn
  for (let i = 0; i < raw.questions.length; i++) {
    const q = plan.questions.find((x) => x.id === raw.questions[i].id)!;
    assert.equal(q.answerRaw, raw.questions[i].answerRaw);
    assert.equal(q.explanation, raw.questions[i].explanation);
  }
});

test('chỉ xuất một ngân hàng thì không kèm dữ liệu của ngân hàng khác', () => {
  const file = buildBackup(sampleRaw(), ['bB']);
  assert.deepEqual(file.banks.map((b) => b.meta.id), ['bB']);
  assert.deepEqual(file.attempts.map((a) => a.bankId), ['bB']);
  assert.ok(file.progress.every((p) => p.bankId === 'bB'));
});

test('nhập gộp: ngân hàng mới được thêm, ngân hàng giống thì chỉ bổ sung lịch sử và tiến độ', () => {
  const raw = sampleRaw();
  const file = buildBackup(raw);
  const r = roundTrip(file);
  assert.ok(r.ok);
  if (!r.ok) return;
  // máy hiện có: ngân hàng bA (giống), đã xóa lịch sử, có một bản ghi tiến độ mới hơn; không có bB
  const A = raw.questions.filter((q) => q.bankId === 'bA');
  const localRaw: RawData = {
    banks: [raw.banks[0]],
    questions: A,
    attempts: [],
    progress: [prog(A[0], { attempts: 3, correct: 1, wrong: 2, last: 'wrong', lastAt: 99, favorite: false, inReview: true }), prog(A[5], { attempts: 1, correct: 1, last: 'correct', lastAt: 5 })],
    settings: { lastConfig: { exam: { count: 5 } } },
  };
  const plan = planImport(r.backup, localStateFrom(localRaw), 'merge', genId);
  assert.equal(plan.clearFirst, false);
  assert.deepEqual(plan.report.map((x) => x.action), ['merge', 'add']);
  assert.equal(plan.questions.filter((q) => q.bankId === 'bA').length, 0, 'không ghi đè câu hỏi của ngân hàng giống');
  assert.equal(plan.questions.filter((q) => q.bankId === 'bB').length, 50);
  assert.deepEqual(plan.attempts.map((a) => a.id).sort(), ['aA1', 'aB1']);
  const p0 = plan.progress.find((p) => p.id === A[0].id)!;
  assert.equal(p0.attempts, 3);
  assert.equal(p0.correct, 1);
  assert.equal(p0.wrong, 2);
  assert.equal(p0.favorite, true); // yêu thích từ bản sao lưu
  assert.equal(p0.inReview, true); // cần ôn từ máy hiện tại
  assert.equal(p0.last, 'wrong'); // lần cuối mới hơn (99 > 10)
  assert.deepEqual(plan.settings, {}, 'thiết lập hiện có được giữ nguyên khi gộp');
  // chạy lại lần nữa trên kết quả không nhân đôi bài làm
  const again = planImport(r.backup, { ...localStateFrom(localRaw), attemptIds: new Set(['aA1', 'aB1']) }, 'merge', genId);
  assert.equal(again.attempts.length, 1);
});

test('nhập gộp: cùng mã nhưng câu hỏi trong máy đã khác thì nhập thành ngân hàng mới', () => {
  const raw = sampleRaw();
  const r = roundTrip(buildBackup(raw, ['bA']));
  assert.ok(r.ok);
  if (!r.ok) return;
  const changed = raw.questions.filter((q) => q.bankId === 'bA').map((q, i) => (i === 3 ? { ...q, answerRaw: q.answerRaw + ' (sửa)' } : q));
  assert.notEqual(fingerprint(changed), fingerprint(raw.questions.filter((q) => q.bankId === 'bA')));
  const local = localStateFrom({ banks: [raw.banks[0]], questions: changed, attempts: [], progress: [], settings: {} });
  const plan = planImport(r.backup, local, 'merge', genId);
  assert.equal(plan.report[0].action, 'copy');
  const nid = plan.banks[0].id;
  assert.notEqual(nid, 'bA');
  assert.match(plan.banks[0].name, /\(khôi phục\)$/);
  assert.ok(plan.questions.every((q) => q.bankId === nid && q.id.startsWith(nid + ':')));
  assert.ok(plan.attempts.every((a) => a.bankId === nid && a.slots.every((s) => s.qid.startsWith(nid + ':'))));
  assert.ok(plan.progress.every((p) => p.bankId === nid && p.id.startsWith(nid + ':')));
  assert.equal(plan.progress.length, 2);
});

test('file hỏng hoặc không đúng loại bị từ chối kèm hướng dẫn', () => {
  const bad = (t: string) => {
    const r = parseBackup(t);
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.ok(r.error.length > 10);
      assert.ok(r.hint.length > 10);
    }
  };
  bad('không phải json {');
  bad('[]');
  bad('{"app":"khac","format":1,"banks":[]}');
  bad(JSON.stringify({ app: 'on-thi-trac-nghiem', format: 99, banks: [] }));
  bad(JSON.stringify({ app: 'on-thi-trac-nghiem', format: 1, banks: [] }));
  bad(JSON.stringify({ app: 'on-thi-trac-nghiem', format: 1 }));
});

test('dữ liệu lỗi trong file bị bỏ qua nhưng có báo cáo, không âm thầm', () => {
  const raw = sampleRaw();
  const file = buildBackup(raw);
  const broken = JSON.parse(JSON.stringify(file));
  broken.banks[0].questions[0] = { id: 'x' };
  broken.attempts.push({ id: 'zz', bankId: 'khong-co', slots: [], answers: [], status: 'submitted' });
  broken.attempts.push({ id: 'yy', bankId: 'bA', slots: [{}], answers: [], status: 'submitted' });
  broken.progress.push({ id: 'bA:99999', bankId: 'bA' });
  const r = parseBackup(JSON.stringify(broken));
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.backup.banks[0].questions.length, raw.questions.filter((q) => q.bankId === 'bA').length - 1);
  assert.equal(r.backup.attempts.length, 2);
  // câu đầu của ngân hàng bA bị làm hỏng nên bản ghi tiến độ của câu đó và bản ghi 'bA:99999' đều bị bỏ
  assert.equal(r.backup.progress.length, 2);
  const text = r.warnings.join('\n');
  assert.match(text, /1 câu hỏi/);
  assert.match(text, /2 bài làm/);
  assert.match(text, /2 bản ghi tiến độ/);
  // chữ ký ghi trong file không khớp nội dung vì thiếu 1 câu
  assert.match(text, /dấu vân tay/);
});

test('mergeProgress đối xứng với số lượt và không mất yêu thích', () => {
  const q = mk('b')[0];
  const a = prog(q, { attempts: 2, correct: 1, wrong: 1, last: 'wrong', lastAt: 5, favorite: true });
  const b = prog(q, { attempts: 3, correct: 3, last: 'correct', lastAt: 9, inReview: true, clearedAt: 4 });
  for (const m of [mergeProgress(a, b), mergeProgress(b, a)]) {
    assert.equal(m.attempts, 3);
    assert.equal(m.correct, 3);
    assert.equal(m.wrong, 1);
    assert.equal(m.last, 'correct');
    assert.equal(m.favorite, true);
    assert.equal(m.inReview, true);
    assert.equal(m.clearedAt, 4);
  }
});

test('tóm tắt lịch sử vẫn tính được sau khi khôi phục (summary đi kèm bài làm)', () => {
  const raw = sampleRaw();
  const r = roundTrip(buildBackup(raw));
  assert.ok(r.ok);
  if (!r.ok) return;
  const a = r.backup.attempts.find((x) => x.id === 'aA1')!;
  const qmap = new Map(raw.questions.map((q) => [q.id, q]));
  assert.equal(summarize(a, qmap).total, a.slots.length);
});

test('phân nhóm mức độ nắm bài: mỗi câu đúng một nhóm, tổng bằng số câu', async () => {
  const { masteryBuckets } = await import('../src/core/stats');
  const Q = mk('b');
  const progress: ProgressMap = {
    [Q[0].id]: prog(Q[0], { attempts: 1, correct: 1, last: 'correct', lastAt: 1 }),
    [Q[1].id]: prog(Q[1], { attempts: 1, wrong: 1, last: 'wrong', lastAt: 1 }),
    [Q[2].id]: prog(Q[2], { attempts: 1, manual: 1, last: 'manual', lastAt: 1 }),
    [Q[3].id]: prog(Q[3], { favorite: true }),
    [Q[4].id]: prog(Q[4], { attempts: 1, correct: 1, last: 'correct', lastAt: 1, inReview: true }),
  };
  const m = masteryBuckets(Q, progress);
  assert.deepEqual(m, { unseen: Q.length - 4, wrong: 2, mastered: 1, other: 1 });
  assert.equal(m.unseen + m.wrong + m.mastered + m.other, Q.length);
});
