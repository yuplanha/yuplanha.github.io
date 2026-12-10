-- THƯ VIỆN CỘNG ĐỒNG: ai cũng gửi được tài liệu (chờ duyệt). Không xóa dữ liệu cũ, không đụng drive_resources hiện có.

create table if not exists public.drive_submissions (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200),
  description text check (description is null or char_length(description) <= 1000),
  topic text check (topic is null or char_length(topic) <= 100),
  resource_type text not null check (resource_type in ('excel','sheet','pdf','word','slides','folder','other')),
  drive_url text not null check (drive_url ~ '^https://(drive|docs)\.google\.com/[^[:space:]]+$'),
  submitter_name text check (submitter_name is null or char_length(submitter_name) <= 100),
  submitter_email text check (submitter_email is null or char_length(submitter_email) <= 200),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  rejection_reason text check (rejection_reason is null or char_length(rejection_reason) <= 500)
);
create index if not exists drive_submissions_status_idx on public.drive_submissions (status, created_at desc);

alter table public.drive_submissions enable row level security;
-- Chỉ Admin đọc/sửa/xóa trực tiếp. Không có policy cho anon; người dùng thường cũng không đọc được thông tin liên hệ của người khác.
drop policy if exists submissions_admin on public.drive_submissions;
create policy submissions_admin on public.drive_submissions for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.drive_submissions from anon;
grant select, update, delete on public.drive_submissions to authenticated; -- RLS giới hạn cho Admin; KHÔNG có INSERT trực tiếp

-- Gửi tài liệu (khách hoặc người dùng): chỉ qua hàm này; luôn là 'pending'
create or replace function public.submit_drive_resource(
  p_title text, p_description text, p_topic text, p_type text, p_url text,
  p_name text, p_email text, p_hp text default ''
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_title text := btrim(coalesce(p_title,''));
begin
  if coalesce(p_hp,'') <> '' then return gen_random_uuid(); end if;  -- bẫy bot: ô ẩn bị điền thì bỏ qua âm thầm
  if char_length(v_title) not between 1 and 200 then raise exception 'Tên tài liệu phải từ 1 đến 200 ký tự.'; end if;
  if p_type not in ('excel','sheet','pdf','word','slides','folder','other') then raise exception 'Loại tài liệu không hợp lệ.'; end if;
  if p_url is null or p_url !~ '^https://(drive|docs)\.google\.com/[^[:space:]]+$' then raise exception 'Link phải là https://drive.google.com hoặc https://docs.google.com.'; end if;
  if char_length(coalesce(p_description,'')) > 1000 or char_length(coalesce(p_topic,'')) > 100
     or char_length(coalesce(p_name,'')) > 100 or char_length(coalesce(p_email,'')) > 200 then raise exception 'Nội dung quá dài.'; end if;
  if coalesce(p_email,'') <> '' and p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Email không hợp lệ.'; end if;
  -- giới hạn tần suất: tối đa 30 lượt gửi mỗi giờ trên toàn hệ thống, 5 lượt mỗi giờ cho mỗi email
  if (select count(*) from public.drive_submissions where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Hệ thống đang nhận quá nhiều tài liệu, vui lòng thử lại sau ít phút.'; end if;
  if coalesce(p_email,'') <> '' and (select count(*) from public.drive_submissions where submitter_email = p_email and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Bạn gửi quá nhiều trong một giờ, vui lòng thử lại sau.'; end if;
  if exists (select 1 from public.drive_submissions where drive_url = p_url and status in ('pending','approved'))
     or exists (select 1 from public.drive_resources where drive_url = p_url) then
    raise exception 'Link này đã được gửi hoặc đã có trong thư viện.'; end if;
  insert into public.drive_submissions (title, description, topic, resource_type, drive_url, submitter_name, submitter_email)
  values (v_title, nullif(btrim(p_description),''), nullif(btrim(p_topic),''), p_type, p_url, nullif(btrim(p_name),''), nullif(btrim(p_email),''))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.submit_drive_resource(text,text,text,text,text,text,text,text) from public;
grant execute on function public.submit_drive_resource(text,text,text,text,text,text,text,text) to anon, authenticated;

-- Duyệt / từ chối (chỉ Admin): duyệt = tạo tài liệu công khai trong drive_resources, nguyên tử
create or replace function public.review_drive_submission(p_id uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s public.drive_submissions;
begin
  if not public.is_admin() then raise exception 'Chỉ Admin được duyệt tài liệu.'; end if;
  select * into s from public.drive_submissions where id = p_id for update;
  if not found then raise exception 'Không tìm thấy tài liệu.'; end if;
  if p_approve then
    if not exists (select 1 from public.drive_resources where drive_url = s.drive_url) then
      insert into public.drive_resources (title, description, topic, resource_type, drive_url, is_published, display_order)
      values (s.title, s.description, s.topic,
              case s.resource_type when 'sheet' then 'sheet' when 'slides' then 'slides' when 'folder' then 'folder' else 'file' end,
              s.drive_url, true, 0);
    end if;
    update public.drive_submissions set status='approved', reviewed_at=now(), reviewed_by=auth.uid(), rejection_reason=null where id=p_id;
  else
    update public.drive_submissions set status='rejected', reviewed_at=now(), reviewed_by=auth.uid(), rejection_reason=nullif(btrim(p_reason),'') where id=p_id;
  end if;
end $$;
revoke all on function public.review_drive_submission(uuid,boolean,text) from public, anon;
grant execute on function public.review_drive_submission(uuid,boolean,text) to authenticated;
