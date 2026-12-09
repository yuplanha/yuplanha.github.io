import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readXlsx } from '../src/core/xlsx';
import { analyzeWorkbook } from '../src/core/importer';
import { gradeAnswer, normFill, AnswerValue } from '../src/core/grade';
import {
  buildSlots,
  DEFAULT_CONFIG,
  emptyProgress,
  newAttempt,
  poolFor,
  progressAfterOverride,
  progressAfterSubmit,
  ProgressMap,
  summarize,
  verdictOf,
} from '../src/core/exam';
import type { Question } from '../src/core/types';

const FIX = path.resolve(import.meta.dirname, 'fixtures');
const wb = await readXlsx(new Uint8Array(fs.readFileSync(path.join(FIX, 'mau-700-cau.xlsx'))));
const parsed = analyzeWorkbook(wb).result!;
const Q: Question[] = parsed.questions.map((q) => ({ ...q, id: `t:${q.order}`, bankId: 't' }));
const byStt = (n: number) => Q.find((q) => q.stt === n)!;

const correctOf = (q: Question): AnswerValue => {
  const p = q.parsed;
  switch (p.type) {
    case 'single':
      return p.correct;
    case 'multiple':
      return [...p.correct];
    case 'truefalse':
      return { ...p.correct };
    case 'matching':
      return { ...p.correct };
    case 'ordering':
      return [...p.correct];
    case 'fill':
      return [...p.correct];
    default:
      return 'x';
  }
};
const wrongOf = (q: Question): AnswerValue => {
  const p = q.parsed;
  switch (p.type) {
    case 'single':
      return p.options.find((o) => o.key !== p.correct)!.key;
    case 'multiple':
      return p.correct.slice(1).length ? p.correct.slice(1) : [p.options.find((o) => !p.correct.includes(o.key))!.key];
    case 'truefalse': {
      const k = p.statements[0].key;
      return { ...p.correct, [k]: !p.correct[k] };
    }
    case 'matching': {
      const l = p.left[0].key;
      return { ...p.correct, [l]: p.right.find((r) => r.key !== p.correct[l])!.key };
    }
    case 'ordering':
      return [p.correct[1], p.correct[0], ...p.correct.slice(2)];
    case 'fill':
      return p.correct.map((c, i) => (i === 0 ? c + ' sai' : c));
    default:
      return 'x';
  }
};

test('chấm điểm: đáp án chuẩn của cả 700 câu chấm đúng, biến thể sai chấm sai, bỏ trống là bỏ trống', () => {
  for (const q of Q) {
    assert.equal(gradeAnswer(q, correctOf(q)), 'correct', `câu ${q.stt} (${q.type})`);
    assert.equal(gradeAnswer(q, wrongOf(q)), 'wrong', `câu ${q.stt} (${q.type}) sai`);
    assert.equal(gradeAnswer(q, null), 'blank');
  }
});

test('chấm điểm: nhiều đáp án phải khớp tập hợp chính xác; đúng/sai phải đủ mọi nhận định', () => {
  const m = byStt(3); // A, B, C
  assert.equal(gradeAnswer(m, ['C', 'B', 'A']), 'correct', 'không phụ thuộc thứ tự chọn');
  assert.equal(gradeAnswer(m, ['A', 'B']), 'wrong');
  assert.equal(gradeAnswer(m, ['A', 'B', 'C', 'D']), 'wrong');
  assert.equal(gradeAnswer(m, []), 'blank');
  const t = byStt(4);
  assert.equal(gradeAnswer(t, { A: true, B: false, C: true }), 'wrong', 'thiếu nhận định D');
  assert.equal(gradeAnswer(t, { A: true, B: false, C: true, D: false }), 'correct');
  assert.equal(gradeAnswer(byStt(308), { '1': 'C', '2': 'D' }), 'wrong');
  assert.equal(gradeAnswer(byStt(171), ['C', 'B', 'A', 'D', 'E']), 'correct');
  assert.equal(gradeAnswer(byStt(171), ['E', 'D', 'A', 'B', 'C']), 'wrong');
});

test('điền khuyết: chuẩn hóa khoảng trắng, hoa/thường, Unicode; không chấp nhận gần giống', () => {
  const q = byStt(528); // Đêm; gắng sức
  assert.equal(gradeAnswer(q, ['  ĐÊM ', 'Gắng   sức']), 'correct');
  assert.equal(gradeAnswer(q, ['Đêm'.normalize('NFD'), 'gắng sức'.normalize('NFD')]), 'correct');
  assert.equal(gradeAnswer(q, ['Dem', 'gang suc']), 'wrong', 'không bỏ dấu');
  assert.equal(gradeAnswer(q, ['Đêm', '']), 'wrong');
  assert.equal(gradeAnswer(q, ['', '']), 'blank');
  assert.equal(gradeAnswer(byStt(557), ['4.5', '5', '16', '120']), 'wrong', '4.5 không tự coi là 4,5');
  assert.equal(gradeAnswer(byStt(557), ['4,5', '5', '16', '120']), 'correct');
  assert.equal(normFill('  A   b '), 'a b');
});

test('câu không chấm tự động được: không bao giờ bị tính sai', () => {
  const q: Question = { ...byStt(1), id: 'x:1', gradable: false, type: 'unknown', parsed: { type: 'unknown', options: [] } };
  assert.equal(gradeAnswer(q, 'tôi nghĩ là A'), 'manual');
  assert.equal(gradeAnswer(q, ''), 'blank');
  const f: Question = { ...byStt(528), id: 'x:2', gradable: false, parsed: { type: 'fill', blankCount: 1, mode: 'whole', correct: ['abc'] } };
  assert.equal(gradeAnswer(f, ['abc']), 'manual');
});

test('chọn phạm vi: toàn bộ, chủ đề, STT, đã sai, yêu thích, chưa làm, dạng câu', () => {
  const none: ProgressMap = {};
  const cfg = { ...DEFAULT_CONFIG };
  assert.equal(poolFor(Q, none, cfg).length, 700);
  assert.equal(poolFor(Q, none, { ...cfg, scope: 'topics', topics: ['COPD'] }).length, 100);
  assert.equal(poolFor(Q, none, { ...cfg, scope: 'topics', topics: ['COPD', 'Suy tim'] }).length, 200);
  const r = poolFor(Q, none, { ...cfg, scope: 'range', from: 10, to: 19 });
  assert.deepEqual(r.map((q) => q.stt), [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  assert.equal(poolFor(Q, none, { ...cfg, scope: 'range', from: 695, to: null }).length, 6);
  assert.equal(poolFor(Q, none, { ...cfg, type: 'fill' }).length, 7);
  assert.equal(poolFor(Q, none, { ...cfg, type: 'ordering', scope: 'topics', topics: ['COPD'] }).every((q) => q.type === 'ordering' && q.topic === 'COPD'), true);
  const p: ProgressMap = {
    [Q[0].id]: { ...emptyProgress(Q[0]), attempts: 2, wrong: 1, correct: 1, last: 'wrong' },
    [Q[1].id]: { ...emptyProgress(Q[1]), attempts: 1, correct: 1, last: 'correct', favorite: true },
    [Q[2].id]: { ...emptyProgress(Q[2]), attempts: 1, correct: 1, last: 'correct', inReview: true },
  };
  assert.deepEqual(poolFor(Q, p, { ...cfg, scope: 'wrong' }).map((q) => q.id), [Q[0].id, Q[2].id]);
  assert.deepEqual(poolFor(Q, p, { ...cfg, scope: 'favorite' }).map((q) => q.id), [Q[1].id]);
  assert.equal(poolFor(Q, p, { ...cfg, scope: 'unseen' }).length, 697);
});

test('tạo đề: số lượng, không lặp, ngẫu nhiên theo seed, trộn câu, thứ tự ban đầu của câu sắp xếp luôn khác đáp án', () => {
  const pool = poolFor(Q, {}, DEFAULT_CONFIG);
  for (const n of [10, 20, 30, 40, 50, 100]) {
    const s = buildSlots(pool, { ...DEFAULT_CONFIG, count: n }, 7);
    assert.equal(s.length, n);
    assert.equal(new Set(s.map((x) => x.qid)).size, n);
  }
  const a = buildSlots(pool, { ...DEFAULT_CONFIG, count: 30 }, 1);
  const a2 = buildSlots(pool, { ...DEFAULT_CONFIG, count: 30 }, 1);
  const b = buildSlots(pool, { ...DEFAULT_CONFIG, count: 30 }, 2);
  assert.deepEqual(a, a2, 'cùng seed cho cùng đề');
  assert.notDeepEqual(a.map((x) => x.qid), b.map((x) => x.qid));
  const sorted = buildSlots(pool, { ...DEFAULT_CONFIG, count: 30, shuffleQuestions: false }, 3);
  const orders = sorted.map((s) => Q.find((q) => q.id === s.qid)!.order);
  assert.deepEqual(orders, [...orders].sort((x, y) => x - y));
  // giới hạn theo số câu có sẵn
  const small = poolFor(Q, {}, { ...DEFAULT_CONFIG, type: 'fill' });
  assert.equal(buildSlots(small, { ...DEFAULT_CONFIG, count: 50, noRepeat: true }, 1).length, 7);
  const rep = buildSlots(small, { ...DEFAULT_CONFIG, count: 20, noRepeat: false }, 1);
  assert.equal(rep.length, 20);
  assert.equal(buildSlots([], DEFAULT_CONFIG, 1).length, 0);
  // câu sắp xếp
  const ord = Q.filter((q) => q.type === 'ordering');
  for (let seed = 1; seed <= 60; seed++) {
    for (const s of buildSlots(ord, { ...DEFAULT_CONFIG, count: ord.length }, seed)) {
      const q = Q.find((x) => x.id === s.qid)!;
      assert.ok(q.parsed.type === 'ordering');
      assert.deepEqual([...s.order].sort(), q.parsed.items.map((i) => i.key).sort());
      assert.notDeepEqual(s.order, q.parsed.correct, `câu ${q.stt} seed ${seed}`);
    }
  }
});

test('trộn phương án: giữ nguyên tập nhãn, nhãn gốc không đổi, "Tất cả các ý trên" giữ nguyên vị trí', () => {
  const singles = Q.filter((q) => q.type === 'single' || q.type === 'multiple');
  const slots = buildSlots(singles, { ...DEFAULT_CONFIG, count: singles.length, shuffleOptions: true }, 11);
  let moved = 0;
  let pinnedSeen = 0;
  for (const s of slots) {
    const q = Q.find((x) => x.id === s.qid)!;
    const opts = (q.parsed as { options: { key: string; text: string }[] }).options;
    assert.deepEqual([...s.order].sort(), opts.map((o) => o.key).sort());
    if (s.order.join() !== opts.map((o) => o.key).join()) moved++;
    opts.forEach((o, i) => {
      if (/tất cả|không (có )?(đáp án|phương án|ý) nào|các (ý|đáp án|phương án) (trên|còn lại)|đều (đúng|sai)/i.test(o.text)) {
        pinnedSeen++;
        assert.equal(s.order[i], o.key, `câu ${q.stt}: "${o.text}" phải giữ vị trí`);
      }
    });
  }
  assert.ok(moved > singles.length * 0.8, 'phần lớn câu được trộn: ' + moved);
  assert.ok(pinnedSeen > 0, 'file mẫu có phương án dạng "Tất cả…"');
  // không trộn khi tắt
  const off = buildSlots(singles, { ...DEFAULT_CONFIG, count: 20, shuffleOptions: false }, 5);
  for (const s of off) {
    const q = Q.find((x) => x.id === s.qid)!;
    assert.deepEqual(s.order, (q.parsed as { options: { key: string }[] }).options.map((o) => o.key));
  }
});

test('tổng hợp kết quả: đúng/sai/bỏ trống, theo chủ đề và dạng, tự đối chiếu, tiến độ', () => {
  const pick = [byStt(1), byStt(3), byStt(4), byStt(171), byStt(528), byStt(308)];
  const slots = pick.map((q) => ({ qid: q.id, order: [] as string[] }));
  const att = newAttempt('t', 'Thử', { ...DEFAULT_CONFIG, count: 6 }, slots, 1);
  att.answers = [correctOf(pick[0]), wrongOf(pick[1]), null, correctOf(pick[3]), wrongOf(pick[4]), correctOf(pick[5])];
  att.startedAt = 1_000_000;
  att.finishedAt = 1_000_000 + 125_000;
  const qmap = new Map(Q.map((q) => [q.id, q]));
  const s = summarize(att, qmap);
  assert.equal(s.total, 6);
  assert.equal(s.graded, 6);
  assert.equal(s.correct, 3);
  assert.equal(s.wrong, 2);
  assert.equal(s.blank, 1);
  assert.equal(s.durationSec, 125);
  assert.ok(Math.abs(s.pct - 50) < 1e-9);
  assert.ok(Math.abs(s.score10 - 5) < 1e-9);
  assert.equal(s.byType.single.total, 1);
  assert.equal(s.byType.fill.wrong, 1);
  assert.equal(s.byTopic['Nhồi máu cơ tim'].total, 3);
  // tự đối chiếu: câu điền sai -> "tôi đã đúng"
  const att2 = { ...att, overrides: { 4: 'correct' as const } };
  assert.equal(verdictOf(pick[4], att2, 4), 'correct');
  assert.equal(summarize(att2, qmap).correct, 4);
  // tiến độ
  const prog = progressAfterSubmit(att, qmap, {});
  assert.equal(prog.length, 5, 'câu bỏ trống không tính là đã làm');
  const p4 = prog.find((p) => p.id === pick[4].id)!;
  assert.deepEqual([p4.attempts, p4.wrong, p4.last], [1, 1, 'wrong']);
  const fixed = progressAfterOverride(p4, pick[4], 'wrong', 'correct');
  assert.deepEqual([fixed.attempts, fixed.wrong, fixed.correct, fixed.last], [1, 0, 1, 'correct']);
});

test('câu không tự chấm không làm giảm điểm nhưng được báo là cần đối chiếu', () => {
  const u: Question = { ...byStt(1), id: 't:u', gradable: false, type: 'unknown', parsed: { type: 'unknown', options: [] } };
  const att = newAttempt('t', 'x', DEFAULT_CONFIG, [{ qid: u.id, order: [] }, { qid: byStt(1).id, order: [] }], 1);
  att.answers = ['ý kiến của tôi', correctOf(byStt(1))];
  const s = summarize(att, new Map([[u.id, u], [byStt(1).id, byStt(1)]]));
  assert.equal(s.manual, 1);
  assert.equal(s.graded, 1);
  assert.equal(s.correct, 1);
  assert.equal(s.score10, 10);
});
