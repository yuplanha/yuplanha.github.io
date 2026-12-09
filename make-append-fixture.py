# Tạo file bổ sung 100 câu: 80 câu mới + 20 câu trùng hoàn toàn với 20 câu đầu của mau-700-cau.xlsx. STT bắt đầu lại từ 1.
import openpyxl, os
here = os.path.dirname(__file__)
src = openpyxl.load_workbook(os.path.join(here, '../fixtures/mau-700-cau.xlsx'))['Câu hỏi']
rows = list(src.iter_rows(values_only=True))
head, body = rows[0], rows[1:]
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Câu hỏi'
ws.append(head)
out = []
for i in range(80):
    r = list(body[100 + i])
    r[1] = f'Mệnh đề kiểm tra mới số {i + 1} về chủ đề bổ sung mã {(i + 1) * 13} nhóm {i % 7}'
    out.append(r)
for i in range(20):
    out.append(list(body[i]))
for n, r in enumerate(out, 1):
    r[0] = n
    ws.append(r)
wb.save(os.path.join(here, '../fixtures/generated/them-100-cau.xlsx'))
print('ok', len(out))
