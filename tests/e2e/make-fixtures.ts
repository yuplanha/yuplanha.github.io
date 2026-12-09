import fs from 'node:fs';
import path from 'node:path';
import { makeXlsx } from '../helpers/makeXlsx';

const dir = path.resolve(import.meta.dirname, '../fixtures/generated');
fs.mkdirSync(dir, { recursive: true });

// File thứ hai: tên cột/sheet khác, thứ tự cột khác, có dòng bất thường
const rows = [
  ['Nhóm', 'Đáp án', 'Câu hỏi', 'Phương án', 'Lời giải', 'Nguồn', 'Số câu'],
  ['Dược lý', 'B', 'Thuốc nào là kháng sinh?', 'A. Paracetamol\nB. Amoxicillin\nC. Vitamin C', 'Amoxicillin là kháng sinh nhóm beta-lactam.', 'Dược.pdf – tr.1', 1],
  ['Dược lý', 'A, C', 'Chọn các thuốc hạ sốt', 'A. Paracetamol\nB. Amoxicillin\nC. Ibuprofen', 'Paracetamol, ibuprofen hạ sốt.', 'Dược.pdf – tr.2', 2],
  ['Sinh lý', 'A-Đúng; B-Sai', 'Đánh giá đúng/sai:', 'A. Tim có 4 buồng\nB. Máu đi ngược chiều van', 'Tim 4 buồng.', 'Sinh lý.pdf', 3],
  ['Sinh lý', 'B → A', 'Sắp xếp: từ tâm nhĩ đến tâm thất', 'A. Tâm thất\nB. Tâm nhĩ', 'Máu từ nhĩ xuống thất.', 'Sinh lý.pdf', 4],
  ['Sinh lý', 'Mạch; huyết áp', 'Điền vào chỗ trống: Dấu hiệu sinh tồn gồm …… và ……', '', 'Giải thích.', 'Sinh lý.pdf', 5],
  ['Sinh lý', 'đáp án lạ không theo mẫu', 'Câu có đáp án không theo định dạng nào', 'A. x\nB. y', 'Cần kiểm tra.', 'Sinh lý.pdf', 6],
];
fs.writeFileSync(path.join(dir, 'ngan-hang-thu-2.xlsx'), await makeXlsx([{ name: 'Sheet nháp', rows: [['bỏ qua']] }, { name: 'Bài tập', rows }], { shared: true }));
fs.writeFileSync(path.join(dir, 'khong-phai-excel.xlsx'), 'đây không phải file excel');
fs.writeFileSync(path.join(dir, 'cu.xls'), Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]));
// File không có tiêu đề chuẩn -> phải ánh xạ tay
fs.writeFileSync(
  path.join(dir, 'khong-tieu-de.xlsx'),
  await makeXlsx([{ name: 'Tờ 1', rows: [['c1', 'c2', 'c3'], ['Hai cộng hai?', 'A. 3\nB. 4', 'B']] }]),
);
console.log('ok');
