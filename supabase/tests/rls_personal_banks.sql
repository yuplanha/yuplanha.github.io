-- Kiểm thử RLS trên Postgres thật (không phải bản giả). Chạy sau khi đã áp dụng các migration 1..7.
-- Cách chạy cục bộ: xem README trong thư mục supabase. Mọi thứ nằm trong một transaction và bị ROLLBACK ở cuối.
\set ON_ERROR_STOP on
begin;
create schema tst; grant usage on schema tst to public;
create table tst.sub_out (sid uuid, total int, dups int); grant all on tst.sub_out to public;
create table tst.tok (t text); grant all on tst.tok to public;
create or replace function tst.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'TEST FAIL [%]: got %, want %', label, got, want; end if; raise notice 'ok  %', label; end $$;
create or replace function tst.fails(label text, stmt text) returns void language plpgsql as $$
begin begin execute stmt; exception when others then raise notice 'ok  % (bị từ chối: %)', label, sqlerrm; return; end; raise exception 'TEST FAIL [%]: lệnh đáng lẽ phải bị từ chối', label; end $$;

-- 3 tài khoản: admin, A, B
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a','a@x.vn'),('00000000-0000-0000-0000-00000000000b','b@x.vn'),('00000000-0000-0000-0000-0000000000ad','admin@x.vn');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000ad';
-- ngân hàng chung (Admin) có 1 câu
insert into public.question_banks (id, name, is_published) values ('11111111-1111-1111-1111-111111111111', 'Chung', true);
insert into public.questions (id, bank_id, sort_order, display_no, question_type, body, content_hash)
values ('99999999-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111',0,1,'single','{"text":"Câu chung","parsed":{"type":"single","correct":"A"},"explanation":"BÍ MẬT","type":"single"}','H-COMMON');

create or replace function tst.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, true); perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', uid || '@x.vn')::text, true); end $$;

-- ===== Test 1: A tạo ngân hàng Private; B không thấy
set local role authenticated; select tst.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.question_banks (id, name, owner_id, is_published) values ('aaaaaaaa-0000-0000-0000-000000000001', 'NH của A', '00000000-0000-0000-0000-00000000000a', true);
select tst.eq('A đọc ngân hàng của mình', (select count(*) from public.question_banks where id = 'aaaaaaaa-0000-0000-0000-000000000001'), 1::bigint);
select tst.eq('A không tự công khai được (is_published bị ép false)', (select is_published from public.question_banks where id = 'aaaaaaaa-0000-0000-0000-000000000001'), false);
insert into public.questions (id, bank_id, sort_order, display_no, question_type, body, content_hash)
select gen_random_uuid(), 'aaaaaaaa-0000-0000-0000-000000000001', g, g + 1, 'single',
  json_build_object('text', 'Câu A' || g, 'type', 'single', 'parsed', json_build_object('type','single','correct','B'), 'explanation', 'GIẢI THÍCH A' || g)::jsonb, 'H-A' || g
from generate_series(0, 19) g;
select tst.eq('A có 20 câu trong ngân hàng cá nhân', (select count(*) from public.questions where bank_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 20::bigint);

reset role; set local role authenticated; select tst.as_user('00000000-0000-0000-0000-00000000000b');
select tst.eq('B không thấy ngân hàng của A', (select count(*) from public.question_banks where id = 'aaaaaaaa-0000-0000-0000-000000000001'), 0::bigint);
select tst.eq('B không thấy câu hỏi của A', (select count(*) from public.questions where bank_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 0::bigint);
select tst.eq('B không đọc được câu hỏi của A qua view công khai', (select count(*) from public.public_questions where bank_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 0::bigint);
-- ===== Test 6: B thử tác động lên ngân hàng của A
do $$ declare n int; begin update public.question_banks set name = 'HACK' where id = 'aaaaaaaa-0000-0000-0000-000000000001'; get diagnostics n = row_count; perform tst.eq('B không sửa được ngân hàng của A', n, 0); end $$;
do $$ declare n int; begin delete from public.question_banks where id = 'aaaaaaaa-0000-0000-0000-000000000001'; get diagnostics n = row_count; perform tst.eq('B không xóa được ngân hàng của A', n, 0); end $$;
select tst.fails('B không chèn câu vào ngân hàng của A', $$insert into public.questions (bank_id, sort_order, display_no, question_type, body) values ('aaaaaaaa-0000-0000-0000-000000000001', 99, 99, 'single', '{}')$$);
insert into public.question_banks (id, name, owner_id) values ('bbbbbbbb-0000-0000-0000-000000000001', 'NH của B', '00000000-0000-0000-0000-00000000000a');
select tst.eq('B tạo ngân hàng với owner_id của A: bị ép thành chính B', (select owner_id from public.question_banks where id = 'bbbbbbbb-0000-0000-0000-000000000001'), '00000000-0000-0000-0000-00000000000b'::uuid);
select tst.fails('B không đổi owner_id', $$update public.question_banks set owner_id = '00000000-0000-0000-0000-00000000000a' where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$);
update public.question_banks set is_published = true, share_token = 'x', sharing_mode = 'link' where id = 'bbbbbbbb-0000-0000-0000-000000000001';
select tst.eq('B không tự đặt công khai/token bằng API', (select is_published::text || coalesce(share_token, 'null') || sharing_mode from public.question_banks where id = 'bbbbbbbb-0000-0000-0000-000000000001'), 'falsenullprivate');
select tst.fails('B không gọi set_bank_sharing trên ngân hàng của A', $$select public.set_bank_sharing('aaaaaaaa-0000-0000-0000-000000000001', 'link')$$);
select tst.fails('B không INSERT trực tiếp vào bank_submissions', $$insert into public.bank_submissions (owner_id, bank_name) values ('00000000-0000-0000-0000-00000000000b', 'x')$$);
select tst.fails('B không tự duyệt đóng góp', $$select public.review_contribution(gen_random_uuid(), array[]::uuid[], array[]::uuid[], null, '11111111-1111-1111-1111-111111111111')$$);

reset role; set local role anon;
select tst.eq('Khách không thấy ngân hàng cá nhân', (select count(*) from public.question_banks where owner_id is not null), 0::bigint);
select tst.fails('Khách không đọc bảng questions', $$select * from public.questions$$);
select tst.fails('Khách không đọc bank_submissions', $$select * from public.bank_submissions$$);

-- ===== Admin không đọc được ngân hàng cá nhân của người khác
reset role; set local role authenticated; select tst.as_user('00000000-0000-0000-0000-0000000000ad');
select tst.eq('Admin không thấy ngân hàng cá nhân của A', (select count(*) from public.question_banks where owner_id is not null), 0::bigint);
select tst.eq('Admin không thấy câu hỏi riêng của A', (select count(*) from public.questions where bank_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 0::bigint);
select tst.eq('Admin vẫn thấy ngân hàng chung', (select count(*) from public.question_banks where owner_id is null), 1::bigint);

-- ===== Test 2: A gửi 20 câu đóng góp (1 câu trùng ngân hàng chung)
reset role; set local role authenticated; select tst.as_user('00000000-0000-0000-0000-00000000000a');
update public.questions set content_hash = 'H-COMMON' where bank_id = 'aaaaaaaa-0000-0000-0000-000000000001' and sort_order = 0;
insert into tst.sub_out select * from public.submit_bank_contribution('Đóng góp của A', 'ghi chú',
  (select jsonb_agg(jsonb_build_object('topic','Chủ đề','question_type',question_type,'body',body,'content_hash',content_hash) order by sort_order) from public.questions where bank_id = 'aaaaaaaa-0000-0000-0000-000000000001'));
select tst.eq('Gửi 20 câu, phát hiện 1 câu trùng', (select total * 100 + dups from tst.sub_out), 2001);
select tst.eq('Trạng thái ban đầu Pending', (select status from public.bank_submissions limit 1), 'pending');
do $$ declare n int; begin update public.bank_submissions set status = 'approved'; get diagnostics n = row_count; perform tst.eq('A cập nhật status: không có dòng nào bị đổi', n, 0); end $$;
reset role; set local role anon;
select tst.eq('Câu chưa duyệt không xuất hiện công khai', (select count(*) from public.public_questions), 1::bigint);

-- ===== Test 3: Admin duyệt 15/20, từ chối 5
reset role; set local role authenticated; select tst.as_user('00000000-0000-0000-0000-0000000000ad');
select tst.eq('Admin thấy yêu cầu đóng góp', (select count(*) from public.bank_submissions), 1::bigint);
select tst.eq('Admin thấy 20 câu gửi lên', (select count(*) from public.submitted_questions), 20::bigint);
select tst.eq('Admin thấy cờ trùng', (select count(*) from public.submitted_questions where duplicate_of is not null), 1::bigint);
select public.review_contribution((select sid from tst.sub_out),
  (select array_agg(id) from (select id from public.submitted_questions where position between 1 and 15 order by position) x),
  (select array_agg(id) from (select id from public.submitted_questions where position not between 1 and 15 order by position) y),
  'Không phù hợp', '11111111-1111-1111-1111-111111111111');
select tst.eq('Chỉ 15 câu được thêm vào ngân hàng chung (1 + 15)', (select count(*) from public.questions where bank_id = '11111111-1111-1111-1111-111111111111'), 16::bigint);
select tst.eq('5 câu còn lại bị ghi nhận chưa duyệt', (select count(*) from public.submitted_questions where status = 'rejected'), 5::bigint);
select tst.eq('Trạng thái Partially approved', (select status from public.bank_submissions limit 1), 'partially_approved');
select tst.eq('Phiên bản ngân hàng chung tăng', (select version from public.question_banks where id = '11111111-1111-1111-1111-111111111111'), 2);
reset role; set local role anon;
select tst.eq('Khách thấy 16 câu công khai', (select count(*) from public.public_questions), 16::bigint);
select tst.eq('Khách không thấy giải thích trong view', (select count(*) from public.public_questions where body::text like '%GIẢI THÍCH%' or body::text like '%BÍ MẬT%'), 0::bigint);

-- ===== Test 4: A sửa ngân hàng cá nhân; câu đã duyệt không đổi
reset role; set local role authenticated; select tst.as_user('00000000-0000-0000-0000-00000000000a');
update public.questions set body = jsonb_set(body, '{text}', '"ĐÃ SỬA"') where bank_id = 'aaaaaaaa-0000-0000-0000-000000000001';
delete from public.questions where bank_id = 'aaaaaaaa-0000-0000-0000-000000000001' and sort_order < 5;
reset role; set local role anon;
select tst.eq('Câu đã duyệt trong ngân hàng chung không bị đổi', (select count(*) from public.public_questions where body ->> 'text' = 'ĐÃ SỬA'), 0::bigint);
select tst.eq('Ngân hàng chung vẫn đủ 16 câu', (select count(*) from public.public_questions), 16::bigint);

-- ===== Test 5: Share by Link, thu hồi
reset role; set local role authenticated; select tst.as_user('00000000-0000-0000-0000-00000000000a');
insert into tst.tok select public.set_bank_sharing('aaaaaaaa-0000-0000-0000-000000000001', 'link');
select tst.eq('Token đủ dài, khó đoán', (select char_length(t) >= 64 from tst.tok), true);
reset role; set local role anon;
select tst.eq('Người nhận link thấy thông tin ngân hàng', (select count(*) from public.shared_bank_info((select t from tst.tok))), 1::bigint);
select tst.eq('Người nhận link tải được câu hỏi', (select count(*) from public.shared_questions((select t from tst.tok))), 15::bigint);
select tst.eq('Dữ liệu qua link không có đáp án/giải thích', (select count(*) from public.shared_questions((select t from tst.tok)) where body::text like '%GIẢI THÍCH%'), 0::bigint);
select tst.eq('Đáp án lấy qua reveal_shared_answers', (select count(*) from public.reveal_shared_answers((select t from tst.tok), (select array_agg(id) from public.shared_questions((select t from tst.tok))))), 15::bigint);
select tst.eq('Token sai không truy cập được', (select count(*) from public.shared_questions('khongdung')), 0::bigint);
select tst.fails('Người nhận link không đọc trực tiếp bảng', $$select * from public.questions$$);
select tst.eq('Người nhận link không thấy ngân hàng trong danh sách', (select count(*) from public.question_banks where owner_id is not null), 0::bigint);
reset role; set local role authenticated; select tst.as_user('00000000-0000-0000-0000-00000000000a');
select public.set_bank_sharing('aaaaaaaa-0000-0000-0000-000000000001', 'private');
reset role; set local role anon;
select tst.eq('Sau thu hồi: link cũ không còn truy cập', (select count(*) from public.shared_bank_info((select t from tst.tok))) + (select count(*) from public.shared_questions((select t from tst.tok))) + (select count(*) from public.reveal_shared_answers((select t from tst.tok), array[gen_random_uuid()])), 0::bigint);
reset role; set local role authenticated; select tst.as_user('00000000-0000-0000-0000-00000000000a');
select tst.eq('Tạo lại link ra token mới khác token cũ', (select public.set_bank_sharing('aaaaaaaa-0000-0000-0000-000000000001', 'link') is distinct from (select t from tst.tok)), true);

-- ===== Quyền cũ vẫn đúng: khách đọc ngân hàng chung đã công khai
reset role; set local role anon;
select tst.eq('Khách vẫn thấy ngân hàng chung công khai', (select count(*) from public.question_banks where is_published), 1::bigint);
select tst.eq('Khách vẫn lấy được đáp án qua reveal_answers', (select count(*) from public.reveal_answers((select array_agg(id) from public.public_questions))), 16::bigint);
reset role;
rollback;
\echo === TẤT CẢ KIỂM THỬ RLS ĐẠT ===
