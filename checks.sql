-- CHỈ ĐỌC, không thay đổi dữ liệu. Dán từng khối vào SQL Editor và xem kết quả.

-- A. Mọi bảng phải bật RLS (cột rowsecurity = true)
select tablename, rowsecurity from pg_tables where schemaname = 'public' order by tablename;

-- B. Danh sách policy (mỗi bảng phải có policy; profiles chỉ có SELECT)
select tablename, policyname, cmd, roles, qual, with_check from pg_policies where schemaname = 'public' order by tablename, policyname;

-- C. Tài khoản của bạn có phải admin không (đổi email)
select u.email, p.role from auth.users u left join public.profiles p on p.id = u.id order by u.created_at;

-- D. Hàm is_admin tồn tại và là security definer
select proname, prosecdef from pg_proc where proname in ('is_admin', 'handle_new_user', 'profiles_block_role_change');

-- E. Số dòng hiện có
select (select count(*) from public.question_banks) as banks, (select count(*) from public.questions) as questions, (select count(*) from public.drive_resources) as drive;
