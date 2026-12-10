# Ôn thi trắc nghiệm từ file Excel (Giai đoạn 1 đến 4)

## Cách dùng (không cần cài gì)
Bấm đúp `dist/index.html` để mở bằng Chrome, Edge hoặc Firefox. Chọn hoặc kéo thả file Excel (.xlsx), xem màn hình xem trước, rồi bấm "Nhập vào ngân hàng mới". Sau đó vào "Tạo đề thi" hoặc "Luyện tập" để làm bài.
Dữ liệu được lưu trong trình duyệt (IndexedDB), tải lại trang vẫn còn. Không có gì được tải lên máy chủ.
Lưu ý: dữ liệu gắn với trình duyệt và với cách mở trang. Mở bằng trình duyệt khác hoặc từ địa chỉ khác sẽ thấy ngân hàng rỗng.

## Giai đoạn 1 (đã xong)
- Import Excel: nhận diện sheet "Câu hỏi" hoặc theo tiêu đề, ánh xạ cột theo tên, xem trước, báo dữ liệu bất thường, nhiều ngân hàng, thay thế có cảnh báo, ánh xạ cột thủ công.
- Nhận diện 7 dạng câu hỏi (một đáp án, nhiều đáp án, đúng/sai, ghép cặp, sắp xếp, điền khuyết, chưa nhận diện) và gom chủ đề.
- Lưu IndexedDB. Trang Ngân hàng câu hỏi: tìm kiếm, lọc, nhảy tới STT, xem đáp án/giải thích/trích dẫn, quản lý nhóm, đánh dấu câu cần kiểm tra.

## Giai đoạn 2 (đã xong)
- Tạo đề: phạm vi (toàn bộ, theo chủ đề, theo khoảng STT, câu đã làm sai, câu yêu thích, câu chưa làm), lọc dạng câu, số câu, trộn câu hỏi, trộn phương án (giữ nguyên nhãn A/B/C và các phương án kiểu "Tất cả các ý trên"), không lặp câu, thời gian.
- Giao diện làm bài cho cả 7 dạng: chọn một/nhiều, đúng/sai từng nhận định, ghép cặp, sắp xếp (kéo thả hoặc nút ▲▼), điền khuyết, và ô ghi chú cho câu chưa nhận diện.
- Hai chế độ: Luyện tập (bấm "Kiểm tra đáp án" để xem đáp án, giải thích, trích dẫn ngay) và Thi thử (đếm ngược, tự nộp khi hết giờ).
- Chấm điểm: đúng/sai/bỏ trống; câu không chấm tự động được (điền khuyết dạng cả câu, chưa nhận diện) không bị tính sai, người dùng tự bấm "Tôi đã đúng/sai".
- Kết quả: điểm, thang 10, thống kê theo chủ đề và theo dạng, xem lại từng câu, đánh dấu yêu thích hoặc cần ôn, làm lại các câu sai.
- Lịch sử bài làm, bài đang làm dở (khôi phục sau khi tải lại trang), tiến độ từng câu.

## Giai đoạn 3 (đã xong)
- Trang **Câu hỏi yêu thích** và **Câu hỏi đã làm sai**: tìm kiếm, lọc theo nhóm và dạng, sắp xếp (số thứ tự, gần đây, sai nhiều), xem đáp án, bỏ yêu thích, "Đã thuộc, bỏ khỏi danh sách" (câu sai lại sẽ tự hiện lại), luyện tập ngay các câu trong danh sách hoặc mở trang Tạo đề với phạm vi đặt sẵn.
- Trang **Lịch sử và thống kê**: điểm trung bình/cao nhất, tỷ lệ đúng theo lượt, chuỗi ngày, mức độ nắm bài (đã nắm / cần ôn / cần tự đối chiếu / chưa làm), biểu đồ điểm các bài, số câu mỗi ngày (14 ngày), tỷ lệ đúng theo nhóm nội dung và theo dạng, gợi ý nhóm nên ưu tiên ôn. Mỗi biểu đồ có bảng số liệu thay thế. Lịch sử có nút "Làm lại đề này".
- Trang Tổng quan có ô lối tắt: câu yêu thích, câu cần ôn, câu chưa làm.
- Thiết lập đề (số câu, trộn, tính giờ...) được nhớ cho lần sau; phạm vi và dạng câu hỏi không được nhớ.

## Giai đoạn 4 (đã xong)
- **Sao lưu**: tải một file .json gồm ngân hàng câu hỏi (đúng nguyên văn), lịch sử, tiến độ, yêu thích, thiết lập đề. Chọn một ngân hàng hoặc tất cả.
- **Khôi phục**: kiểm tra file, xem trước từng ngân hàng sẽ được làm gì, rồi chọn:
  - *Gộp* (mặc định): ngân hàng chưa có thì thêm; ngân hàng đã có và giống hệt thì chỉ bổ sung bài làm và tiến độ còn thiếu (không nhân đôi, không đụng vào câu hỏi); ngân hàng cùng mã nhưng nội dung đã khác thì nhập thành ngân hàng mới "(khôi phục)".
  - *Thay thế toàn bộ*: có cảnh báo số liệu sẽ mất.
  Ghi vào cơ sở dữ liệu trong một giao dịch duy nhất nên lỗi giữa chừng không làm hỏng dữ liệu. File lỗi bị từ chối kèm hướng dẫn; bản ghi hỏng bị bỏ qua và có báo cáo.
- **Dọn dữ liệu**: xóa lịch sử, đặt lại tiến độ (có thể giữ yêu thích), xóa toàn bộ (phải gõ XÓA), theo từng ngân hàng hoặc tất cả.

## Giai đoạn 5 (đã xong, chạy cục bộ)
- **Nhập 3 chế độ** (chỉ Admin): *Tạo mới*, *Bổ sung*, *Thay thế*. Mở từ Ngân hàng câu hỏi > "Nhập câu hỏi".
  - *Bổ sung*: xem trước trước khi lưu; phát hiện trùng theo nội dung câu hỏi + phương án + đáp án (không theo STT, đảo thứ tự phương án vẫn nhận ra). Thống kê: tổng, mới, trùng hoàn toàn, cần xem xét, không hợp lệ, sẽ thêm. Trùng hoàn toàn bị bỏ qua; "khác đáp án" và "có thể trùng" (cùng nội dung khác phương án, hoặc giống ≥ 90%) mặc định không thêm, Admin tick để thêm; câu thiếu nội dung/đáp án không bao giờ được nhập. Câu cũ không bị xóa, sửa hay đổi mã. Gán chủ đề: theo file/tên file, chủ đề có sẵn, hoặc chủ đề mới.
  - Mỗi câu có mã `uid` (UUID) bất biến; id cũ giữ nguyên. STT gốc lưu ở `stt`, số thứ tự hiển thị (`displayNo`) nối tiếp (ví dụ 701–780). Phạm vi "từ câu … đến câu …" và nhảy tới câu dùng số hiển thị.
  - *Thay thế*: bản cũ được lưu thành phiên bản (giữ 5 bản gần nhất); câu giống hệt câu cũ giữ tiến độ, yêu thích và bài làm; có thể **khôi phục** phiên bản cũ (và việc khôi phục cũng hoàn tác được). Xem ở "Lịch sử nhập".
  - Mọi ghi dữ liệu nằm trong một giao dịch IndexedDB: lỗi giữa chừng thì hoàn tác toàn bộ (có test).
- **Tài liệu Google Drive**: thẻ tài liệu (tiêu đề, mô tả, chủ đề, loại, ngày cập nhật, trạng thái công khai), tìm kiếm không dấu, lọc chủ đề/loại, mở thẻ mới (`noopener`), sao chép liên kết. Admin thêm/sửa/ẩn/sắp xếp/xóa; người dùng chỉ thấy tài liệu công khai. Chỉ nhận https tới đúng drive.google.com / docs.google.com (chặn `javascript:`, tên miền giả, user:pass@); lưu nguyên liên kết gốc. Không có dữ liệu mẫu cài sẵn.
- **Hướng dẫn nhập câu hỏi** (5 bước, thanh tiến độ) và **Hướng dẫn nhanh** ở Tổng quan. Nút cuối "BẮT ĐẦU NHẬP CÂU HỎI" chuyển thật tới khu vực nhập của Ngân hàng câu hỏi và làm nổi bật khu vực đó.
- Menu theo thứ tự yêu cầu. Sao lưu nay gồm cả lịch sử nhập và tài liệu Drive (phiên bản cũ của ngân hàng không nằm trong sao lưu).
- **Vai trò Admin/Người dùng là công tắc cục bộ, KHÔNG phải bảo mật.** Quyền thật cần Supabase + RLS.
- **Chưa có đồng bộ nhiều thiết bị và đăng nhập thật.** Đã chuẩn bị `supabase/migrations/*.sql` (bảng, RLS) và `supabase/README.md` (việc cần tự làm, kiểm tra RLS, các bước lên production). Bộ chuyển đổi Supabase chưa được nối vì cần dự án của bạn để kiểm thử.

## Giai đoạn 6 (kết nối Supabase, đã làm; thử với Supabase giả lập)
- Trang **Kết nối Supabase** hướng dẫn từng bước: dán Project URL + Publishable key (từ chối khóa bí mật), đăng nhập/đăng ký, chạy kiểm tra (is_admin, profiles, bảng), nhắc sao lưu, đẩy ngân hàng/Drive lên, tải ngân hàng về máy khác.
- Vai trò khi đã kết nối do máy chủ quyết định; chưa đăng nhập = người dùng thường. Quyền ghi được RLS ép ở Supabase.
- Đẩy/tải chỉ THÊM, không xóa/ghi đè, chạy lại được, kiểm tra số câu hai phía. Drive dùng kho Supabase khi đã đăng nhập.
- Có thể dựng sẵn cấu hình lúc build bằng biến `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (chỉ khóa công khai).
- Triển khai GitHub Pages: xem `GITHUB.md` và `.github/workflows/deploy.yml`.

## Kiểm thử
    tsx --test tests/*.test.ts        # 69 kiểm thử lõi (thêm: chống trùng, bổ sung/thay thế, Drive, sao lưu mở rộng)
    tsx scripts/build.ts              # đóng gói dist/index.html
    tsx tests/e2e/make-fixtures.ts && npm run test:e2e   # 17 + 19 + 15 bước trên Chromium thật
    python3 tests/e2e/make-append-fixture.py && tsx tests/e2e/phase5.ts   # 15 bước Giai đoạn 5
    tsx tests/e2e/phase6.ts   # 9 bước Giai đoạn 6 (Supabase giả)

## Cấu trúc
- `src/core`: xlsx.ts, importer.ts, classify.ts, topics.ts, db.ts (IndexedDB), grade.ts (chấm điểm), exam.ts (tạo đề, tổng hợp, tiến độ), stats.ts (thống kê), backup.ts (sao lưu/khôi phục, hàm thuần), dedupe.ts (phát hiện trùng), bankops.ts (kế hoạch bổ sung/thay thế), drive.ts (liên kết Drive, lọc, ánh xạ Supabase), uuid.ts.
- `src/ui`: giao diện React (Builder, Runner, AnswerInput, ResultView, Stats, PersonalList, DataPage, Dashboard, BankPage...). `src/styles.css`: giao diện sáng/tối.

## Giới hạn đã biết
- Chưa đọc được file .xls cũ (hệ thống báo rõ và hướng dẫn lưu thành .xlsx).
- Môi trường phát triển không có mạng nên không dùng Vite, Tailwind, shadcn/ui, SheetJS, Dexie, dnd-kit. Thay bằng esbuild, CSS thuần, bộ đọc xlsx tự viết, lớp IndexedDB nhỏ.
- Kéo thả sắp xếp dùng HTML5 drag and drop nên không chạy trên màn hình cảm ứng; dùng nút ▲▼ thay thế.
- Câu điền khuyết so khớp sau khi chuẩn hóa khoảng trắng và hoa/thường, không so khớp gần đúng (ví dụ 4.5 khác 4,5); có thể tự đối chiếu bằng nút "Tôi đã đúng".
- Kiểm tra kiểu (tsc) chỉ áp dụng cho `src/core`; giao diện được kiểm bằng e2e.
- Khi gộp hai bản tiến độ của cùng một câu, số lượt lấy giá trị lớn hơn (tránh cộng đôi cùng một lịch sử); nếu hai máy làm bài độc lập trên cùng ngân hàng, số lượt có thể thấp hơn tổng thực tế.
- Thống kê tính theo ngân hàng đang chọn; chưa có thống kê gộp nhiều ngân hàng.
- Dữ liệu vẫn nằm riêng theo trình duyệt; dùng sao lưu để chuyển giữa các máy (đến khi nối Supabase).
- Khôi phục sao lưu "thay thế toàn bộ" xóa cả các phiên bản cũ của ngân hàng.
- Trang Quản lý dữ liệu (sao lưu/xóa dữ liệu của chính trình duyệt này) không bị khóa theo vai trò.
