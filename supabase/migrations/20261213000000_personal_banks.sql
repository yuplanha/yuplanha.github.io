-- NGÂN HÀNG CÁ NHÂN + CHIA SẺ (Private / Đóng góp / Link). Không xóa dữ liệu, không đổi ngân hàng chung đang chạy.
-- Quy ước: owner_id IS NULL = ngân hàng chung (do Admin quản lý); owner_id = <user> = ngân hàng cá nhân.

alter table public.question_banks add column if not exists owner_id uuid references auth.users(id) on delete cascade;
alter table public.question_banks add column if not exists sharing_mode text not null default 'private';
alter table public.question_banks add column if not exists share_token text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'question_banks_sharing_mode_chk') then
    alter table public.question_banks add constraint question_banks_sharing_mode_chk check (sharing_mode in ('private','public_submission','link'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'question_banks_share_token_key') then
    alter table public.question_banks add constraint question_banks_share_token_key unique (share_token);
  end if;
end $$;
create index if not exists question_banks_owner_idx on public.question_banks (owner_id);

-- Người dùng KHÔNG tự công khai, tự đổi chủ sở hữu hay tự đặt token bằng API; chỉ hàm set_bank_sharing() được đổi token.
create or replace function public.question_banks_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  new.is_published := false;
  if tg_op = 'INSERT' then
    new.owner_id := auth.uid();
    new.share_token := null;
    new.sharing_mode := 'private';
  else
    if new.owner_id is distinct from old.owner_id then raise exception 'Không được đổi chủ sở hữu ngân hàng.'; end if;
    if coalesce(current_setting('app.share_rpc', true), '') <> '1' then
      new.share_token := old.share_token;
      new.sharing_mode := old.sharing_mode;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists question_banks_guard on public.question_banks;
create trigger question_banks_guard before insert or update on public.question_banks for each row execute function public.question_banks_guard();

-- Admin chỉ quản lý ngân hàng CHUNG; không đọc/sửa ngân hàng cá nhân của người khác.
drop policy if exists banks_admin_write on public.question_banks;
create policy banks_admin_write on public.question_banks for all to authenticated
  using (public.is_admin() and owner_id is null) with check (public.is_admin() and owner_id is null);
drop policy if exists banks_read_auth on public.question_banks;
create policy banks_read_auth on public.question_banks for select to authenticated
  using (is_published or owner_id = auth.uid() or (public.is_admin() and owner_id is null));
drop policy if exists banks_owner_insert on public.question_banks;
create policy banks_owner_insert on public.question_banks for insert to authenticated with check (owner_id = auth.uid() and not is_published);
drop policy if exists banks_owner_update on public.question_banks;
create policy banks_owner_update on public.question_banks for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid() and not is_published);
drop policy if exists banks_owner_delete on public.question_banks;
create policy banks_owner_delete on public.question_banks for delete to authenticated using (owner_id = auth.uid());

-- Câu hỏi: Admin chỉ ngân hàng chung; chủ sở hữu toàn quyền trên ngân hàng của mình.
drop policy if exists questions_read_admin on public.questions;
create policy questions_read_admin on public.questions for select to authenticated
  using (public.is_admin() and exists (select 1 from public.question_banks b where b.id = bank_id and b.owner_id is null));
drop policy if exists questions_admin_write on public.questions;
create policy questions_admin_write on public.questions for all to authenticated
  using (public.is_admin() and exists (select 1 from public.question_banks b where b.id = bank_id and b.owner_id is null))
  with check (public.is_admin() and exists (select 1 from public.question_banks b where b.id = bank_id and b.owner_id is null));
drop policy if exists questions_owner on public.questions;
create policy questions_owner on public.questions for all to authenticated
  using (exists (select 1 from public.question_banks b where b.id = bank_id and b.owner_id = auth.uid()))
  with check (exists (select 1 from public.question_banks b where b.id = bank_id and b.owner_id = auth.uid()));

-- Bật / tắt / đổi mới chia sẻ bằng link (chỉ chủ sở hữu). Tắt = thu hồi: token cũ vô hiệu ngay.
create or replace function public.set_bank_sharing(p_bank uuid, p_mode text, p_regenerate boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_token text;
begin
  if auth.uid() is null then raise exception 'Cần đăng nhập.'; end if;
  if p_mode not in ('private','public_submission','link') then raise exception 'Chế độ chia sẻ không hợp lệ.'; end if;
  select owner_id, share_token into v_owner, v_token from public.question_banks where id = p_bank;
  if v_owner is distinct from auth.uid() then raise exception 'Bạn không phải chủ sở hữu ngân hàng này.'; end if;
  if p_mode = 'link' then
    if v_token is null or p_regenerate then v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); end if;
  else
    v_token := null;
  end if;
  perform set_config('app.share_rpc', '1', true);
  update public.question_banks set sharing_mode = p_mode, share_token = v_token, updated_at = now() where id = p_bank;
  return v_token;
end $$;
revoke all on function public.set_bank_sharing(uuid,text,boolean) from public, anon;
grant execute on function public.set_bank_sharing(uuid,text,boolean) to authenticated;

-- Người nhận link (kể cả khách): xem và làm bài, KHÔNG có đáp án trong dữ liệu tải về; đáp án lấy qua reveal_shared_answers.
create or replace function public.shared_bank_info(p_token text)
returns table (id uuid, name text, description text, question_count bigint)
language sql stable security definer set search_path = public as $$
  select b.id, b.name, b.description, (select count(*) from public.questions q where q.bank_id = b.id)
  from public.question_banks b where p_token is not null and char_length(p_token) >= 32 and b.share_token = p_token;
$$;
create or replace function public.shared_questions(p_token text, p_offset int default 0, p_limit int default 500)
returns table (id uuid, bank_id uuid, sort_order int, display_no int, source_stt int, source_file text, import_id uuid, topic text, question_type text, body jsonb)
language sql stable security definer set search_path = public as $$
  select q.id, q.bank_id, q.sort_order, q.display_no, q.source_stt, q.source_file, q.import_id, q.topic, q.question_type,
         ((q.body - 'answerRaw' - 'explanation' - 'citation') #- '{parsed,correct}') || '{"issues":[]}'::jsonb
  from public.questions q join public.question_banks b on b.id = q.bank_id
  where p_token is not null and char_length(p_token) >= 32 and b.share_token = p_token
  order by q.sort_order offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 1000);
$$;
create or replace function public.reveal_shared_answers(p_token text, ids uuid[])
returns table (id uuid, answer jsonb)
language sql stable security definer set search_path = public as $$
  select q.id, jsonb_build_object('correct', q.body #> '{parsed,correct}', 'answerRaw', q.body -> 'answerRaw', 'explanation', q.body -> 'explanation', 'citation', q.body -> 'citation')
  from public.questions q join public.question_banks b on b.id = q.bank_id
  where p_token is not null and char_length(p_token) >= 32 and b.share_token = p_token and q.id = any (ids[1:300]);
$$;
revoke all on function public.shared_bank_info(text), public.shared_questions(text,int,int), public.reveal_shared_answers(text,uuid[]) from public;
grant execute on function public.shared_bank_info(text), public.shared_questions(text,int,int), public.reveal_shared_answers(text,uuid[]) to anon, authenticated;

-- ĐÓNG GÓP VÀO NGÂN HÀNG CHUNG: bản sao (snapshot) gửi lên, chờ Admin duyệt
create table if not exists public.bank_submissions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  contributor_email text,
  bank_name text not null check (char_length(bank_name) between 1 and 200),
  note text check (note is null or char_length(note) <= 1000),
  status text not null default 'pending' check (status in ('pending','approved','rejected','partially_approved')),
  target_bank_id uuid references public.question_banks(id) on delete set null,
  rejection_reason text check (rejection_reason is null or char_length(rejection_reason) <= 500),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null
);
create table if not exists public.submitted_questions (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.bank_submissions(id) on delete cascade,
  position int not null,
  topic text,
  question_type text not null,
  body jsonb not null,
  content_hash text,
  duplicate_of uuid references public.questions(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  rejection_reason text,
  published_question_id uuid references public.questions(id) on delete set null
);
create index if not exists submitted_questions_sub_idx on public.submitted_questions (submission_id, position);
create index if not exists questions_hash_idx on public.questions (content_hash);
alter table public.bank_submissions enable row level security;
alter table public.submitted_questions enable row level security;
drop policy if exists subs_owner_read on public.bank_submissions;
create policy subs_owner_read on public.bank_submissions for select to authenticated using (owner_id = auth.uid() or public.is_admin());
drop policy if exists subs_admin on public.bank_submissions;
create policy subs_admin on public.bank_submissions for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists sq_owner_read on public.submitted_questions;
create policy sq_owner_read on public.submitted_questions for select to authenticated
  using (public.is_admin() or exists (select 1 from public.bank_submissions s where s.id = submission_id and s.owner_id = auth.uid()));
drop policy if exists sq_admin on public.submitted_questions;
create policy sq_admin on public.submitted_questions for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.bank_submissions, public.submitted_questions from anon;
grant select, update, delete on public.bank_submissions, public.submitted_questions to authenticated; -- ghi/xóa bị RLS giới hạn cho Admin; KHÔNG có INSERT trực tiếp

-- Kiểm tra trùng trước khi gửi (so với ngân hàng chung)
create or replace function public.contribution_duplicates(p_hashes text[])
returns table (content_hash text) language sql stable security definer set search_path = public as $$
  select distinct q.content_hash from public.questions q join public.question_banks b on b.id = q.bank_id
  where auth.uid() is not null and b.owner_id is null and q.content_hash = any (p_hashes[1:500]);
$$;
revoke all on function public.contribution_duplicates(text[]) from public, anon;
grant execute on function public.contribution_duplicates(text[]) to authenticated;

create or replace function public.submit_bank_contribution(p_bank_name text, p_note text, p_questions jsonb)
returns table (submission_id uuid, total int, duplicates int)
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_n int; v_dup int;
begin
  if auth.uid() is null then raise exception 'Cần đăng nhập để đóng góp.'; end if;
  if jsonb_typeof(p_questions) <> 'array' then raise exception 'Dữ liệu câu hỏi không hợp lệ.'; end if;
  v_n := jsonb_array_length(p_questions);
  if v_n < 1 or v_n > 500 then raise exception 'Mỗi lần gửi từ 1 đến 500 câu.'; end if;
  if pg_column_size(p_questions) > 8000000 then raise exception 'Dữ liệu gửi quá lớn.'; end if;
  if char_length(btrim(coalesce(p_bank_name, ''))) not between 1 and 200 then raise exception 'Tên ngân hàng phải từ 1 đến 200 ký tự.'; end if;
  if char_length(coalesce(p_note, '')) > 1000 then raise exception 'Ghi chú quá dài.'; end if;
  if exists (select 1 from jsonb_array_elements(p_questions) e where jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'body') <> 'object' or coalesce(e ->> 'question_type', '') = '') then
    raise exception 'Có câu hỏi sai cấu trúc.'; end if;
  if (select count(*) from public.bank_submissions where owner_id = auth.uid() and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Bạn gửi quá nhiều trong một giờ, vui lòng thử lại sau.'; end if;
  if (select count(*) from public.bank_submissions where owner_id = auth.uid() and status = 'pending') >= 20 then
    raise exception 'Bạn đang có quá nhiều yêu cầu chờ duyệt.'; end if;
  insert into public.bank_submissions (owner_id, contributor_email, bank_name, note)
  values (auth.uid(), nullif(auth.jwt() ->> 'email', ''), btrim(p_bank_name), nullif(btrim(p_note), '')) returning id into v_id;
  insert into public.submitted_questions (submission_id, position, topic, question_type, body, content_hash, duplicate_of)
  select v_id, (t.ord - 1)::int, t.e ->> 'topic', t.e ->> 'question_type', t.e -> 'body', t.e ->> 'content_hash',
         (select q.id from public.questions q join public.question_banks b on b.id = q.bank_id
           where b.owner_id is null and q.content_hash is not null and q.content_hash = t.e ->> 'content_hash' limit 1)
  from jsonb_array_elements(p_questions) with ordinality as t(e, ord);
  select count(*) into v_dup from public.submitted_questions sq where sq.submission_id = v_id and sq.duplicate_of is not null;
  return query select v_id, v_n, v_dup;
end $$;
revoke all on function public.submit_bank_contribution(text,text,jsonb) from public, anon;
grant execute on function public.submit_bank_contribution(text,text,jsonb) to authenticated;

-- Admin duyệt/từ chối từng câu; câu được duyệt được SAO CHÉP vào ngân hàng chung (không phụ thuộc ngân hàng cá nhân)
create or replace function public.review_contribution(p_submission uuid, p_approve uuid[], p_reject uuid[], p_reason text, p_target uuid, p_allow_duplicates boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.bank_submissions; r record; v_ok int := 0; v_dupskip int := 0; v_sort int; v_disp int;
        v_pending int; v_approved int; v_total int; v_rejected int; v_status text; v_new uuid;
begin
  if not public.is_admin() then raise exception 'Chỉ Admin được duyệt đóng góp.'; end if;
  select * into s from public.bank_submissions where id = p_submission for update;
  if not found then raise exception 'Không tìm thấy yêu cầu đóng góp.'; end if;
  if coalesce(array_length(p_approve, 1), 0) > 0 then
    if p_target is null or not exists (select 1 from public.question_banks where id = p_target and owner_id is null) then
      raise exception 'Hãy chọn ngân hàng chung đích hợp lệ.'; end if;
    select coalesce(max(sort_order), -1) into v_sort from public.questions where bank_id = p_target;
    select coalesce(max(display_no), 0) into v_disp from public.questions where bank_id = p_target;
    for r in select * from public.submitted_questions where submission_id = p_submission and status = 'pending' and id = any (p_approve) order by position loop
      if not p_allow_duplicates and r.content_hash is not null and exists (select 1 from public.questions q where q.bank_id = p_target and q.content_hash = r.content_hash) then
        update public.submitted_questions set status = 'rejected', rejection_reason = 'Trùng với câu đã có trong ngân hàng chung.' where id = r.id;
        v_dupskip := v_dupskip + 1;
      else
        v_sort := v_sort + 1; v_disp := v_disp + 1; v_new := gen_random_uuid();
        insert into public.questions (id, bank_id, sort_order, display_no, source_file, topic, question_type, body, content_hash)
        values (v_new, p_target, v_sort, v_disp, 'Đóng góp cộng đồng', r.topic, r.question_type, r.body, r.content_hash);
        update public.submitted_questions set status = 'approved', published_question_id = v_new, rejection_reason = null where id = r.id;
        v_ok := v_ok + 1;
      end if;
    end loop;
    if v_ok > 0 then update public.question_banks set version = version + 1, updated_at = now() where id = p_target; end if;
  end if;
  if coalesce(array_length(p_reject, 1), 0) > 0 then
    update public.submitted_questions set status = 'rejected', rejection_reason = nullif(btrim(p_reason), '')
      where submission_id = p_submission and status = 'pending' and id = any (p_reject);
  end if;
  select count(*) filter (where status = 'pending'), count(*) filter (where status = 'approved'), count(*) filter (where status = 'rejected'), count(*)
    into v_pending, v_approved, v_rejected, v_total from public.submitted_questions where submission_id = p_submission;
  v_status := case
    when v_approved = v_total then 'approved'
    when v_approved > 0 then 'partially_approved'
    when v_rejected = v_total then 'rejected'
    else 'pending' end;
  update public.bank_submissions set status = v_status, reviewed_at = now(), reviewed_by = auth.uid(),
    target_bank_id = coalesce(p_target, target_bank_id), rejection_reason = case when v_status = 'rejected' then nullif(btrim(p_reason), '') else rejection_reason end
    where id = p_submission;
  return jsonb_build_object('approved', v_ok, 'duplicates_skipped', v_dupskip, 'status', v_status);
end $$;
revoke all on function public.review_contribution(uuid,uuid[],uuid[],text,uuid,boolean) from public, anon;
grant execute on function public.review_contribution(uuid,uuid[],uuid[],text,uuid,boolean) to authenticated;
