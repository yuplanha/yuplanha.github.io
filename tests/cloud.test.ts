import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readXlsx } from '../src/core/xlsx';
import { analyzeWorkbook } from '../src/core/importer';
import { Cloud, parseConfig } from '../src/core/supabase';
import { applyReveal, RemoteBankRepository, RemoteDriveRepository, displayNumbers, questionToRow, rowToQuestion } from '../src/core/repos';
import { downloadBank, LocalPort, syncFromCloud, replaceRemote, uploadBank } from '../src/core/cloudSync';
import { uuid } from '../src/core/uuid';
import type { BankMeta, Question } from '../src/core/types';
import type { DriveResource } from '../src/core/drive';
import { createFakeSupabase } from './fakeSupabase';

const KEY = 'sb_publishable_abcdefghijklmnopqrstuvwxyz012345';
const URL_ = 'https://abcdefghijklmnopqrst.supabase.co';
const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
function mkCloud(fake = createFakeSupabase()) {
  const c = new Cloud((u, i) => fake.handle(u, i), mem());
  c.setConfig({ url: URL_, key: KEY });
  return { c, fake };
}

const wb = await readXlsx(new Uint8Array(fs.readFileSync(path.resolve(import.meta.dirname, 'fixtures/mau-700-cau.xlsx'))));
const parsed = analyzeWorkbook(wb).result!;
const mkLocal = (n: number) => {
  const bankId = 'b1';
  const qs: Question[] = parsed.questions.slice(0, n).map((q, i) => ({ ...q, id: `${bankId}:${i}`, order: i, bankId, uid: uuid() }));
  const meta: BankMeta = { id: bankId, name: 'Ngân hàng thử', fileName: 'a.xlsx', sheetName: 's', createdAt: 1, updatedAt: 1, questionCount: n, byType: parsed.stats.byType, needsReview: 0, topics: [], version: 1 };
  return { meta, qs };
};
function port(initial: { meta: BankMeta; qs: Question[] }[] = []): LocalPort & { banks: Map<string, { meta: BankMeta; qs: Question[] }> } {
  const banks = new Map(initial.map((b) => [b.meta.id, b]));
  return {
    banks,
    getMeta: async (id) => banks.get(id)?.meta,
    listBanks: async () => [...banks.values()].map((b) => b.meta),
    getQuestions: async (id) => banks.get(id)!.qs,
    setRemoteId: async (id, r) => void (banks.get(id)!.meta = { ...banks.get(id)!.meta, remoteId: r }),
    saveDownloaded: async (meta, qs) => (banks.set(meta.id, { meta, qs }), meta),
    overwriteCached: async (meta, qs) => void banks.set(meta.id, { meta, qs }),
    deleteBank: async (id) => void banks.delete(id),
  };
}

test('parseConfig: nhận khóa công khai, từ chối khóa bí mật và địa chỉ sai', () => {
  assert.equal(parseConfig(URL_, KEY).ok, true);
  assert.equal(parseConfig('abcdefghijklmnopqrst.supabase.co/', KEY).ok, true);
  const anon = 'x.' + Buffer.from(JSON.stringify({ role: 'anon' })).toString('base64url') + '.y';
  const svc = 'x.' + Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url') + '.y';
  assert.equal(parseConfig(URL_, anon).ok, true);
  const r1 = parseConfig(URL_, svc);
  assert.ok(!r1.ok && /BÍ MẬT/.test(r1.error));
  const r2 = parseConfig(URL_, 'sb_secret_abcdefghijklmnop');
  assert.ok(!r2.ok && /BÍ MẬT/.test(r2.error));
  assert.equal(parseConfig('https://supabase.com/dashboard/project/abc', KEY).ok, false);
  assert.equal(parseConfig('http://abcdefghijklmnopqrst.supabase.co', KEY).ok, false);
  assert.equal(parseConfig(URL_, 'khong-phai-khoa').ok, false);
  assert.equal(parseConfig('', KEY).ok, false);
});

test('đăng nhập: sai mật khẩu báo tiếng Việt; admin và user được nhận đúng vai trò từ máy chủ', async () => {
  const { c, fake } = mkCloud();
  fake.addUser('admin@x.vn', 'matkhau1', 'admin');
  fake.addUser('user@x.vn', 'matkhau2', 'user');
  await assert.rejects(c.signIn('admin@x.vn', 'sai'), /Sai email hoặc mật khẩu/);
  await c.signIn('admin@x.vn', 'matkhau1');
  assert.equal(c.getState().role, 'admin');
  assert.equal(c.getState().email, 'admin@x.vn');
  await c.signOut();
  assert.equal(c.getState().signedIn, false);
  assert.equal(c.getState().role, null);
  await c.signIn('user@x.vn', 'matkhau2');
  assert.equal(c.getState().role, 'user');
});

test('đăng ký: yêu cầu xác nhận email; chưa xác nhận thì không đăng nhập được', async () => {
  const { c } = mkCloud();
  assert.equal(await c.signUp('moi@x.vn', 'matkhau3'), 'confirm-email');
  await assert.rejects(c.signIn('moi@x.vn', 'matkhau3'), /chưa được xác nhận/);
  await assert.rejects(c.signUp('moi@x.vn', 'matkhau3'), /đã được đăng ký/);
});

test('phiên tự làm mới khi sắp hết hạn; mọi yêu cầu đều dùng khóa công khai, không có khóa khác', async () => {
  const fake = createFakeSupabase({ expiresIn: 30 });
  const seen = new Set<string>();
  const c = new Cloud((u, i) => ((seen.add(new Headers(i?.headers as Record<string, string>).get('apikey') ?? '')), fake.handle(u, i)), mem());
  c.setConfig({ url: URL_, key: KEY });
  fake.addUser('a@x.vn', 'matkhau1', 'admin');
  await c.signIn('a@x.vn', 'matkhau1');
  const before = fake.log.filter((l) => l.path.includes('refresh_token')).length;
  await c.rest('/question_banks?select=id');
  assert.ok(fake.log.filter((l) => l.path.includes('refresh_token')).length > before);
  assert.deepEqual([...seen], [KEY]);
});

const mkRes = (i: number, pub = true): DriveResource => ({ id: uuid(), title: 'T' + i, description: '', topic: 'x', resourceType: 'file', driveUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp12345/view', createdAt: i, updatedAt: i, isPublished: pub, displayOrder: i });

test('Drive trên Supabase: Admin ghi được; người dùng chỉ đọc tài liệu công khai và không ghi/xóa được', async () => {
  const fake = createFakeSupabase();
  fake.addUser('a@x.vn', 'matkhau1', 'admin');
  fake.addUser('u@x.vn', 'matkhau2', 'user');
  const { c: admin } = mkCloud(fake);
  const { c: user } = mkCloud(fake);
  await admin.signIn('a@x.vn', 'matkhau1');
  await user.signIn('u@x.vn', 'matkhau2');
  const ra = new RemoteDriveRepository(admin);
  const ru = new RemoteDriveRepository(user);
  const pub = mkRes(1);
  const hidden = mkRes(2, false);
  await ra.putMany([pub, hidden]);
  assert.equal((await ra.list()).length, 2);
  assert.deepEqual((await ru.list()).map((r) => r.id), [pub.id]);
  await assert.rejects(ru.put(mkRes(3)), /không có quyền/);
  await assert.rejects(ru.remove(pub.id), /không có quyền/);
  await ra.put({ ...pub, title: 'Đã sửa' });
  assert.equal((await ra.list()).find((r) => r.id === pub.id)!.title, 'Đã sửa');
  // insertMissing không ghi đè
  await ra.insertMissing([{ ...pub, title: 'Không được đè' }, mkRes(9)]);
  assert.equal((await ra.list()).find((r) => r.id === pub.id)!.title, 'Đã sửa');
  await ra.remove(hidden.id);
  assert.equal((await ra.list()).length, 2);
});

test('đọc theo trang: hơn 1000 dòng vẫn lấy đủ', async () => {
  const fake = createFakeSupabase();
  fake.addUser('a@x.vn', 'matkhau1', 'admin');
  const { c } = mkCloud(fake);
  await c.signIn('a@x.vn', 'matkhau1');
  const { toRow } = await import('../src/core/drive');
  for (let i = 0; i < 1203; i++) fake.tables.drive_resources.push(toRow(mkRes(i)));
  assert.equal((await new RemoteDriveRepository(c).list()).length, 1203);
});

test('ánh xạ câu hỏi: khứ hồi giữ nguyên nội dung, uid, số hiển thị và STT gốc; số hiển thị trùng thì dùng thứ tự', () => {
  const { qs } = mkLocal(20);
  const nums = displayNumbers(qs);
  const row = questionToRow(qs[3], uuid(), nums[3]);
  const back = rowToQuestion(row, 'bNew');
  assert.equal(back.uid, qs[3].uid);
  assert.equal(back.text, qs[3].text);
  assert.deepEqual(back.parsed, qs[3].parsed);
  assert.equal(back.stt, qs[3].stt);
  assert.equal(back.id, 'bNew:3');
  const dup = qs.map((q) => ({ ...q, displayNo: 5 }));
  assert.deepEqual(displayNumbers(dup), dup.map((q) => q.order + 1));
  assert.throws(() => questionToRow({ ...qs[0], uid: undefined } as Question, uuid(), 1), /mã nội bộ/);
});

test('đẩy ngân hàng lên Supabase: đủ số câu; chạy lại không gửi lại; thêm câu thì chỉ gửi câu mới; không nhân bản ngân hàng', async () => {
  const fake = createFakeSupabase();
  fake.addUser('a@x.vn', 'matkhau1', 'admin');
  const { c } = mkCloud(fake);
  await c.signIn('a@x.vn', 'matkhau1');
  const remote = new RemoteBankRepository(c);
  const local = mkLocal(250);
  const lp = port([local]);
  const prog: number[] = [];
  const r1 = await uploadBank('b1', lp, remote, (d) => prog.push(d));
  assert.equal(r1.createdBank, true);
  assert.equal(r1.sent, 250);
  assert.equal(r1.remoteCount, 250);
  assert.equal(r1.ok, true);
  assert.deepEqual(prog.slice(-1), [250]);
  assert.equal(fake.tables.questions.length, 250);
  assert.equal(lp.banks.get('b1')!.meta.remoteId, r1.remoteId);
  // chạy lại
  const r2 = await uploadBank('b1', lp, remote);
  assert.equal(r2.createdBank, false);
  assert.equal(r2.sent, 0);
  assert.equal(r2.alreadyThere, 250);
  assert.equal(fake.tables.question_banks.length, 1);
  // bổ sung 10 câu cục bộ
  const extra: Question[] = parsed.questions.slice(250, 260).map((q, i) => ({ ...q, id: `b1:${250 + i}`, order: 250 + i, bankId: 'b1', uid: uuid(), displayNo: 251 + i }));
  lp.banks.get('b1')!.qs = [...lp.banks.get('b1')!.qs, ...extra];
  const r3 = await uploadBank('b1', lp, remote);
  assert.equal(r3.sent, 10);
  assert.equal(r3.remoteCount, 260);
  assert.equal(fake.tables.questions.length, 260);
  assert.ok(fake.tables.import_history.length >= 2);
});

test('đẩy bị gián đoạn giữa chừng thì lần sau chạy tiếp, không tạo ngân hàng thứ hai', async () => {
  const fake = createFakeSupabase();
  fake.addUser('a@x.vn', 'matkhau1', 'admin');
  const { c } = mkCloud(fake);
  await c.signIn('a@x.vn', 'matkhau1');
  const remote = new RemoteBankRepository(c);
  const lp = port([mkLocal(230)]);
  let calls = 0;
  const orig = remote.insertQuestions.bind(remote);
  remote.insertQuestions = async (rows) => {
    if (++calls === 2) throw new Error('mất mạng');
    return orig(rows);
  };
  await assert.rejects(uploadBank('b1', lp, remote), /mất mạng/);
  assert.equal(fake.tables.questions.length, 100);
  remote.insertQuestions = orig;
  const r = await uploadBank('b1', lp, remote);
  assert.equal(r.sent, 130);
  assert.equal(r.remoteCount, 230);
  assert.equal(fake.tables.question_banks.length, 1);
});

test('người dùng thường không đẩy được (RLS); không có gì bị tạo ra', async () => {
  const fake = createFakeSupabase();
  fake.addUser('u@x.vn', 'matkhau2', 'user');
  const { c } = mkCloud(fake);
  await c.signIn('u@x.vn', 'matkhau2');
  await assert.rejects(uploadBank('b1', port([mkLocal(10)]), new RemoteBankRepository(c)), /không có quyền/);
  assert.equal(fake.tables.question_banks.length, 0);
});

test('tải ngân hàng về máy khác: đủ câu, cùng uid; tải lần hai bị từ chối (không đè); ngân hàng cũ trong máy giữ nguyên', async () => {
  const fake = createFakeSupabase();
  fake.addUser('a@x.vn', 'matkhau1', 'admin');
  fake.addUser('u@x.vn', 'matkhau2', 'user');
  const { c: admin } = mkCloud(fake);
  await admin.signIn('a@x.vn', 'matkhau1');
  const local = mkLocal(120);
  const r = await uploadBank('b1', port([local]), new RemoteBankRepository(admin));
  await new RemoteBankRepository(admin).setPublished(r.remoteId, true);
  const { c: user } = mkCloud(fake);
  await user.signIn('u@x.vn', 'matkhau2');
  await user.loadRole();
  const userRemote = new RemoteBankRepository(user);
  const list = await userRemote.listBanks();
  assert.equal(list[0].questionCount, 120);
  const mine = mkLocal(5);
  mine.meta = { ...mine.meta, id: 'mine', name: 'Của tôi' };
  mine.qs = mine.qs.map((q, i) => ({ ...q, id: `mine:${i}`, bankId: 'mine' }));
  const lp2 = port([mine]);
  const d = await downloadBank(r.remoteId, lp2, userRemote, () => 'bDown');
  assert.equal(d.total, 120);
  assert.equal(lp2.banks.size, 2);
  assert.equal(lp2.banks.get('mine')!.qs.length, 5); // ngân hàng cũ nguyên vẹn
  const down = lp2.banks.get('bDown')!;
  assert.equal(down.meta.remoteId, r.remoteId);
  assert.equal(down.meta.questionCount, 120);
  assert.deepEqual(down.qs.map((q) => q.uid), local.qs.map((q) => q.uid));
  assert.deepEqual(down.qs.map((q) => q.text), local.qs.map((q) => q.text));
  assert.ok(down.qs.every((q) => q.locked && q.explanation === '' && q.answerRaw === ''), 'người dùng thường không nhận đáp án');
  await assert.rejects(downloadBank(r.remoteId, lp2, userRemote, () => 'bDown2'), /đã có trong máy/);
  assert.equal(lp2.banks.size, 2);
});

test('cấu hình dựng sẵn bị KHÓA: tự kết nối, không ghi đè được từ trình duyệt, cấu hình lưu sẵn bị bỏ qua và xóa', () => {
  const def = { url: URL_, key: KEY };
  const c = new Cloud(undefined, mem(), undefined, def);
  assert.equal(c.getState().configured, true);
  assert.equal(c.usingBuiltIn(), true);
  c.setConfig({ url: 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co', key: KEY }); // thử ghi đè: bị bỏ qua
  assert.equal(c.usingBuiltIn(), true);
  assert.equal(c.getConfig()!.url, URL_);
  c.setConfig(null);
  assert.equal(c.usingBuiltIn(), true);
  assert.equal(new Cloud(undefined, mem()).getState().configured, false);
  // trình duyệt đã lưu sẵn cấu hình khác (do bản cũ cho nhập tay) → bị bỏ qua và xóa
  const st = mem();
  st.setItem('cloudConfig', JSON.stringify({ url: 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co', key: KEY }));
  const c2 = new Cloud(undefined, st, undefined, def);
  assert.equal(c2.getConfig()!.url, URL_);
  assert.equal(st.getItem('cloudConfig'), null);
});

test('truy cập công khai: khách thấy ngân hàng đã công khai, KHÔNG có đáp án; đáp án chỉ lấy qua reveal; khách không ghi/đọc dữ liệu riêng', async () => {
  const fake = createFakeSupabase();
  fake.addUser('a@x.vn', 'matkhau1', 'admin');
  const { c: admin } = mkCloud(fake);
  await admin.signIn('a@x.vn', 'matkhau1');
  const adminRepo = new RemoteBankRepository(admin);
  const local = mkLocal(40);
  const up = await uploadBank('b1', port([local]), adminRepo);
  const { c: guest } = mkCloud(fake); // không đăng nhập
  const g = new RemoteBankRepository(guest);
  assert.deepEqual(await g.listBanks(), [], 'ngân hàng ẩn thì khách không thấy');
  await adminRepo.setPublished(up.remoteId, true);
  const list = await g.listBanks();
  assert.equal(list.length, 1);
  assert.equal(list[0].questionCount, 40);
  const qs = await g.getQuestions(up.remoteId, 'g1');
  assert.equal(qs.length, 40);
  const raw = JSON.stringify(qs);
  assert.ok(qs.every((q) => q.locked && q.explanation === '' && q.citation === '' && q.answerRaw === ''));
  const secret = local.qs.find((q) => q.explanation)!;
  assert.ok(!raw.includes(secret.explanation), 'giải thích không được lộ');
  // đáp án chỉ qua reveal
  const ans = await g.reveal(qs.slice(0, 5).map((q) => q.uid!));
  assert.equal(ans.size, 5);
  const q0 = applyReveal(qs[0], ans.get(qs[0].uid!)!);
  assert.deepEqual(q0.parsed, local.qs[0].parsed);
  assert.equal(q0.explanation, local.qs[0].explanation);
  // khách không đọc bảng gốc, không ghi, không đọc dữ liệu cá nhân
  await assert.rejects(guest.rest('/questions?select=*'));
  await assert.rejects(guest.rest('/profiles?select=*'));
  await assert.rejects(guest.rest('/question_banks', { method: 'POST', body: JSON.stringify({ id: uuid(), name: 'x' }) }));
  await assert.rejects(guest.rest(`/question_banks?id=eq.${up.remoteId}`, { method: 'DELETE' }));
  // ẩn lại thì reveal cũng không trả gì
  await adminRepo.setPublished(up.remoteId, false);
  assert.equal((await g.reveal([qs[0].uid!])).size, 0);
  // đồng bộ cho khách: tải về bộ nhớ đệm không đáp án
  await adminRepo.setPublished(up.remoteId, true);
  const lp = port();
  const rep = await syncFromCloud(lp, g);
  assert.equal(rep.downloaded, 1);
  assert.equal([...lp.banks.values()][0].meta.locked, true);
  // Admin không được đẩy bản không đáp án lên cloud
  const [lockedBank] = [...lp.banks.values()];
  await assert.rejects(uploadBank(lockedBank.meta.id, lp, adminRepo), /chưa có đáp án/);
  // Admin đăng nhập: đồng bộ lại sẽ thay bản không đáp án bằng bản đầy đủ
  const rep2 = await syncFromCloud(lp, adminRepo, true);
  assert.equal(rep2.updated, 1);
  assert.ok(![...lp.banks.values()][0].qs.some((q) => q.locked));
  assert.equal([...lp.banks.values()][0].qs[0].explanation, local.qs[0].explanation);
});

test('Admin thay thế ngân hàng trên cloud: thêm câu mới, gỡ câu không còn, số lượng khớp', async () => {
  const fake = createFakeSupabase();
  fake.addUser('a@x.vn', 'matkhau1', 'admin');
  const { c: admin } = mkCloud(fake);
  await admin.signIn('a@x.vn', 'matkhau1');
  const repo = new RemoteBankRepository(admin);
  const local = mkLocal(30);
  const lp = port([local]);
  await uploadBank('b1', lp, repo);
  const b = lp.banks.get('b1')!;
  const kept = b.qs.slice(0, 20);
  const fresh = mkLocal(35).qs.slice(30).map((q, i) => ({ ...q, id: `b1:${20 + i}`, order: 20 + i }));
  b.qs = [...kept, ...fresh];
  b.meta = { ...b.meta, questionCount: 25, version: 2 };
  const r = await replaceRemote('b1', lp, repo);
  assert.equal(r.remoteCount, 25);
  assert.equal(r.removed, 10);
  assert.equal(r.added, 5);
  assert.ok(r.ok);
});

test('xóa ngân hàng: xóa thật trên cloud theo UUID (kèm câu hỏi), ngân hàng khác nguyên vẹn, bản đệm không sống lại; người thường không xóa được', async () => {
  const fake = createFakeSupabase();
  fake.addUser('a@x.vn', 'matkhau1', 'admin');
  fake.addUser('u@x.vn', 'matkhau2', 'user');
  const { c: admin } = mkCloud(fake);
  await admin.signIn('a@x.vn', 'matkhau1');
  const repo = new RemoteBankRepository(admin);
  const A = mkLocal(20); const B = mkLocal(30);
  B.meta = { ...B.meta, id: 'b2', name: 'B' }; B.qs = B.qs.map((q, i) => ({ ...q, id: `b2:${i}`, bankId: 'b2', uid: uuid() }));
  const lp = port([A, B]);
  const ra = await uploadBank('b1', lp, repo);
  const rb = await uploadBank('b2', lp, repo);
  await repo.setPublished(ra.remoteId, true); await repo.setPublished(rb.remoteId, true);
  // người thường không xóa được
  const { c: user } = mkCloud(fake); await user.signIn('u@x.vn', 'matkhau2'); await user.loadRole();
  await assert.rejects(new RemoteBankRepository(user).deleteBank(ra.remoteId), /quyền|không xóa/);
  assert.equal(fake.tables.question_banks.length, 2);
  // admin xóa A
  await repo.deleteBank(ra.remoteId);
  assert.equal(fake.tables.question_banks.length, 1);
  assert.equal(fake.tables.questions.length, 30);
  assert.ok(fake.tables.questions.every((q) => q.bank_id === rb.remoteId));
  // máy khác còn bản đệm của A: đồng bộ phải gỡ A, giữ B
  const rep = await syncFromCloud(lp, repo, true);
  assert.deepEqual(rep.removed, ['Ngân hàng thử']);
  assert.deepEqual([...lp.banks.keys()], ['b2']);
  assert.equal(lp.banks.get('b2')!.qs.length, 30);
  await assert.rejects(repo.deleteBank(ra.remoteId), /không xóa/); // đã mất rồi
});
