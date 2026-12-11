# Đưa website lên GitHub Pages (repository yuplanha/yuplanha.github.io, nhánh main)

Không cần dùng dòng lệnh. Làm lần lượt, xong bước nào mới sang bước sau.

## Bước 1. Tạo nhánh sao lưu (giữ nguyên website cũ)
1. Mở https://github.com/yuplanha/yuplanha.github.io
2. Bấm ô chọn nhánh ở góc trên bên trái (đang ghi **main**).
3. Gõ vào ô tìm: `backup-truoc-khi-cap-nhat`
4. Bấm dòng **Create branch backup-truoc-khi-cap-nhat from main**.
Nhánh này giữ bản website cũ. Muốn quay lại thì chọn nhánh đó.

## Bước 2. Chuyển về nhánh main
Bấm lại ô chọn nhánh và chọn **main**. (Mọi thay đổi bên dưới làm trên main.)

## Bước 3. Tải mã nguồn mới lên
1. Giải nén file zip `quiz-app-github.zip` trên máy. Bạn sẽ thấy các thư mục `src`, `scripts`, `supabase`, `tests` và các file `package.json`, `tsconfig.json`, `README.md`...
2. Trên GitHub bấm **Add file → Upload files**.
3. Kéo **toàn bộ nội dung bên trong** thư mục đã giải nén (không kéo chính thư mục cha) vào khung.
4. Cuộn xuống, ô "Commit changes" gõ: `Cập nhật website mới`, chọn **Commit directly to the main branch**, bấm **Commit changes**.
File `index.html` cũ ở gốc repository có thể để nguyên: website mới do GitHub Actions dựng và không dùng file đó.

## Bước 4. Tạo file quy trình tự động (vì thư mục ẩn `.github` hay bị bỏ sót khi kéo thả)
1. Bấm **Add file → Create new file**.
2. Ở ô tên file gõ chính xác: `.github/workflows/deploy.yml` (gõ dấu `/` thì GitHub tự tạo thư mục).
3. Mở file `.github/workflows/deploy.yml` trong thư mục giải nén bằng Notepad, chọn tất cả, sao chép, dán vào khung soạn thảo trên GitHub.
4. Bấm **Commit changes...** rồi **Commit changes**.

## Bước 5. Bật GitHub Pages bằng Actions
1. Vào tab **Settings** của repository.
2. Cột trái chọn **Pages**.
3. Mục **Build and deployment → Source** chọn **GitHub Actions**.

## Bước 6. Khai báo địa chỉ Supabase (để mọi thiết bị tự kết nối)
Đây là **Variables** (biến công khai), KHÔNG phải Secrets, và chỉ gồm 2 giá trị công khai.
1. **Settings → Secrets and variables → Actions**.
2. Chọn tab **Variables**, bấm **New repository variable**.
3. Name: `SUPABASE_URL`, Value: Project URL (dạng `https://abcdxyz.supabase.co`). Bấm **Add variable**.
4. Lại bấm **New repository variable**: Name: `SUPABASE_PUBLISHABLE_KEY`, Value: Publishable key (bắt đầu `sb_publishable_`). Bấm **Add variable**.
5. **Tuyệt đối không** nhập Service Role key / secret key ở bất cứ đâu. Quy trình dựng trang sẽ tự dừng nếu thấy khóa bí mật.

## Bước 7. Chạy và kiểm tra
1. Vào tab **Actions**. Quy trình "Dựng và đưa lên GitHub Pages" tự chạy sau mỗi lần commit lên main (nếu chưa chạy: chọn nó rồi bấm **Run workflow**).
2. Chờ dấu tích xanh (khoảng 1–3 phút). Dấu X đỏ nghĩa là có lỗi: bấm vào để xem và gửi cho mình nội dung báo lỗi. Khi lỗi, website cũ vẫn giữ nguyên, không bị thay.
3. Mở https://yuplanha.github.io/ (có thể cần bấm Ctrl+F5 để tải mới).

## Bước 8. Cho Supabase biết địa chỉ website
Trong Supabase: **Authentication → URL Configuration**: ô **Site URL** điền `https://yuplanha.github.io`; ở **Redirect URLs** bấm Add URL và thêm `https://yuplanha.github.io/**`. Bấm Save.

## Quay lại bản cũ nếu cần
Settings → Branches (hoặc đổi nhánh mặc định) hoặc đơn giản: tải lại file `index.html` từ nhánh `backup-truoc-khi-cap-nhat` và đưa lên main. Cứ hỏi mình, mình sẽ hướng dẫn tiếp.

## Ghi chú kỹ thuật
- Dự án dùng **esbuild** (đã kiểm thử đầy đủ) thay vì Vite, vì môi trường làm việc không có mạng để cài và kiểm thử Vite; kết quả triển khai giống nhau (thư mục `dist`, đường dẫn gốc `/`). Có thể chuyển sang Vite sau khi có môi trường kiểm thử.
- Lần chạy đầu chưa có `package-lock.json` nên quy trình dùng `npm install`; từ khi bạn commit file `package-lock.json` thì tự chuyển sang `npm ci`.
- Không có khóa bí mật nào trong repository. Project URL + Publishable key là thông tin công khai, được bảo vệ bởi RLS ở Supabase.


## Lưu ý: cấu hình Supabase đã bị khóa
Trang web không còn ô nhập Project URL / Publishable key. Kết nối chỉ lấy từ hai biến `SUPABASE_URL` và `SUPABASE_PUBLISHABLE_KEY` (Settings → Secrets and variables → Actions → tab Variables). Muốn đổi dự án Supabase: sửa hai biến đó rồi chạy lại workflow.
