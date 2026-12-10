-- PUBLIC ACCESS: khách (chưa đăng nhập) đọc được ngân hàng đã công khai, nhưng KHÔNG đọc được đáp án.
-- An toàn khi chạy lại. Không xóa bảng/dữ liệu. Không cấp quyền ghi cho anon.

-- 1) Cờ công khai (mặc định ẨN; Admin bật trong ứng dụng)
alter table public.question_banks add column if not exists is_published boolean not null default false;

-- 2) Ngân hàng: khách chỉ thấy bản công khai; người đăng nhập thấy công khai; Admin thấy tất cả
grant usage on schema public to anon;
grant select on public.question_banks to anon;
drop policy if exists banks_read on public.question_banks;
drop policy if exists banks_read_anon on public.question_banks;
drop policy if exists banks_read_auth on public.question_banks;
create policy banks_read_anon on public.question_banks for select to anon using (is_published);
create policy banks_read_auth on public.question_banks for select to authenticated using (is_published or public.is_admin());

-- 3) Bảng questions chứa đáp án: CHỈ Admin đọc trực tiếp (khách và người dùng thường không có quyền)
drop policy if exists questions_read on public.questions;
drop policy if exists questions_read_admin on public.questions;
create policy questions_read_admin on public.questions for select to authenticated using (public.is_admin());
revoke all on public.questions from anon;

-- 4) View công khai: đủ nội dung + phương án, đã GỠ đáp án đúng, đáp án thô, giải thích, trích dẫn và ghi chú lỗi
create or replace view public.public_questions with (security_invoker = false) as
select q.id, q.bank_id, q.sort_order, q.display_no, q.source_stt, q.source_file, q.import_id, q.topic, q.question_type,
       ((q.body - 'answerRaw' - 'explanation' - 'citation') #- '{parsed,correct}') || '{"issues":[]}'::jsonb as body
from public.questions q
join public.question_banks b on b.id = q.bank_id
where b.is_published;
revoke all on public.public_questions from public;
grant select on public.public_questions to anon, authenticated;

-- 5) Lấy đáp án khi chấm bài (tối đa 300 câu mỗi lần, chỉ ngân hàng công khai)
create or replace function public.reveal_answers(ids uuid[])
returns table (id uuid, answer jsonb)
language sql stable security definer set search_path = public as $$
  select q.id,
         jsonb_build_object('correct', q.body #> '{parsed,correct}', 'answerRaw', q.body -> 'answerRaw',
                            'explanation', q.body -> 'explanation', 'citation', q.body -> 'citation')
  from public.questions q join public.question_banks b on b.id = q.bank_id
  where b.is_published and q.id = any (ids[1:300]);
$$;
revoke all on function public.reveal_answers(uuid[]) from public;
grant execute on function public.reveal_answers(uuid[]) to anon, authenticated;

-- 6) Tài liệu Drive: khách chỉ đọc tài liệu đã công khai
grant select on public.drive_resources to anon;
drop policy if exists drive_read_anon on public.drive_resources;
create policy drive_read_anon on public.drive_resources for select to anon using (is_published);

-- Không cấp gì cho anon trên profiles, user_progress, user_attempts, import_history, bank_versions.
