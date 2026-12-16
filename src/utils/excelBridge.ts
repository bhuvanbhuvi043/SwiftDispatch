import { cellText } from './phoneParser';

const MAX_ROWS = 20_000;
const MAX_COLUMNS = 100;
const MAX_CELLS = 600_000;
export type ContactSheet = { name: string; rows: string[][] };
export type ContactWorkbook = { names: string[]; select: (name: string) => ContactSheet };

export async function readContactWorkbook(file: File): Promise<ContactWorkbook> {
  if (!/\.(xlsx|xls|csv)$/i.test(file.name)) throw new Error('Choose an XLSX, XLS or CSV file.');
  if (file.size > 10 * 1024 * 1024) throw new Error('Split files larger than 10 MB before importing.');
  const XLSX = await import('xlsx');
  const csv = /\.csv$/i.test(file.name);
  const workbook = XLSX.read(csv ? await file.text() : await file.arrayBuffer(), {
    type: csv ? 'string' : 'array', raw: true, sheetRows: MAX_ROWS + 2,
    cellHTML: false, cellFormula: true, cellText: true,
  });
  const names = workbook.SheetNames.filter((_, i) => !workbook.Workbook?.Sheets?.[i]?.Hidden);
  if (!names.length) throw new Error('No visible worksheets were found.');
  return {
    names,
    select(name: string) {
      if (!names.includes(name)) throw new Error('Select a visible worksheet.');
      const sheet = workbook.Sheets[name];
      if (!sheet || !sheet['!ref']) return { name, rows: [] };
      const range = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
      const height = range.e.r + 1;
      const width = range.e.c + 1;
      if (height > MAX_ROWS + 1 || width > MAX_COLUMNS || height * width > MAX_CELLS) {
        throw new Error('Split your sheet into at most 20,000 records, 100 columns and 600,000 cells.');
      }
      const rows: string[][] = [];
      for (let r = 0; r < height; r++) {
        const row: string[] = [];
        for (let c = 0; c < width; c++) {
          const cell = sheet[XLSX.utils.encode_cell({ r, c })];
          // Never evaluate workbook formulas or infer missing digits from rounded numbers.
          row.push(!cell ? '' : cell.f ? '[formula]' : cell.t === 'n' && Number.isSafeInteger(cell.v)
            ? String(cell.v) : cellText(cell.w ?? cell.v));
        }
        rows.push(row);
      }
      return { name, rows };
    },
  };
}

export async function readPastedNumbers(text: string): Promise<ContactWorkbook> {
  const content = text.trim();
  if (!content) throw new Error('Paste at least one number.');
  if (content.length > 2_000_000) throw new Error('Split long lists into smaller batches.');
  // A one-line list of comma-separated phone numbers is a list, not a headerless table.
  const numbersOnly = /^[+()\d ,;\-\u00a0]+$/.test(content);
  const input = numbersOnly ? content.replace(/[,;]/g, '\n') : content;
  return readContactWorkbook(new File([input], 'pasted.csv', { type: 'text/csv' }));
}

export function downloadTextFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadWorkbook(filename: string, rows: string[][]): Promise<void> {
  const XLSX = await import('xlsx');
  // Explicit strings preserve leading zeros, '+', and text that resembles a formula.
  const sheet = XLSX.utils.aoa_to_sheet(rows.map((row) => row.map((v) => String(v ?? ''))));
  sheet['!cols'] = (rows[0] ?? []).map((_, i) => ({
    wch: Math.min(48, Math.max(14, ...rows.slice(0, 100).map((row) => (row[i] ?? '').length + 2))),
  }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Records');
  XLSX.writeFile(book, filename, { bookType: 'xlsx', compression: true });
}

export async function downloadSampleExcelTemplate(): Promise<void> {
  await downloadWorkbook('contact-template.xlsx', [['Mobile', 'Name', 'City', 'Invoice no.']]);
}
