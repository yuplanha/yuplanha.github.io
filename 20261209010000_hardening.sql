-- Bản vá bổ sung sau khi rà soát (an toàn, chạy lại nhiều lần được, KHÔNG xóa dữ liệu).
-- Chạy sau 20261209000000_quiz_core.sql.

-- 1) Hàm trigger tạo hồ sơ chỉ để hệ thống gọi, không cho ai gọi trực tiếp qua API.
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- 2) is_admin() chỉ dành cho người đã đăng nhập (khách chưa đăng nhập không cần gọi).
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- 3) Khóa cứng: người dùng thường không thể tự đổi vai trò kể cả khi sau này ai đó lỡ thêm policy update cho profiles.
create or replace function public.profiles_block_role_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role and not public.is_admin() and auth.uid() is not null then
    raise exception 'Không được tự đổi vai trò';
  end if;
  return new;
end $$;
revoke all on function public.profiles_block_role_change() from public, anon, authenticated;
drop trigger if exists profiles_block_role_change on public.profiles;
create trigger profiles_block_role_change before update on public.profiles
  for each row execute function public.profiles_block_role_change();
-- (Cập nhật bằng SQL Editor chạy với quyền chủ dự án, auth.uid() là null nên vẫn đổi được vai trò như hướng dẫn.)

-- 4) Câu hỏi tải lên lại nhiều lần không được trùng mã nội bộ trong cùng một ngân hàng (đã có khóa chính id), thêm chỉ mục tra cứu theo nguồn nhập.
create index if not exists questions_import_idx on public.questions (import_id);
