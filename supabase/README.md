# Kết nối Supabase (đồng bộ nhiều thiết bị và đăng nhập thật)

**Trạng thái hiện tại (Giai đoạn 1 đã làm):** ứng dụng đã nối Supabase bằng mã tự viết (không cần thư viện): đăng nhập thật, vai trò Admin/User do máy chủ xác nhận (bảng `profiles` + hàm `is_admin()`), Drive dùng chung, đẩy/tải ngân hàng câu hỏi. Chưa làm: tiến độ cá nhân theo tài khoản, thay thế (Replace) ngân hàng trên cloud, công khai/ẩn từng ngân hàng. Mọi thứ đã kiểm thử với Supabase **giả lập**; chưa chạy thử trên dự án thật của bạn (xem bước kiểm tra trong ứng dụng, trang "Kết nối Supabase").

## Việc bạn phải tự làm
1. Tạo dự án tại supabase.com. Lấy **Project URL** và **anon public key** (Settings > API). **Không** dùng và **không** dán Service Role Key vào mã frontend hay vào file nào của ứng dụng.
2. Chạy lần lượt `migrations/20261209000000_quiz_core.sql` rồi `migrations/20261209010000_hardening.sql` trong SQL Editor (mỗi file chỉ chạy một lần). Migration chỉ tạo mới (không xóa, không ghi đè dữ liệu), chạy lại nhiều lần vẫn an toàn.
3. Authentication > Providers: bật Email (hoặc nhà cung cấp bạn muốn). Tạo tài khoản đầu tiên bằng chức năng đăng ký.
4. Cấp quyền Admin cho đúng tài khoản của bạn (chỉ bằng SQL, không có cách nào làm từ giao diện):
   ```sql
   update public.profiles set role = 'admin' where id = (select id from auth.users where email = 'email-cua-ban@example.com');
   ```
5. Authentication > URL Configuration: thêm địa chỉ website của bạn vào Site URL / Redirect URLs.
6. Kiểm tra RLS (mục "Kiểm tra" bên dưới) trước khi cho người khác dùng.

## Việc còn lại về mã (các giai đoạn sau)
- Lưu tiến độ và bài làm theo tài khoản (bảng `user_progress`, `user_attempts` đã có).
- Thay thế (Replace) và quản lý phiên bản ngân hàng trên cloud (hiện chỉ "đẩy phần mới", không bao giờ xóa/ghi đè trên cloud).
- Cột `is_published` cho ngân hàng (công khai/ẩn) cần thêm bằng một migration mới.

## Kiểm tra RLS (làm sau khi nối)
- Đăng nhập tài khoản thường: đọc `drive_resources` chỉ thấy dòng `is_published = true`; `insert/update/delete` phải bị từ chối.
- Tài khoản thường thử `update profiles set role='admin'` phải thất bại (không có policy).
- Tài khoản thường không đọc được `user_progress` của người khác.
- Admin thêm/sửa/ẩn/xóa tài liệu và nhập câu hỏi được; người dùng ở thiết bị khác thấy thay đổi sau khi tải lại.

## Các bước đưa lên chạy thật
1. Hoàn tất mục "Việc bạn phải tự làm" và "Việc còn lại về mã".
2. `npm run build`, đưa `dist/index.html` lên hosting tĩnh (Netlify, Vercel, Cloudflare Pages, GitHub Pages…). Cần HTTPS.
3. Đặt URL và anon key làm biến cấu hình lúc build (anon key được phép công khai vì RLS bảo vệ; Service Role Key thì tuyệt đối không).
4. Sao lưu dữ liệu cục bộ hiện có bằng trang "Quản lý dữ liệu" trước khi chuyển; nhập lại vào Supabase bằng chức năng nhập của Admin.
5. Chạy lại toàn bộ bước kiểm tra RLS ở trên trên môi trường thật.


## Thứ tự file SQL
1. 20261209000000_quiz_core.sql  2. 20261209010000_hardening.sql  3. 20261210000000_grants.sql  4. **20261211000000_public_access.sql** (công khai cho khách + ẩn đáp án). Mỗi file chạy một lần, chạy lại không hại.

## Thứ tự migration đầy đủ
1. 20261209000000_quiz_core.sql  2. 20261209010000_hardening.sql  3. 20261210000000_grants.sql  4. 20261211000000_public_access.sql  5. 20261212000000_community_library.sql  6. **20261213000000_personal_banks.sql** (ngân hàng cá nhân, chia sẻ bằng liên kết, đóng góp vào ngân hàng chung). Mỗi file chạy một lần theo đúng thứ tự; chạy lại không hại.

Kiểm thử RLS thật (cần PostgreSQL cục bộ, không cần Supabase): `psql -d <db> -f supabase/tests/rls_personal_banks.sql` → cuối cùng in "TẤT CẢ KIỂM THỬ RLS ĐẠT" (chạy trong transaction và ROLLBACK, không để lại dữ liệu).
