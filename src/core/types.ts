// Kiểu dữ liệu dùng chung cho toàn bộ ứng dụng.

export type QuestionType =
  | 'single'
  | 'multiple'
  | 'truefalse'
  | 'matching'
  | 'ordering'
  | 'fill'
  | 'unknown';

export const TYPE_LABELS: Record<QuestionType, string> = {
  single: 'Một đáp án',
  multiple: 'Nhiều đáp án',
  truefalse: 'Đúng/Sai',
  matching: 'Ghép cặp',
  ordering: 'Sắp xếp',
  fill: 'Điền khuyết',
  unknown: 'Chưa nhận diện',
};

export const TYPE_ORDER: QuestionType[] = [
  'single',
  'multiple',
  'truefalse',
  'matching',
  'ordering',
  'fill',
  'unknown',
];

/** Một phương án / nhận định / thành phần. key đã chuẩn hóa (chữ hoa, bỏ dấu ngoặc), label là nhãn gốc trong file. */
export interface Opt {
  key: string;
  label: string;
  text: string;
}

export type Parsed =
  | { type: 'single'; options: Opt[]; correct: string }
  | { type: 'multiple'; options: Opt[]; correct: string[] }
  | { type: 'truefalse'; statements: Opt[]; correct: Record<string, boolean>; source: 'options' | 'question' }
  | {
      type: 'matching';
      left: Opt[];
      right: Opt[];
      correct: Record<string, string>;
      rightSource: 'options' | 'legend';
    }
  | { type: 'ordering'; items: Opt[]; correct: string[]; source: 'options' | 'question' }
  | {
      type: 'fill';
      blankCount: number;
      /** 'split': mỗi chỗ trống một giá trị; 'whole': chỉ có một ô nhập toàn bộ đáp án */
      mode: 'split' | 'whole';
      correct: string[];
    }
  | { type: 'unknown'; options: Opt[] };

export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
  severity: Severity;
  code: string;
  message: string;
}

/** Câu hỏi sau khi phân tích (chưa gắn bankId). Các trường *Raw là nguyên văn từ Excel. */
export interface ParsedQuestion {
  order: number; // thứ tự trong file (0-based)
  stt: number | null;
  sttRaw: string;
  row: number; // số dòng trong sheet (1-based)
  text: string;
  optionsRaw: string;
  answerRaw: string;
  explanation: string;
  citation: string;
  type: QuestionType;
  parsed: Parsed;
  /** true khi có thể chấm tự động đáng tin cậy */
  gradable: boolean;
  topic: string;
  topicAuto: string;
  issues: Issue[];
  hash: string;
}

export interface Question extends ParsedQuestion {
  /** Khóa lưu trữ (giữ nguyên với câu cũ vì tiến độ và bài làm tham chiếu tới nó) */
  id: string;
  bankId: string;
  /** Mã định danh nội bộ duy nhất (UUID), độc lập với STT trong file Excel */
  uid?: string;
  /** true: bản công khai chưa có đáp án (đáp án chỉ lấy từ máy chủ khi chấm bài) */
  locked?: boolean;
  /** Số thứ tự hiển thị liên tục trong ngân hàng (câu bổ sung sau: 701, 702...). Thiếu thì dùng STT gốc. */
  displayNo?: number;
  /** Nguồn gốc: file và lần nhập đã đưa câu này vào ngân hàng. `stt` giữ nguyên STT gốc trong file đó. */
  source?: { fileName: string; importId?: string };
}

/** Số thứ tự hiển thị của câu trong ngân hàng. */
export const dispNo = (q: { displayNo?: number; stt: number | null; order: number }): number => q.displayNo ?? q.stt ?? q.order + 1;

export interface ColumnMap {
  stt?: number;
  question: number;
  options?: number;
  answer: number;
  explanation?: number;
  citation?: number;
  topic?: number;
}

export type ColumnRole = keyof ColumnMap;

export const ROLE_LABELS: Record<ColumnRole, string> = {
  stt: 'STT',
  question: 'Câu hỏi',
  options: 'Các lựa chọn đáp án',
  answer: 'Đáp án đúng',
  explanation: 'Giải thích',
  citation: 'Trích dẫn tài liệu',
  topic: 'Chủ đề (tùy chọn)',
};

export interface SheetData {
  name: string;
  /** rows[i] là dòng số i+1; mỗi ô là chuỗi (rỗng nếu trống) */
  rows: string[][];
}

export interface WorkbookData {
  sheets: SheetData[];
}

export interface SheetLayout {
  sheetName: string;
  headerRow: number; // 1-based
  columns: ColumnMap;
  headers: string[];
  method: 'sheet-name' | 'header-scan' | 'manual';
}

export interface FlatIssue extends Issue {
  row: number;
  stt: number | null;
  order: number;
}

export interface TopicStat {
  name: string;
  count: number;
}

export interface ImportStats {
  total: number;
  byType: Record<QuestionType, number>;
  gradable: number;
  needsReview: number;
  errors: number;
  warnings: number;
  infos: number;
  topics: TopicStat[];
}

export interface ImportResult {
  layout: SheetLayout;
  questions: ParsedQuestion[];
  rowsRead: number;
  emptyRowsSkipped: number;
  fileIssues: Issue[];
  issues: FlatIssue[];
  stats: ImportStats;
}

export interface BankMeta {
  id: string;
  name: string;
  fileName: string;
  sheetName: string;
  createdAt: number;
  updatedAt: number;
  questionCount: number;
  byType: Record<QuestionType, number>;
  needsReview: number;
  topics: TopicStat[];
  description?: string;
  /** Tăng mỗi khi nội dung ngân hàng đổi (bổ sung, thay thế, khôi phục) */
  version?: number;
  /** Mã ngân hàng tương ứng trên Supabase (có khi đã đẩy lên hoặc tải về) */
  remoteId?: string;
  /** Ngân hàng cá nhân: id người sở hữu (không có = ngân hàng chung/trên máy). */
  ownerId?: string;
  /** Chế độ chia sẻ của ngân hàng cá nhân. */
  sharing?: 'private' | 'public_submission' | 'link';
  /** Ngân hàng nhận qua liên kết chia sẻ (chỉ xem/làm bài). */
  sharedToken?: string;
  /** bộ nhớ đệm chỉ có bản không đáp án (khách/người dùng) */
  locked?: boolean;
}
