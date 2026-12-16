import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { normalizePhoneNumber, previewRows, suggestMapping, getColumns } from './phoneParser.ts';
import { readContactWorkbook, readPastedNumbers } from './excelBridge.ts';

test('phone validation uses the selected country without duplicating its calling code', () => {
  for (const raw of ['9876543210', '09876543210', '919876543210', '+91 98765-43210', '00919876543210']) {
    assert.equal(normalizePhoneNumber(raw, 'IN').normalized, '919876543210');
  }
  assert.equal(normalizePhoneNumber('9110400007', 'IN').normalized, '919110400007');
  assert.equal(normalizePhoneNumber('+1 (202) 555-0101', 'IN').normalized, '12025550101');
  assert.equal(normalizePhoneNumber('020 7946 0018', 'GB').normalized, '442079460018');
  assert.equal(normalizePhoneNumber('12025550100', '').normalized, '12025550100');
  for (const raw of ['123456', '9.87654e+09', '123/456', '9.8765', '0113 ext 55', '+999999999', '', '9876543210;9876543211']) {
    assert.equal(normalizePhoneNumber(raw, 'IN').valid, false, raw);
  }
});

test('exact headers favor Mobile over Order Number and preserve custom fields', () => {
  const matrix = [['Order Number', 'Mobile', 'Name', 'Invoice No.', 'Invoice No.'], ['9123456789', '9876543210', 'Asha', 'A-2', 'B-1']];
  const mapping = suggestMapping(matrix);
  assert.deepEqual(mapping, { header: true, phone: 1, name: 2 });
  const [row] = previewRows(matrix, mapping, 'IN');
  assert.equal(row.normalized, '919876543210');
  assert.equal(row.name, 'Asha');
  assert.equal(row.rowNumber, 2);
  assert.deepEqual(row.fields, { order_number: '9123456789', invoice_no: 'A-2', invoice_no_2: 'B-1' });
  assert.equal(getColumns(matrix, mapping).length, 5);
  assert.deepEqual(previewRows(matrix, mapping, 'IN', undefined, undefined, false)[0].fields, {});
});

test('ambiguous headers require selection, and headerless names do not discard the first row', () => {
  const ambiguous = [['Phone', 'Mobile'], ['9876543210', '9876543211']];
  assert.equal(suggestMapping(ambiguous).phone, -1);
  assert.deepEqual(previewRows(ambiguous, suggestMapping(ambiguous), 'IN'), []);
  const rows = [['Maya', '9876543210'], ['Adi', '9876543211']];
  assert.equal(suggestMapping(rows).header, false);
  const mapped = previewRows(rows, { header: false, phone: 1, name: 0 }, 'IN');
  assert.deepEqual(mapped.map((r) => r.name), ['Maya', 'Adi']);
  assert.equal(mapped[0].rowNumber, 1);
});

test('preview distinguishes duplicates, invalid, existing and suppressed records', () => {
  const matrix = [['Mobile'], ['9876543210'], ['+91 98765 43210'], ['123456'], ['9876543211'], ['9876543212']];
  const rows = previewRows(matrix, suggestMapping(matrix), 'IN', new Set(['919876543211', '919876543212']), new Set(['919876543212']));
  assert.deepEqual(rows.map((r) => r.status), ['ready', 'duplicate', 'invalid', 'existing', 'suppressed']);
  assert.match(rows[1].reason, /row 2/);
});

test('pasted tables preserve names, international prefixes and leading zeros', async () => {
  const book = await readPastedNumbers('Phone\tName\n09876543210\tMaya\n+1 202 555 0100\tJosé');
  const matrix = book.select(book.names[0]).rows;
  assert.deepEqual(matrix, [['Phone', 'Name'], ['09876543210', 'Maya'], ['+1 202 555 0100', 'José']]);
  const list = await readPastedNumbers('9876543210,9876543211;9876543212');
  assert.equal(list.select(list.names[0]).rows.length, 3);
});

test('workbook selection honors visible worksheets and rejects formulas as phone numbers', async () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Instructions']]), 'Start');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Phone'], [9876543210], [{ t: 'n', v: 9876543211, f: 'A2+1' }]]), 'Recipients');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Other']]), 'Hidden');
  XLSX.utils.book_set_sheet_visibility(book, 2, 1);
  const file = new File([XLSX.write(book, { type: 'array', bookType: 'xlsx' })], 'source.xlsx');
  const source = await readContactWorkbook(file);
  assert.deepEqual(source.names, ['Start', 'Recipients']);
  assert.throws(() => source.select('Hidden'), /visible/);
  const matrix = source.select('Recipients').rows;
  assert.deepEqual(previewRows(matrix, suggestMapping(matrix), 'IN').map((r) => r.status), ['ready', 'invalid']);
});

test('oversized files and unsupported file types stop before parsing', async () => {
  await assert.rejects(() => readContactWorkbook(new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'large.csv')), /10 MB/);
  await assert.rejects(() => readContactWorkbook(new File(['x'], 'wrong.txt')), /CSV/);
});

