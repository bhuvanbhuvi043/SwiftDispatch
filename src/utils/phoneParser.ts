import { getCountries, getCountryCallingCode, isSupportedCountry, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';

const regions = new Intl.DisplayNames(['en'], { type: 'region' });
export const COUNTRY_OPTIONS = [
  { code: '', label: 'International numbers only' },
  ...getCountries().map((code) => ({
    code,
    label: `${regions.of(code) ?? code} (+${getCountryCallingCode(code)})`,
  })).sort((a, b) => a.label.localeCompare(b.label)),
];

type ParsedNumber = { normalized: string; display: string; valid: boolean; reason?: string };

export function normalizePhoneNumber(raw: string, country = 'IN'): ParsedNumber {
  const value = String(raw ?? '').trim();
  const invalid = (reason: string): ParsedNumber => ({ normalized: '', display: value, valid: false, reason });
  if (!value) return invalid('Missing phone number');
  if (value.length > 50 || !/^\+?[\d ()\-\u00a0]+$/.test(value)) {
    return invalid('Use one phone number with no letters, extensions or decimals');
  }
  const compact = value.replace(/[ ()\-\u00a0]/g, '').replace(/^00/, '+');
  const international = compact.startsWith('+');
  const region = country.toUpperCase() as CountryCode;
  if (!international && !country) {
    // Digits-only E.164 values are common in messaging exports.
    if (!/^[1-9]\d{6,14}$/.test(compact)) return invalid('Include the country calling code');
  }
  if (!international && country && !isSupportedCountry(region)) return invalid('Choose a valid country');
  const parsed = parsePhoneNumberFromString(
    !country && !international ? '+' + compact : compact,
    { ...(country && !international ? { defaultCountry: region } : {}), extract: false },
  );
  if (!parsed?.isValid()) return invalid('Check the country code and number length');
  if (!international && country && parsed.countryCallingCode !== getCountryCallingCode(region)) {
    return invalid('Include + and the country calling code for international numbers');
  }
  return { valid: true, normalized: parsed.number.slice(1), display: parsed.formatInternational() };
}

export interface ColumnMapping {
  header: boolean;
  phone: number;
  name: number;
}

export interface ImportPreviewRow {
  rowNumber: number;
  rawPhone: string;
  normalized: string;
  display: string;
  name: string;
  fields: Record<string, string>;
  status: 'ready' | 'invalid' | 'duplicate' | 'existing' | 'suppressed';
  reason: string;
}

export function cellText(value: unknown): string {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return String(value);
  return String(value ?? '').trim();
}

const phoneHeader = /^(?:(?:mobile|phone|whats\s?app|telephone|cell|contact|mob|tel)(?:\s*(?:no\.?|number|#))?|msisdn|e164)$/i;
const nameHeader = /^(?:(?:full|customer|first|client|contact|recipient)\s*)?name$/i;

export function suggestMapping(matrix: string[][]): ColumnMapping {
  const cells = (matrix[0] ?? []).map((cell) => cell.trim().replace(/[_-]+/g, ' '));
  const phoneMatches = cells.flatMap((cell, i) => phoneHeader.test(cell) ? [i] : []);
  const name = cells.findIndex((cell) => nameHeader.test(cell));
  const header = phoneMatches.length > 0 || name >= 0;
  const width = matrix.reduce((n, row) => Math.max(n, row.length), 0);
  const phone = phoneMatches.length === 1 ? phoneMatches[0] : width === 1 && name < 0 ? 0 : -1;
  return { header, phone, name };
}

export function getColumns(matrix: string[][], mapping: ColumnMapping) {
  const width = matrix.reduce((n, row) => Math.max(n, row.length), 0);
  const used = new Set(['name', 'number', 'group', 'row', 'phone', 'constructor', 'prototype', '__proto__']);
  return Array.from({ length: width }, (_, i) => {
    const label = (mapping.header ? matrix[0]?.[i]?.trim() : '') || `Column ${i + 1}`;
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 34);
    const base = /^[a-z]/.test(slug) ? slug : `column_${i + 1}`;
    let key = base;
    for (let suffix = 2; used.has(key); suffix++) key = `${base}_${suffix}`;
    used.add(key);
    return { label, key, index: i };
  });
}

export function previewRows(
  matrix: string[][],
  mapping: ColumnMapping,
  country: string,
  existing: Set<string> = new Set(),
  suppressed: Set<string> = new Set(),
  includeFields = true,
): ImportPreviewRow[] {
  if (mapping.phone < 0 || mapping.phone === mapping.name) return [];
  const extras = includeFields ? getColumns(matrix, mapping).filter(({ index }) => ![mapping.phone, mapping.name].includes(index)) : [];
  const seen = new Map<string, number>();
  const result: ImportPreviewRow[] = [];
  matrix.forEach((row, idx) => {
    if ((mapping.header && idx === 0) || !row.some((cell) => cell.trim())) return;
    const rawPhone = cellText(row[mapping.phone]);
    const { normalized, display, valid, reason } = normalizePhoneNumber(rawPhone, country);
    const fields = Object.fromEntries(extras.filter(({ index }) => row[index]?.trim()).map(({ key, index }) => [key, cellText(row[index])]));
    const item: ImportPreviewRow = {
      rowNumber: idx + 1, rawPhone, normalized, display, fields,
      name: cellText(row[mapping.name]), status: 'ready', reason: '',
    };
    if (!valid) {
      item.status = 'invalid';
      item.reason = reason || 'Invalid number';
    } else if (suppressed.has(normalized)) {
      item.status = 'suppressed';
      item.reason = 'Opted out. New consent must be recorded individually.';
    } else if (existing.has(normalized)) {
      item.status = 'existing';
      item.reason = 'Already in your contacts. No changes will be made.';
    } else if (seen.has(normalized)) {
      item.status = 'duplicate';
      item.reason = `Same number as row ${seen.get(normalized)}`;
    } else if (item.name.length > 120 || Object.values(fields).some((value) => value.length > 500) || Object.keys(fields).length > 30) {
      item.status = 'invalid';
      item.reason = 'Limit names to 120 characters and 30 extra fields to 500 characters each';
    } else {
      seen.set(normalized, item.rowNumber);
    }
    result.push(item);
  });
  return result;
}
