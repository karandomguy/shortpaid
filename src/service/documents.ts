// Reads orders, invoices and receipts from CSV text or cells pasted from a spreadsheet.

export interface PricedRow { sku: string; qty: number; unitPriceCents: number }
export interface ReceivedRow { sku: string; receivedQty: number }
export type Parsed<T> = { ok: true; lines: T[] } | { ok: false; errors: string[] };

const MAX_ROWS = 500;
const NAMES = {
  sku: ['sku', 'product', 'item', 'product code'],
  qty: ['qty', 'quantity', 'cases', 'units'],
  price: ['unit price', 'price', 'unit cost', 'price per case'],
  received: ['received', 'received qty', 'qty received', 'quantity received', 'received quantity'],
};

/** Orders and invoices: product, quantity, unit price. */
export function parsePricedLines(text: string): Parsed<PricedRow> {
  return parse(text, { sku: NAMES.sku, qty: NAMES.qty, price: NAMES.price }, (cells, fail) => ({
    sku: cells.sku,
    qty: wholeNumber(cells.qty) ?? fail('quantity', cells.qty),
    unitPriceCents: cents(cells.price) ?? fail('unit price', cells.price),
  }));
}

/** What a retailer says never arrived: product, quantity. */
export function parseClaimedRows(text: string): Parsed<{ sku: string; qty: number }> {
  return parse(text, { sku: NAMES.sku, qty: NAMES.qty }, (cells, fail) => ({
    sku: cells.sku,
    qty: wholeNumber(cells.qty) ?? fail('quantity', cells.qty),
  }));
}

/** Delivery receipts: product, quantity received. */
export function parseReceiptLines(text: string): Parsed<ReceivedRow> {
  return parse(text, { sku: NAMES.sku, received: [...NAMES.received, ...NAMES.qty] }, (cells, fail) => ({
    sku: cells.sku,
    receivedQty: wholeNumber(cells.received) ?? fail('received quantity', cells.received),
  }));
}

function parse<K extends string, T extends { sku: string }>(
  text: string,
  columns: Record<K | 'sku', string[]>,
  toLine: (cells: Record<K | 'sku', string>, fail: (what: string, value: string) => number) => T,
): Parsed<T> {
  const rows = splitRows(text);
  if (rows.length === 0) return { ok: false, errors: ['The document is empty'] };
  if (rows.length - 1 > MAX_ROWS) return { ok: false, errors: [`Too many rows. The limit is ${MAX_ROWS}`] };

  const header = rows[0].cells.map((c) => c.toLowerCase().replace(/[_\s]+/g, ' ').trim());
  const at = {} as Record<K | 'sku', number>;
  const errors: string[] = [];
  for (const name of Object.keys(columns) as (K | 'sku')[]) {
    // Try the names in order, so "received" wins over a plain "qty" column.
    const found = columns[name].map((n) => header.indexOf(n)).find((i) => i >= 0);
    if (found === undefined) errors.push(`Row 1: no "${columns[name][0]}" column`);
    else at[name] = found;
  }
  if (errors.length) return { ok: false, errors };
  if (rows.length === 1) return { ok: false, errors: ['There are no rows under the header'] };

  const lines: T[] = [];
  const seen = new Set<string>();
  for (const row of rows.slice(1)) {
    const cells = {} as Record<K | 'sku', string>;
    for (const name of Object.keys(at) as (K | 'sku')[]) cells[name] = (row.cells[at[name]] ?? '').trim();
    const before = errors.length;
    const fail = (what: string, value: string) => {
      errors.push(`Row ${row.number}: ${value ? `${what} "${value}" is not valid` : `${what} is missing`}`);
      return 0;
    };
    if (!cells.sku) fail('product', '');
    else if (seen.has(cells.sku)) errors.push(`Row ${row.number}: ${cells.sku} is listed twice`);
    seen.add(cells.sku);
    const line = toLine(cells, fail);
    if (errors.length === before) lines.push(line);
  }
  return errors.length ? { ok: false, errors } : { ok: true, lines };
}

/** Splits text into cells. Handles commas, tabs, semicolons, quotes and blank rows. */
export function splitRows(text: string): { number: number; cells: string[] }[] {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.split(/\r?\n/).find((l) => l.trim()) ?? '';
  const separator = ['\t', ';', ','].find((s) => firstLine.includes(s)) ?? ',';
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell.trim() === '') { quoted = true; cell = ''; } else if (ch === separator) {
      rows[rows.length - 1].push(cell); cell = '';
    } else if (ch === '\n') {
      rows[rows.length - 1].push(cell); cell = ''; rows.push([]);
    } else if (ch !== '\r') cell += ch;
  }
  rows[rows.length - 1].push(cell);
  return rows
    .map((cells, i) => ({ number: i + 1, cells }))
    .filter((row) => row.cells.some((c) => c.trim()));
}

const THOUSANDS = /^\d{1,3}(,\d{3})+(\.\d+)?$/;

function plain(value: string): string {
  return THOUSANDS.test(value) ? value.replace(/,/g, '') : value;
}

export function wholeNumber(value: string): number | undefined {
  const v = plain(value);
  return /^\d{1,9}(\.0+)?$/.test(v) ? Number.parseInt(v, 10) : undefined;
}

/** "$1,250.50" to 125050. Undefined if it is not an amount. */
export const parseMoney = (value: string): number | undefined => cents(value);

/** Works on the digits, because 19.99 * 100 is not exactly 1999. */
function cents(value: string): number | undefined {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(plain(value.replace(/^\$\s*/, '')));
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : undefined;
}
