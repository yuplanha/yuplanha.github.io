// Tạo file .xlsx tối giản cho kiểm thử (hỗ trợ sharedStrings hoặc inlineStr, sheet và hàng tiêu đề tùy ý).
import JSZip from 'jszip';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '&#10;');
const colName = (i: number) => String.fromCharCode(65 + i);

export interface SheetSpec {
  name: string;
  rows: (string | number | null)[][];
  startRow?: number; // hàng đầu tiên chứa dữ liệu (1-based), mặc định 1
}

export async function makeXlsx(sheets: SheetSpec[], opts: { shared?: boolean; rich?: boolean } = {}): Promise<Uint8Array> {
  const zip = new JSZip();
  const shared: string[] = [];
  const sIndex = (s: string) => {
    let i = shared.indexOf(s);
    if (i < 0) i = shared.push(s) - 1;
    return i;
  };
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
      .map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join('')}</Relationships>`,
  );
  sheets.forEach((sh, si) => {
    const start = sh.startRow ?? 1;
    let xml = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
    sh.rows.forEach((row, ri) => {
      const rn = start + ri;
      xml += `<row r="${rn}">`;
      row.forEach((v, ci) => {
        if (v === null || v === undefined || v === '') return;
        const ref = colName(ci) + rn;
        if (typeof v === 'number') xml += `<c r="${ref}"><v>${v}</v></c>`;
        else if (opts.shared) xml += `<c r="${ref}" t="s"><v>${sIndex(v)}</v></c>`;
        else xml += `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
      });
      xml += '</row>';
    });
    xml += '</sheetData></worksheet>';
    zip.file(`xl/worksheets/sheet${si + 1}.xml`, xml);
  });
  if (opts.shared) {
    zip.file(
      'xl/sharedStrings.xml',
      `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${shared
        .map((s) => {
          if (opts.rich && s.length > 4) {
            const h = Math.floor(s.length / 2);
            return `<si><r><rPr><b/></rPr><t xml:space="preserve">${esc(s.slice(0, h))}</t></r><r><t xml:space="preserve">${esc(s.slice(h))}</t></r><rPh sb="0" eb="1"><t>XX</t></rPh></si>`;
          }
          return `<si><t xml:space="preserve">${esc(s)}</t></si>`;
        })
        .join('')}</sst>`,
    );
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
