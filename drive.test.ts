import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDraft, filterResources, fromRow, moveResource, sanitizeResource, toRow, validateDriveUrl, type DriveResource } from '../src/core/drive';
import { buildBackup, parseBackup, planImport, localStateFrom } from '../src/core/backup';
import { uuid } from '../src/core/uuid';

const ID = '1AbCdEfGhIjKlMnOp12345';

test('validateDriveUrl: nhận đúng tệp, thư mục, Docs/Sheets/Slides/Forms, giữ nguyên liên kết gốc', () => {
  const ok: [string, string][] = [
    [`https://drive.google.com/file/d/${ID}/view?usp=sharing`, 'file'],
    [`https://drive.google.com/file/u/0/d/${ID}/view`, 'file'],
    [`https://drive.google.com/open?id=${ID}`, 'file'],
    [`https://drive.google.com/drive/folders/${ID}?usp=sharing`, 'folder'],
    [`https://drive.google.com/drive/u/1/folders/${ID}`, 'folder'],
    [`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`, 'sheet'],
    [`https://docs.google.com/document/d/${ID}/edit`, 'doc'],
    [`https://docs.google.com/presentation/d/${ID}/edit`, 'slides'],
    [`https://docs.google.com/forms/d/e/${ID}/viewform`, 'form'],
  ];
  for (const [u, kind] of ok) {
    const r = validateDriveUrl('  ' + u + ' ');
    assert.equal(r.ok, true, u);
    if (r.ok) {
      assert.equal(r.kind, kind, u);
      assert.equal(r.url, u); // không viết lại
    }
  }
});

test('validateDriveUrl: chặn javascript:, http, tên miền giả, user:pass@, cổng lạ, đường dẫn không phải tệp', () => {
  const bad = [
    '',
    'javascript:alert(1)',
    'data:text/html,<script>1</script>',
    `http://drive.google.com/file/d/${ID}/view`,
    `https://drive.google.com.evil.com/file/d/${ID}/view`,
    `https://evil.com/drive.google.com/file/d/${ID}/view`,
    `https://user:pw@drive.google.com/file/d/${ID}/view`,
    `https://drive.google.com:8443/file/d/${ID}/view`,
    'https://drive.google.com/',
    'https://drive.google.com/file/d/short/view',
    `https://docs.google.com/unknown/d/${ID}`,
    'https://example.com/x',
    'khong phai url',
  ];
  for (const u of bad) assert.equal(validateDriveUrl(u).ok, false, u);
});

test('checkDraft: tiêu đề bắt buộc, loại tự nhận diện, mô tả giới hạn', () => {
  const d = { title: ' Tim ', description: '', topic: ' A ', resourceType: 'auto' as const, driveUrl: `https://drive.google.com/file/d/${ID}/view`, isPublished: true };
  const r = checkDraft(d);
  assert.equal(r.ok && r.value.title, 'Tim');
  assert.equal(r.ok && r.value.resourceType, 'file');
  assert.equal(r.ok && r.value.topic, 'A');
  assert.equal(checkDraft({ ...d, title: ' ' }).ok, false);
  assert.equal(checkDraft({ ...d, driveUrl: 'https://x.com' }).ok, false);
  assert.equal(checkDraft({ ...d, description: 'x'.repeat(1001) }).ok, false);
});

const mk = (i: number, over: Partial<DriveResource> = {}): DriveResource => ({
  id: 'r' + i, title: 'Tài liệu ' + i, description: '', topic: i % 2 ? 'Tim' : 'Phổi', resourceType: 'file',
  driveUrl: `https://drive.google.com/file/d/${ID}/view`, createdAt: i, updatedAt: i, isPublished: true, displayOrder: i, ...over,
});

test('lọc: người dùng chỉ thấy tài liệu công khai; tìm không dấu; lọc chủ đề/loại; sắp theo displayOrder', () => {
  const list = [mk(0), mk(1, { isPublished: false }), mk(2, { title: 'Điện tâm đồ', resourceType: 'sheet' }), mk(3)];
  const f = { q: '', topic: '', type: '' as const, publishedOnly: true };
  assert.deepEqual(filterResources(list, f).map((r) => r.id), ['r0', 'r2', 'r3']);
  assert.equal(filterResources(list, { ...f, publishedOnly: false }).length, 4);
  assert.deepEqual(filterResources(list, { ...f, q: 'dien tam do' }).map((r) => r.id), ['r2']);
  assert.deepEqual(filterResources(list, { ...f, type: 'sheet' }).map((r) => r.id), ['r2']);
  assert.deepEqual(filterResources(list, { ...f, topic: 'Tim' }).map((r) => r.id), ['r3']);
});

test('moveResource đánh lại thứ tự liên tục; ở biên thì không đổi', () => {
  const list = [mk(0), mk(1), mk(2)];
  assert.deepEqual(moveResource(list, 'r2', -1).map((r) => r.id), ['r0', 'r2', 'r1']);
  assert.deepEqual(moveResource(list, 'r0', -1).map((r) => r.id), ['r0', 'r1', 'r2']);
  assert.deepEqual(moveResource(list, 'r1', 1).map((r) => r.displayOrder), [0, 1, 2]);
});

test('ánh xạ Supabase: toRow/fromRow khứ hồi; sanitize loại bản ghi có liên kết độc hại', () => {
  const r = mk(5, { description: 'm', topic: 't' });
  assert.deepEqual(fromRow(toRow(r)), r);
  assert.equal(toRow(mk(1)).description, null);
  assert.equal(sanitizeResource({ ...r, driveUrl: 'javascript:alert(1)' }), null);
  assert.equal(sanitizeResource({ ...r, title: '  ' }), null);
  assert.deepEqual(sanitizeResource(r), r);
});

test('uuid: dạng v4, không trùng', () => {
  const s = new Set(Array.from({ length: 2000 }, () => uuid()));
  assert.equal(s.size, 2000);
  for (const u of s) assert.match(u, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('sao lưu: chứa lịch sử nhập và Drive, đọc lại sạch, khôi phục gộp không nhân đôi', () => {
  const q = { id: 'b1:0', bankId: 'b1', order: 0, stt: 1, text: 'Hỏi', optionsRaw: '', answerRaw: 'A', explanation: '', citation: '', topic: 't', topicAuto: 't', type: 'single', gradable: true, issues: [], hash: 'h', parsed: { type: 'single', options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }], correct: 'A' } } as any;
  const meta = { id: 'b1', name: 'NH', fileName: 'f', sheetName: 's', createdAt: 1, updatedAt: 1, questionCount: 1, byType: {}, needsReview: 0, topics: [] } as any;
  const imp = { id: 'i1', bankId: 'b1', bankName: 'NH', mode: 'create', at: 1, fileName: 'f', total: 1, added: 1, exact: 0, review: 0, invalid: 0, skipped: 0, topicsAdded: [], versionAfter: 1 };
  const raw = { banks: [meta], questions: [q], attempts: [], progress: [], settings: {}, imports: [imp], drive: [mk(1), mk(2)] } as any;
  const text = JSON.stringify(buildBackup(raw));
  const p = parseBackup(text);
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.equal(p.backup.imports?.length, 1);
  assert.equal(p.backup.drive?.length, 2);
  const merged = planImport(p.backup, localStateFrom(raw), 'merge', (x) => x + 'N');
  assert.equal(merged.drive.length, 0); // đã có sẵn, không nhân đôi
  assert.equal(merged.imports.length, 0);
  const empty = planImport(p.backup, localStateFrom({ ...raw, banks: [], questions: [], imports: [], drive: [] }), 'merge', (x) => x + 'N');
  assert.equal(empty.drive.length, 2);
  assert.equal(empty.imports.length, 1);
  // sao lưu một phần (chọn ngân hàng) không kèm Drive
  assert.equal(buildBackup(raw, ['b1']).drive, undefined);
  // liên kết độc hại trong file sao lưu bị loại
  const evil = JSON.parse(text);
  evil.drive[0].driveUrl = 'javascript:alert(1)';
  const pe = parseBackup(JSON.stringify(evil));
  assert.ok(pe.ok && pe.backup.drive?.length === 1 && pe.warnings.some((w) => /Drive/.test(w)));
});
