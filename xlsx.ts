// Bộ đọc .xlsx tự viết (JSZip + phân tích XML), không phụ thuộc DOMParser nên chạy được cả trên trình duyệt lẫn Node.
// Giữ nguyên văn bản của từng ô (xuống dòng, ký tự đặc biệt, tiếng Việt).

import JSZip from 'jszip';
import type { SheetData, WorkbookData } from './types';

export class ImportError extends Error {
  code: string;
  hint: string;
  constructor(code: string, message: string, hint = '') {
    super(message);
    this.code = code;
    this.hint = hint;
  }
}

function decodeXml(s: string): string {
  return s.replace(
    /&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);|_x([0-9A-Fa-f]{4})_/g,
    (m, ent: string | undefined, hex: string | undefined) => {
      try {
        if (hex !== undefined) return String.fromCharCode(parseInt(hex, 16));
        if (ent![0] === '#') {
          const cp = ent![1] === 'x' ? parseInt(ent!.slice(2), 16) : parseInt(ent!.slice(1), 10);
          return String.fromCodePoint(cp);
        }
        return ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" } as Record<string, string>)[ent!];
      } catch {
        return m;
      }
    },
  );
}

function collectText(xml: string): string {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) out += m[1];
  return decodeXml(out);
}

function attrs(s: string): Record<string, string> {
  const o: Record<string, string> = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) o[m[1]] = decodeXml(m[2] ?? m[3] ?? '');
  return o;
}

function colIndex(ref: string): number {
  const letters = ref.replace(/[^A-Za-z]/g, '').toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function normalizeNewlines(s: string): string {
  return s.replace(/\r\n?/g, '\n');
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const re = /<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out.push(m[1] ? collectText(m[1]) : '');
  return out;
}

function parseSheetXml(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rm: RegExpExecArray | null;
  let seqRow = 0;
  while ((rm = rowRe.exec(xml))) {
    const ra = attrs(rm[1]);
    const rowNum = ra.r ? parseInt(ra.r, 10) : seqRow + 1;
    seqRow = rowNum;
    const cells: string[] = [];
    const body = rm[2] ?? '';
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    let seqCol = -1;
    while ((cm = cellRe.exec(body))) {
      const ca = attrs(cm[1]);
      const col = ca.r ? colIndex(ca.r) : seqCol + 1;
      seqCol = col;
      const inner = cm[2] ?? '';
      const t = ca.t ?? 'n';
      let val = '';
      if (t === 'inlineStr') {
        const is = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner);
        val = is ? collectText(is[1]) : '';
      } else {
        const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
        const raw = v ? decodeXml(v[1]) : '';
        if (t === 's') val = shared[parseInt(raw, 10)] ?? '';
        else if (t === 'b') val = raw === '1' ? 'TRUE' : 'FALSE';
        else if (t === 'e') val = '';
        else val = raw; // n, str, d: giữ nguyên chuỗi gốc
      }
      cells[col] = normalizeNewlines(val);
    }
    for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = '';
    while (rows.length < rowNum - 1) rows.push([]);
    rows[rowNum - 1] = cells;
  }
  return rows;
}

function resolveTarget(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = (base + target).split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
}

export async function readXlsx(buffer: ArrayBuffer | Uint8Array): Promise<WorkbookData> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length === 0) {
    throw new ImportError('empty-file', 'File rỗng (0 byte).', 'Hãy kiểm tra lại file và chọn lại.');
  }
  // Chữ ký OLE2: file .xls cũ hoặc file .xlsx bị đặt mật khẩu
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new ImportError(
      'legacy-or-encrypted',
      'File này là định dạng .xls cũ (hoặc file Excel có đặt mật khẩu), phiên bản hiện tại chưa đọc được trực tiếp.',
      'Mở file bằng Excel, bỏ mật khẩu nếu có, chọn Lưu thành (Save As) → Excel Workbook (.xlsx) rồi tải lại.',
    );
  }
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new ImportError(
      'not-xlsx',
      'Không đọc được file. File có thể bị hỏng hoặc không phải file Excel (.xlsx).',
      'Hãy mở file bằng Excel, lưu lại thành .xlsx rồi tải lên lần nữa.',
    );
  }
  const wbFile = zip.file('xl/workbook.xml');
  if (!wbFile) {
    throw new ImportError(
      'not-xlsx',
      'File không có cấu trúc của một workbook Excel (.xlsx).',
      'Hãy lưu lại file bằng Excel với định dạng .xlsx.',
    );
  }
  const wbXml = await wbFile.async('string');
  const relsFile = zip.file('xl/_rels/workbook.xml.rels');
  const relsXml = relsFile ? await relsFile.async('string') : '';
  const rels: Record<string, string> = {};
  {
    const re = /<Relationship\b([^>]*?)\/?>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(relsXml))) {
      const a = attrs(m[1]);
      if (a.Id && a.Target) rels[a.Id] = resolveTarget('xl/', a.Target);
    }
  }
  const ssFile = zip.file('xl/sharedStrings.xml');
  const shared = ssFile ? parseSharedStrings(await ssFile.async('string')) : [];

  const sheets: SheetData[] = [];
  const re = /<sheet\b([^>]*?)\/?>/g;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = re.exec(wbXml))) {
    idx++;
    const a = attrs(m[1]);
    const rid = a['r:id'] ?? a['id'];
    const path = (rid && rels[rid]) || `xl/worksheets/sheet${idx}.xml`;
    const f = zip.file(path);
    if (!f) continue; // chartsheet hoặc sheet không có dữ liệu
    const xml = await f.async('string');
    sheets.push({ name: a.name ?? `Sheet${idx}`, rows: parseSheetXml(xml, shared) });
  }
  if (sheets.length === 0) {
    throw new ImportError('no-sheets', 'File Excel không có sheet nào chứa dữ liệu.', 'Hãy kiểm tra lại file.');
  }
  return { sheets };
}
