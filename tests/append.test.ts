import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readXlsx } from '../src/core/xlsx';
import { analyzeWorkbook } from '../src/core/importer';
import { classifyIncoming, dupStats, normText } from '../src/core/dedupe';
import { appendSummary, planAppend, planReplace, topicFromFileName } from '../src/core/bankops';
import { emptyProgress } from '../src/core/exam';
import { dispNo, type BankMeta, type ParsedQuestion, type Question } from '../src/core/types';

const FIX = path.resolve(import.meta.dirname, 'fixtures');
const wb = await readXlsx(new Uint8Array(fs.readFileSync(path.join(FIX, 'mau-700-cau.xlsx'))));
const parsed = analyzeWorkbook(wb).result!;
const base: ParsedQuestion[] = parsed.questions;

const mkQ = (bankId: string, qs: ParsedQuestion[]): Question[] => qs.map((q, i) => ({ ...q, id: `${bankId}:${i}`, order: i, bankId, uid: `u${i}` }));
const metaOf = (id: string, qs: Question[]): BankMeta => ({ id, name: 'NH', fileName: 'a.xlsx', sheetName: 's', createdAt: 1, updatedAt: 1, questionCount: qs.length, byType: parsed.stats.byType, needsReview: 0, topics: [] });
const existing = (n = 700) => mkQ('b1', base.slice(0, n));
const sel = (cs: { index: number; include: boolean }[]) => new Set(cs.filter((c) => c.include).map((c) => c.index));

/** 100 câu mới (đổi nội dung để chắc chắn khác) + 20 câu trùng hoàn toàn, STT bắt đầu lại từ 1 */
function incoming(newCount: number, dupCount: number): ParsedQuestion[] {
  const dups = base.slice(0, dupCount);
  const fresh = Array.from({ length: newCount }, (_, i) => {
    const q = base[i];
    return { ...q, text: `Câu hỏi hoàn toàn mới số ${i} về giải phẫu ${i * 7}`, hash: 'x' + i } as ParsedQuestion;
  });
  return [...fresh, ...dups].map((q, i) => ({ ...q, stt: i + 1, order: i }));
}

test('normText bỏ tiền tố "Câu n:" và dấu câu, giữ dấu tiếng Việt', () => {
  assert.equal(normText('Câu 5: Tim  có   mấy buồng?'), 'tim có mấy buồng');
  assert.notEqual(normText('ba'), normText('bà'));
});

test('700 + 100 mới + 20 trùng hoàn toàn => 800 câu, câu cũ nguyên vẹn', () => {
  const ex = existing();
  const inc = incoming(100, 20);
  const cands = classifyIncoming(ex.map((q) => ({ id: q.id, label: String(q.stt), q })), inc);
  const st = dupStats(cands);
  assert.equal(st.exact, 20);
  assert.equal(st.fresh, 100);
  const plan = planAppend(metaOf('b1', ex), ex, cands, sel(cands), { fileName: 'them.xlsx', importId: 'imp1', topic: { mode: 'auto', value: '' }, newUuid: (() => { let n = 0; return () => 'new' + n++; })() });
  assert.equal(plan.questions.length, 100);
  assert.equal(plan.meta.questionCount, 800);
  assert.equal(plan.record.exact, 20);
  assert.equal(plan.record.added, 100);
  assert.equal(plan.meta.version, 2);
  // câu cũ không bị đụng tới (planAppend không trả về câu cũ và không sửa chúng)
  assert.equal(ex.length, 700);
  assert.equal(ex[0].id, 'b1:0');
});

test('STT trùng 1–700 vs 1–100: id/uid khác nhau, STT gốc giữ nguyên, số hiển thị nối tiếp', () => {
  const ex = existing();
  const inc = incoming(100, 0);
  const cands = classifyIncoming(ex.map((q) => ({ id: q.id, label: String(q.stt), q })), inc);
  const plan = planAppend(metaOf('b1', ex), ex, cands, sel(cands), { fileName: 'them.xlsx', importId: 'i', topic: { mode: 'auto', value: '' } });
  const all = [...ex, ...plan.questions];
  assert.equal(new Set(all.map((q) => q.id)).size, 800);
  assert.equal(new Set(all.map((q) => q.uid)).size, 800);
  const first = plan.questions[0];
  assert.equal(first.stt, 1); // STT gốc của file bổ sung
  assert.equal(dispNo(first), 701);
  assert.equal(dispNo(plan.questions[99]), 800);
  assert.equal(first.source?.fileName, 'them.xlsx');
});

test('Bổ sung không bao giờ thêm câu trùng hoàn toàn hay không hợp lệ, kể cả khi bị ép chọn', () => {
  const ex = existing(50);
  const inc = incoming(0, 5);
  const bad = { ...base[10], text: '', hash: 'bad' } as ParsedQuestion;
  const cands = classifyIncoming(ex.map((q) => ({ id: q.id, label: String(q.stt), q })), [...inc, bad]);
  const all = new Set(cands.map((c) => c.index));
  const plan = planAppend(metaOf('b1', ex), ex, cands, all, { fileName: 'f.xlsx', importId: 'i', topic: { mode: 'auto', value: '' } });
  assert.equal(plan.questions.length, 0);
  assert.equal(cands.filter((c) => c.status === 'invalid').length, 1);
});

test('Cùng nội dung nhưng khác đáp án => conflict, mặc định không thêm, Admin chọn thì thêm', () => {
  const ex = existing(50);
  const q = base.find((x) => x.parsed.type === 'single')!;
  const exq = mkQ('b1', [q]);
  const flipped = { ...q, parsed: { ...q.parsed, correct: (q.parsed as any).options.find((o: any) => o.key !== (q.parsed as any).correct).key }, answerRaw: 'X' } as ParsedQuestion;
  const cands = classifyIncoming(exq.map((e) => ({ id: e.id, label: '1', q: e })), [flipped]);
  assert.equal(cands[0].status, 'conflict');
  assert.equal(cands[0].include, false);
  assert.equal(cands[0].canToggle, true);
  const p0 = planAppend(metaOf('b1', exq), exq, cands, sel(cands), { fileName: 'f', importId: 'i', topic: { mode: 'auto', value: '' } });
  assert.equal(p0.questions.length, 0);
  const p1 = planAppend(metaOf('b1', exq), exq, cands, new Set([0]), { fileName: 'f', importId: 'i', topic: { mode: 'auto', value: '' } });
  assert.equal(p1.questions.length, 1);
  void ex;
});

test('Gán chủ đề: có sẵn, mới, theo tên file; báo chủ đề mới', () => {
  const ex = existing(20);
  const inc = incoming(5, 0);
  const cands = classifyIncoming(ex.map((q) => ({ id: q.id, label: '', q })), inc);
  const m = metaOf('b1', ex);
  const a = planAppend(m, ex, cands, sel(cands), { fileName: 'x.xlsx', importId: 'i', topic: { mode: 'new', value: 'Chủ đề Z' } });
  assert.deepEqual(a.newTopics, ['Chủ đề Z']);
  assert.ok(a.questions.every((q) => q.topic === 'Chủ đề Z'));
  assert.equal(topicFromFileName('Giai_phau_(2).xlsx'), 'Giai phau');
});

test('appendSummary khớp kế hoạch', () => {
  const ex = existing(30);
  const inc = incoming(10, 3);
  const cands = classifyIncoming(ex.map((q) => ({ id: q.id, label: '', q })), inc);
  const s = appendSummary(metaOf('b1', ex), ex, cands, sel(cands), { fileName: 'f', importId: 'i', topic: { mode: 'auto', value: '' } });
  assert.equal(s.willAdd, 10);
  assert.equal(s.firstNo, 31);
  assert.equal(s.lastNo, 40);
});

test('planReplace: giữ tiến độ theo nội dung, id mới theo phiên bản, bài đang dở thiếu câu bị bỏ', () => {
  const ex = existing(10);
  const prog = [emptyProgress(ex[0]), emptyProgress(ex[9])];
  prog[0].favorite = true;
  const slot = (q: Question) => ({ qid: q.id } as any);
  const attempts = [
    { id: 'done', bankId: 'b1', status: 'submitted', slots: [slot(ex[0])] },
    { id: 'wip', bankId: 'b1', status: 'in-progress', slots: [slot(ex[0]), slot(ex[9])] },
  ] as any[];
  // file mới chỉ giữ 5 câu đầu
  const result = { ...parsed, questions: base.slice(0, 5), stats: { ...parsed.stats, total: 5 } };
  const plan = planReplace(metaOf('b1', ex), ex, prog, attempts, result as any, { fileName: 'moi.xlsx', importId: 'r1' });
  assert.equal(plan.questions[0].id, 'b1:v2:0');
  assert.equal(plan.questions[0].uid, 'u0'); // giữ uid nhờ khớp nội dung
  assert.equal(plan.progress.length, 1);
  assert.equal(plan.progress[0].id, 'b1:v2:0');
  assert.equal(plan.progress[0].favorite, true);
  assert.deepEqual(plan.droppedAttemptIds, ['wip']);
  assert.equal(plan.attempts.length, 1);
  assert.equal(plan.attempts[0].slots[0].qid, 'b1:v2:0');
  assert.equal(plan.meta.questionCount, 5);
});
