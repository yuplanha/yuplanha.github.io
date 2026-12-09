-- Migration an toàn (idempotent): chỉ TẠO MỚI, không DROP/TRUNCATE/DELETE bất kỳ dữ liệu nào đang có.
-- Chạy trong Supabase Dashboard > SQL Editor, hoặc `supabase db push`.
-- KHÔNG đặt Service Role Key trong mã frontend. Frontend chỉ dùng URL + anon key; quyền được ép bằng RLS bên dưới.

-- ---------------------------------------------------------------- vai trò
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'user' check (role in ('admin', 'user')),
  created_at timestamptz not null default now()
);

-- Tự tạo hồ sơ vai trò 'user' khi có người đăng ký. Không ai tự nâng quyền được (xem policy bên dưới).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, role) values (new.id, 'user') on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- security definer để dùng được trong policy mà không đệ quy RLS
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin');
$$;

alter table public.profiles enable row level security;
drop policy if exists profiles_read_own on public.profiles;
create policy profiles_read_own on public.profiles for select using (id = auth.uid() or public.is_admin());
-- Cố ý KHÔNG có policy insert/update cho người dùng: vai trò chỉ đổi bằng SQL của chủ dự án (xem supabase/README.md).

-- ---------------------------------------------------------------- ngân hàng câu hỏi (dùng chung, Admin ghi)
create table if not exists public.question_banks (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  file_name text,
  description text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),          -- mã nội bộ duy nhất (uid), không bao giờ đổi
  bank_id uuid not null references public.question_banks(id) on delete cascade,
  sort_order integer not null,                             -- thứ tự nội bộ
  display_no integer not null,                             -- số thứ tự hiển thị (ví dụ 701–800)
  source_stt integer,                                      -- STT gốc trong file Excel (có thể trùng giữa các file)
  source_file text,
  import_id uuid,
  topic text,
  question_type text not null,
  body jsonb not null,                                     -- toàn bộ nội dung đã phân tích (text, phương án, đáp án, giải thích…)
  content_hash text,                                       -- băm nội dung chuẩn hóa để phát hiện trùng
  created_at timestamptz not null default now(),
  unique (bank_id, sort_order),
  unique (bank_id, display_no)
);
create index if not exists questions_bank_idx on public.questions (bank_id, sort_order);
create index if not exists questions_hash_idx on public.questions (bank_id, content_hash);

create table if not exists public.import_history (
  id uuid primary key default gen_random_uuid(),
  bank_id uuid not null references public.question_banks(id) on delete cascade,
  mode text not null check (mode in ('create', 'append', 'replace', 'restore')),
  file_name text,
  total integer not null default 0,
  added integer not null default 0,
  exact_duplicates integer not null default 0,
  needs_review integer not null default 0,
  invalid integer not null default 0,
  skipped integer not null default 0,
  version_after integer not null,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.bank_versions (
  id uuid primary key default gen_random_uuid(),
  bank_id uuid not null references public.question_banks(id) on delete cascade,
  version integer not null,
  reason text not null check (reason in ('replace', 'restore')),
  snapshot jsonb not null,                                 -- câu hỏi + metadata tại thời điểm chụp
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- dữ liệu học tập của từng người (chỉ chủ sở hữu thấy)
create table if not exists public.user_progress (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  attempts integer not null default 0,
  correct integer not null default 0,
  wrong integer not null default 0,
  manual integer not null default 0,
  last_result text,
  last_at timestamptz,
  favorite boolean not null default false,
  in_review boolean not null default false,
  primary key (user_id, question_id)
);

create table if not exists public.user_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  bank_id uuid not null references public.question_banks(id) on delete cascade,
  payload jsonb not null,
  started_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- thư viện Google Drive
create table if not exists public.drive_resources (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200),
  description text check (description is null or char_length(description) <= 1000),
  topic text,
  resource_type text not null check (resource_type in ('file', 'doc', 'sheet', 'slides', 'form', 'folder')),
  -- chỉ https tới đúng drive.google.com / docs.google.com (kiểm tra lần hai ở phía máy chủ)
  drive_url text not null check (drive_url ~ '^https://(drive|docs)\.google\.com/[^[:space:]]+$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_published boolean not null default true,
  display_order integer not null default 0
);
create index if not exists drive_resources_order_idx on public.drive_resources (display_order, updated_at desc);

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists drive_resources_touch on public.drive_resources;
create trigger drive_resources_touch before update on public.drive_resources for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- RLS
alter table public.question_banks   enable row level security;
alter table public.questions        enable row level security;
alter table public.import_history   enable row level security;
alter table public.bank_versions    enable row level security;
alter table public.user_progress    enable row level security;
alter table public.user_attempts    enable row level security;
alter table public.drive_resources  enable row level security;

-- người đã đăng nhập đọc được ngân hàng/câu hỏi; chỉ Admin ghi
drop policy if exists banks_read on public.question_banks;
create policy banks_read on public.question_banks for select to authenticated using (true);
drop policy if exists banks_admin_write on public.question_banks;
create policy banks_admin_write on public.question_banks for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists questions_read on public.questions;
create policy questions_read on public.questions for select to authenticated using (true);
drop policy if exists questions_admin_write on public.questions;
create policy questions_admin_write on public.questions for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- lịch sử nhập và phiên bản: chỉ Admin
drop policy if exists import_history_admin on public.import_history;
create policy import_history_admin on public.import_history for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists bank_versions_admin on public.bank_versions;
create policy bank_versions_admin on public.bank_versions for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- dữ liệu học tập: mỗi người chỉ thấy và sửa của mình
drop policy if exists progress_own on public.user_progress;
create policy progress_own on public.user_progress for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists attempts_own on public.user_attempts;
create policy attempts_own on public.user_attempts for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Drive: người dùng thường chỉ đọc tài liệu đã công khai; Admin đọc và ghi tất cả
drop policy if exists drive_read_published on public.drive_resources;
create policy drive_read_published on public.drive_resources for select to authenticated using (is_published or public.is_admin());
drop policy if exists drive_admin_write on public.drive_resources;
create policy drive_admin_write on public.drive_resources for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- Nếu muốn khách chưa đăng nhập cũng xem được tài liệu công khai, thêm (tùy chọn):
--   create policy drive_read_anon on public.drive_resources for select to anon using (is_published);
