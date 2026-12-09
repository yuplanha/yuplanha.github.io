import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readXlsx, ImportError } from '../src/core/xlsx';
import { analyzeWorkbook, parseSheet, manualLayout } from '../src/core/importer';
import { classify } from '../src/core/classify';
import { makeXlsx } from './helpers/makeXlsx';
import type { ImportResult, Question } from '../src/core/types';

const FIX = path.resolve(import.meta.dirname, 'fixtures');
const sample = fs.readFileSync(path.join(FIX, 'mau-700-cau.xlsx'));
const truth: string[][] = JSON.parse(fs.readFileSync(path.join(FIX, 'truth-openpyxl.json'), 'utf8'));

const load = async () => {
  const wb = await readXlsx(new Uint8Array(sample));
  const a = analyzeWorkbook(wb);
  assert.ok(a.result);
  return { wb, r: a.result as ImportResult, a };
};
const byStt = (r: ImportResult, n: number) => r.questions.find((q) => q.stt === n)!;

test('đọc xlsx: từng ô khớp 100% với bản đọc độc lập (openpyxl)', async () => {
  const { wb } = await load();
  const rows = wb.sheets[0].rows;
  assert.equal(wb.sheets[0].name, 'Câu hỏi');
  let diff = 0;
  for (let r = 0; r < truth.length; r++) for (let c = 0; c < 6; c++) if ((rows[r][c] ?? '') !== truth[r][c]) diff++;
  assert.equal(diff, 0);
});

test('nhận diện sheet "Câu hỏi" và ánh xạ 6 cột theo tiêu đề', async () => {
  const { r } = await load();
  assert.equal(r.layout.method, 'sheet-name');
  assert.deepEqual(r.layout.columns, { stt: 0, question: 1, options: 2, answer: 3, explanation: 4, citation: 5 });
});

test('import đúng 700 câu, STT 1..700, không lỗi/cảnh báo, không mất dữ liệu', async () => {
  const { r } = await load();
  assert.equal(r.stats.total, 700);
  assert.deepEqual(r.questions.map((q) => q.stt), Array.from({ length: 700 }, (_, i) => i + 1));
  assert.equal(r.stats.errors, 0);
  assert.equal(r.stats.warnings, 0);
  assert.equal(r.stats.needsReview, 0);
  assert.equal(r.stats.gradable, 700);
  // nguyên văn: câu hỏi, lựa chọn, đáp án, giải thích, trích dẫn không bị đổi (chỉ cắt khoảng trắng đầu/cuối)
  r.questions.forEach((q, i) => {
    const t = truth[i + 1];
    assert.equal(q.text, t[1].trim(), `câu ${q.stt} nội dung`);
    assert.equal(q.optionsRaw, t[2].trim(), `câu ${q.stt} lựa chọn`);
    assert.equal(q.answerRaw, t[3].trim(), `câu ${q.stt} đáp án`);
    assert.equal(q.explanation, t[4].trim(), `câu ${q.stt} giải thích`);
    assert.equal(q.citation, t[5].trim(), `câu ${q.stt} trích dẫn`);
    assert.ok(q.explanation.length > 0 && q.citation.length > 0);
  });
});

test('phân bố dạng câu hỏi khớp số liệu đếm độc lập', async () => {
  const { r } = await load();
  assert.deepEqual(r.stats.byType, { single: 473, multiple: 101, truefalse: 70, matching: 28, ordering: 21, fill: 7, unknown: 0 });
});

test('nhận diện 7 nhóm nội dung chính (+1 nhóm nhỏ 1 câu)', async () => {
  const { r } = await load();
  const main = r.stats.topics.filter((t) => t.count >= 5);
  assert.equal(main.length, 7);
  const m = Object.fromEntries(r.stats.topics.map((t) => [t.name, t.count]));
  assert.deepEqual(m, {
    'Nhồi máu cơ tim': 100,
    COPD: 100,
    'Hen phế quản': 100,
    'Hội chứng thiếu máu': 100,
    'Suy tim': 100,
    'Tăng huyết áp': 100,
    'Hội chứng thận hư': 99,
    'Suy thận mạn': 1,
  });
});

test('câu 1: một đáp án', async () => {
  const { r } = await load();
  const q = byStt(r, 1);
  assert.equal(q.type, 'single');
  assert.ok(q.parsed.type === 'single');
  assert.equal(q.parsed.correct, 'C');
  assert.deepEqual(q.parsed.options.map((o) => o.key), ['A', 'B', 'C', 'D']);
});

test('câu 3: nhiều đáp án', async () => {
  const { r } = await load();
  const q = byStt(r, 3);
  assert.ok(q.parsed.type === 'multiple');
  assert.deepEqual(q.parsed.correct, ['A', 'B', 'C']);
  assert.equal(q.parsed.options.length, 5);
});

test('câu 4: đúng/sai từng nhận định', async () => {
  const { r } = await load();
  const q = byStt(r, 4);
  assert.ok(q.parsed.type === 'truefalse');
  assert.deepEqual(q.parsed.correct, { A: true, B: false, C: true, D: false });
  assert.equal(q.parsed.statements.length, 4);
});

test('câu 171: sắp xếp trình tự', async () => {
  const { r } = await load();
  const q = byStt(r, 171);
  assert.ok(q.parsed.type === 'ordering');
  assert.deepEqual(q.parsed.correct, ['C', 'B', 'A', 'D', 'E']);
  assert.equal(q.parsed.items.length, 5);
});

test('câu 308: ghép cặp', async () => {
  const { r } = await load();
  const q = byStt(r, 308);
  assert.ok(q.parsed.type === 'matching');
  assert.deepEqual(q.parsed.correct, { '1': 'C', '2': 'D', '3': 'A', '4': 'B' });
  assert.deepEqual(q.parsed.left.map((o) => o.key), ['1', '2', '3', '4']);
  assert.deepEqual(q.parsed.right.map((o) => o.key), ['A', 'B', 'C', 'D']);
  assert.equal(q.parsed.rightSource, 'options');
});

test('câu 528 và 693: điền khuyết không có lựa chọn', async () => {
  const { r } = await load();
  const a = byStt(r, 528);
  assert.ok(a.parsed.type === 'fill');
  assert.equal(a.parsed.blankCount, 2);
  assert.deepEqual(a.parsed.correct, ['Đêm', 'gắng sức']);
  const b = byStt(r, 693);
  assert.ok(b.parsed.type === 'fill');
  assert.equal(b.parsed.blankCount, 2);
  assert.deepEqual(b.parsed.correct, ['3', '6']);
});

test('các dạng đặc biệt trong file mẫu: điền 1 chỗ trống chứa "×", điền 3 giá trị dạng a/b, ghép với chú giải, sắp xếp nhãn (n)', async () => {
  const { r } = await load();
  const f604 = byStt(r, 604).parsed;
  assert.ok(f604.type === 'fill');
  assert.deepEqual(f604.correct, ['Cung lượng tim', 'sức cản ngoại vi']);
  const f675 = byStt(r, 675).parsed;
  assert.ok(f675.type === 'fill');
  assert.deepEqual(f675.correct, ['130', '80', '120', '70', '140', '90']);
  assert.equal(f675.blankCount, 6);
  const f557 = byStt(r, 557).parsed;
  assert.ok(f557.type === 'fill');
  assert.deepEqual(f557.correct, ['4,5', '5', '16', '120']);
  const m555 = byStt(r, 555).parsed;
  assert.ok(m555.type === 'matching');
  assert.equal(m555.rightSource, 'legend');
  assert.deepEqual(m555.correct, { '1': 'C', '2': 'P', '3': 'C', '4': 'P', '5': 'C', '6': 'P' });
  const o405 = byStt(r, 405).parsed;
  assert.ok(o405.type === 'ordering');
  assert.deepEqual(o405.correct, ['2', '3', '1']);
  const o423 = byStt(r, 423).parsed;
  assert.ok(o423.type === 'ordering');
  assert.deepEqual(o423.correct, ['B', 'C', 'A']);
  // câu 211 có đáp án "A" với lựa chọn Đúng/Sai vẫn là một đáp án
  assert.equal(byStt(r, 211).type, 'single');
});

test('mọi câu: khóa đáp án đều tồn tại trong phương án (không tự suy diễn)', async () => {
  const { r } = await load();
  for (const q of r.questions) {
    const p = q.parsed;
    if (p.type === 'single') assert.ok(p.options.some((o) => o.key === p.correct), `câu ${q.stt}`);
    if (p.type === 'multiple') for (const k of p.correct) assert.ok(p.options.some((o) => o.key === k), `câu ${q.stt}`);
    if (p.type === 'truefalse') assert.deepEqual(Object.keys(p.correct).sort(), p.statements.map((s) => s.key).sort(), `câu ${q.stt}`);
    if (p.type === 'ordering') assert.deepEqual([...p.correct].sort(), p.items.map((s) => s.key).sort(), `câu ${q.stt}`);
    if (p.type === 'matching') {
      assert.deepEqual(Object.keys(p.correct).sort(), p.left.map((s) => s.key).sort(), `câu ${q.stt}`);
      for (const v of Object.values(p.correct)) assert.ok(p.right.some((o) => o.key === v), `câu ${q.stt}`);
    }
    if (p.type === 'fill') assert.equal(p.correct.length, p.blankCount, `câu ${q.stt}`);
  }
});

test('mọi câu: phương án đã tách khớp từng dòng với cột gốc (không mất chữ)', async () => {
  const { r } = await load();
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  for (const q of r.questions) {
    const p = q.parsed;
    const opts =
      p.type === 'single' || p.type === 'multiple' ? p.options : p.type === 'truefalse' ? p.statements : p.type === 'ordering' ? p.items : p.type === 'matching' ? (p.rightSource === 'legend' ? p.left : [...p.left, ...p.right]) : [];
    if (opts.length === 0) continue;
    const rebuilt = norm(opts.map((o) => `${o.label} ${o.text}`).join(' '));
    assert.equal(rebuilt, norm(q.optionsRaw), `câu ${q.stt}`);
  }
});

// ------------------------------------------------------------ lỗi và trường hợp biên

test('file không phải xlsx: báo lỗi có hướng dẫn', async () => {
  await assert.rejects(readXlsx(new TextEncoder().encode('xin chao')), (e: ImportError) => e instanceof ImportError && e.code === 'not-xlsx' && e.hint.length > 0);
  await assert.rejects(readXlsx(new Uint8Array(0)), (e: ImportError) => e.code === 'empty-file');
  const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
  await assert.rejects(readXlsx(ole), (e: ImportError) => e.code === 'legacy-or-encrypted' && /xlsx/.test(e.hint));
});

test('cột đảo vị trí, tên sheet khác, tiêu đề ở dòng 3, sharedStrings + rich text, dòng trống', async () => {
  const rows = [
    ['Giải thích', 'Đáp án', 'Question', 'Lựa chọn', 'No.', 'Nguồn'],
    ['Vì A đúng', 'A', 'Thủ đô Việt Nam?\n(xuống dòng)', 'A. Hà Nội\nB. Huế', 1, 'Địa lý.pdf – tr.1'],
    [null, null, null, null, null, null],
    ['', 'B, C', 'Chọn các số chẵn', 'A. 1\nB. 2\nC. 4\nD. 5', 2, 'Toán.pdf'],
  ];
  const buf = await makeXlsx([{ name: 'Sheet1', rows: [['ghi chú'], ['x']] }, { name: 'Dữ liệu', rows, startRow: 3 }], { shared: true, rich: true });
  const wb = await readXlsx(buf);
  const { result, detection } = analyzeWorkbook(wb);
  assert.ok(result);
  assert.equal(detection.layout!.sheetName, 'Dữ liệu');
  assert.equal(detection.layout!.method, 'header-scan');
  assert.equal(detection.layout!.headerRow, 3);
  assert.equal(result.stats.total, 2);
  assert.equal(result.emptyRowsSkipped, 1);
  assert.equal(result.questions[0].text, 'Thủ đô Việt Nam?\n(xuống dòng)');
  assert.equal(result.questions[0].type, 'single');
  assert.equal(result.questions[1].type, 'multiple');
  assert.equal(result.questions[1].explanation, '');
  assert.ok(result.issues.some((i) => i.code === 'missing-explanation' && i.severity === 'info'));
});

test('dữ liệu bất thường được báo, không bị âm thầm xóa/sửa', async () => {
  const rows = [
    ['STT', 'Câu hỏi', 'Các lựa chọn đáp án', 'Đáp án đúng', 'Giải thích', 'Trích dẫn tài liệu'],
    [1, 'Câu ổn', 'A. a\nB. b', 'A', 'gt', 'X.pdf'],
    [1, 'Trùng STT', 'A. a\nB. b', 'B', 'gt', 'X.pdf'],
    [3, '', 'A. a\nB. b', 'A', 'gt', 'X.pdf'],
    [4, 'Thiếu đáp án', 'A. a\nB. b', '', 'gt', 'X.pdf'],
    [5, 'Đáp án ngoài phạm vi', 'A. a\nB. b', 'D', 'gt', 'X.pdf'],
    [6, 'Chọn một nhưng cột lựa chọn trống', '', 'A', 'gt', 'X.pdf'],
    [7, 'Đáp án lạ', 'A. a\nB. b', 'cả hai đều đúng', 'gt', 'X.pdf'],
    [8, 'Đúng sai lệch', 'A. a\nB. b\nC. c', 'A-Đúng; B-Sai', 'gt', 'X.pdf'],
    [9, 'Điền vào chỗ trống: …… và ……', '', 'chỉ một giá trị', 'gt', 'X.pdf'],
    ['abc', 'STT chữ', 'A. a\nB. b', 'A', 'gt', 'X.pdf'],
  ];
  const wb = await readXlsx(await makeXlsx([{ name: 'Câu hỏi', rows }]));
  const { result } = analyzeWorkbook(wb);
  assert.ok(result);
  assert.equal(result.stats.total, 10, 'không bỏ câu nào');
  const codes = (stt: number | null, row: number) => result.issues.filter((i) => i.row === row).map((i) => i.code);
  assert.ok(codes(1, 3).includes('stt-duplicate'));
  assert.ok(codes(3, 4).includes('missing-question'));
  assert.ok(codes(4, 5).includes('unknown-type'));
  assert.equal(result.questions[3].gradable, false);
  assert.equal(result.questions[4].type, 'unknown'); // D không có trong phương án
  assert.equal(result.questions[5].type, 'unknown'); // thiếu cột lựa chọn
  assert.equal(result.questions[6].type, 'unknown');
  assert.equal(result.questions[7].type, 'unknown'); // thiếu đáp án cho C
  assert.equal(result.questions[8].type, 'fill');
  assert.equal(result.questions[8].gradable, false); // không tách khớp 2 chỗ trống -> không tự chấm
  assert.ok(codes(null, 11).includes('stt-invalid'));
  // đáp án gốc luôn giữ nguyên
  assert.equal(result.questions[6].answerRaw, 'cả hai đều đúng');
  assert.equal(result.questions[4].answerRaw, 'D');
  // các câu bất thường đều không được chấm tự động
  for (const i of [2, 3, 4, 5, 6, 7, 8]) assert.equal(result.questions[i].gradable, false, `index ${i}`);
});

test('file thiếu tiêu đề nhận diện được: trả về yêu cầu ánh xạ thủ công, sau đó phân tích được', async () => {
  const rows = [
    ['a', 'b', 'c', 'd'],
    ['Câu X?', 'A. 1\nB. 2', 'A', 'giải thích'],
  ];
  const wb = await readXlsx(await makeXlsx([{ name: 'Tờ 1', rows }]));
  const { result, detection } = analyzeWorkbook(wb);
  assert.equal(result, undefined);
  assert.equal(detection.layout, null);
  assert.equal(detection.fallbackSheet, 'Tờ 1');
  const sheet = wb.sheets[0];
  const out = parseSheet(sheet, manualLayout(sheet, 1, { question: 0, options: 1, answer: 2, explanation: 3 }));
  assert.equal(out.stats.total, 1);
  assert.equal(out.questions[0].type, 'single');
});

test('classify: các định dạng đáp án khác nhau', () => {
  const o4 = 'A. a\nB. b\nC. c\nD. d';
  assert.equal(classify('q', o4, 'b').parsed.type, 'single');
  assert.equal(classify('q', o4, 'a; c').type, 'multiple');
  assert.equal(classify('q', o4, 'A,B,D').type, 'multiple');
  assert.equal(classify('q', o4, 'A-Đúng; B-Sai; C-Đúng; D-Sai').type, 'truefalse');
  assert.equal(classify('q', o4, 'A–Đ; B–S; C–Đ; D–S').type, 'truefalse');
  assert.equal(classify('q', o4, 'D -> C -> B -> A').type, 'ordering');
  assert.equal(classify('q', '1. x\n2. y\n\na. p\nb. q', '1-b; 2-a').type, 'matching');
  assert.equal(classify('q', '1. x\n2. y\na. p\nb. q', '1-b; 2-a').type, 'matching');
  assert.equal(classify('Điền: ……', '', 'abc').type, 'fill');
  const u = classify('Giải thích khái niệm X', '', 'Một đoạn văn');
  assert.equal(u.type, 'unknown');
  assert.equal(u.gradable, false);
});
