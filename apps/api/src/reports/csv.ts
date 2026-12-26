export type CsvCell = string | number | null;

/**
 * Ô bắt đầu bằng các ký tự này, kể cả sau khoảng trắng, có thể bị phần mềm bảng tính hiểu là công thức;
 * tên và nội dung do thành viên nhập nên phải chặn (CSV injection). Số do hệ thống tính giữ nguyên.
 */
const FORMULA_START = /^\s*[=+\-@\t\r]/;

function toCell(value: CsvCell): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV theo RFC 4180, có BOM để Excel đọc đúng tiếng Việt. */
export function toCsv(rows: ReadonlyArray<ReadonlyArray<CsvCell>>): string {
  return `\uFEFF${rows.map((row) => row.map(toCell).join(',')).join('\r\n')}\r\n`;
}
