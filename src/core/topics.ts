// Suy ra chủ đề từ cột "Trích dẫn tài liệu" (tên tài liệu), gộp các cách viết khác nhau của cùng một chủ đề.

export const NO_TOPIC = 'Chưa phân nhóm';

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

/** Tên tài liệu đã làm sạch (chưa gộp nhóm). */
export function deriveTopic(citation: string): string {
  let s = citation.trim().split('\n')[0];
  if (!s) return NO_TOPIC;
  // bỏ thẻ ở đầu: [BH], [Cũ], _BH__, BH_
  for (let i = 0; i < 3; i++) s = s.replace(/^\s*\[[^\]]*\]\s*/, '');
  s = s.replace(/^[_\s]*BH[_\s]+/i, '');
  // cắt ở phần chi tiết: .pdf, " – ", " - ", "(", ",", ": ", "trang", "slide"
  const cut = s.search(/\.pdf|\.docx?|\.pptx?|\s[–—-]\s|\s[–—]|[(,;:]|\s(?:trang|slide|tr\.)\s/i);
  if (cut > 0) s = s.slice(0, cut);
  s = s.replace(/_/g, ' ');
  s = s.replace(/\s*-\s*\d{4}$/, '').replace(/(?:\s+\d{1,2}){2,3}$/, '').trim();
  s = s.replace(/\s+/g, ' ');
  if (!s) return NO_TOPIC;
  // CHỮ HOA toàn bộ (SUY TIM) -> viết hoa chữ đầu; giữ nguyên từ viết tắt ngắn (COPD)
  if (s === s.toUpperCase() && s.length > 5) s = s.charAt(0) + s.slice(1).toLowerCase();
  return s;
}

/** Khóa gộp nhóm: bỏ dấu, chữ thường, mở rộng "HC" -> "hội chứng". */
function groupKey(name: string): string {
  return fold(name)
    .replace(/\bhc\b/g, 'hoi chung')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Nhận danh sách tên chủ đề thô, trả về tên hiển thị đã gộp (cùng độ dài). */
export function groupTopics(raw: string[]): string[] {
  const groups = new Map<string, Map<string, number>>();
  for (const name of raw) {
    const k = groupKey(name);
    if (!groups.has(k)) groups.set(k, new Map());
    const m = groups.get(k)!;
    m.set(name, (m.get(name) ?? 0) + 1);
  }
  const display = new Map<string, string>();
  for (const [k, m] of groups) {
    // ưu tiên cách viết đầy đủ nhất (dài nhất, rồi phổ biến nhất), tránh "HC thiếu máu" thắng "Hội chứng thiếu máu"
    const best = [...m.entries()].sort((a, b) => b[0].length - a[0].length || b[1] - a[1])[0][0];
    display.set(k, best);
  }
  return raw.map((n) => display.get(groupKey(n))!);
}
