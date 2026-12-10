-- Cấp quyền truy cập bảng cho người đã đăng nhập (role "authenticated"). An toàn, chạy lại nhiều lần được, KHÔNG xóa dữ liệu.
-- Vì sao cần: Supabase có hai lớp quyền. Lớp 1 là GRANT (được "chạm" vào bảng hay không), lớp 2 là RLS (được thấy/sửa dòng nào).
-- Nếu thiếu lớp 1 thì mọi truy vấn báo "permission denied" dù RLS đúng. RLS vẫn là lớp quyết định ai được đọc/ghi gì.

grant usage on schema public to authenticated;

-- Hồ sơ vai trò: chỉ ĐỌC (không ai tự sửa được vai trò qua API)
grant select on public.profiles to authenticated;

-- Các bảng còn lại: RLS quyết định (Admin ghi; người dùng chỉ đọc, hoặc chỉ dữ liệu của chính mình)
grant select, insert, update, delete on public.question_banks  to authenticated;
grant select, insert, update, delete on public.questions       to authenticated;
grant select, insert, update, delete on public.import_history  to authenticated;
grant select, insert, update, delete on public.bank_versions   to authenticated;
grant select, insert, update, delete on public.drive_resources to authenticated;
grant select, insert, update, delete on public.user_progress   to authenticated;
grant select, insert, update, delete on public.user_attempts   to authenticated;
