// Turns a deduction report (one row per claimed product) into claims, and explains every row it cannot use.
import { money } from '../engine/decide';
import type { ClaimType } from '../engine/types';
import { parseMoney, splitRows, wholeNumber } from './documents';
import { newClaim, type NewClaim, type NewClaimForm } from './new-claim';
import type { Ticket } from './records';

export const MAX_IMPORT = 50; // Jira creates at most 50 tickets in one request.
const DAY_MS = 86_400_000;

/** Days each retailer allows for a dispute, typed in by the user. Keyed by lower-case retailer name. */
export type Windows = Record<string, { retailer: string; days: number }>;

const COLUMNS = {
  retailer: ['retailer', 'customer'],
  claimNo: ['claim', 'claim number', 'claim no', 'claim #', 'deduction number', 'deduction'],
  invoiceNo: ['invoice', 'invoice number', 'invoice no', 'invoice #'],
  type: ['type', 'reason', 'claim type'],
  sku: ['sku', 'product', 'item', 'product code'],
  qty: ['qty', 'quantity', 'cases', 'units'],
  claimedPrice: ['claimed price', 'agreed price', 'retailer price'],
  heldBack: ['held back', 'amount', 'deducted', 'deduction amount'],
  takenOn: ['date', 'taken on', 'deduction date'],
  disputeBy: ['dispute by', 'deadline', 'last day to dispute'],
  invoiceQty: ['invoice qty', 'billed qty', 'invoiced qty'],
  invoicePrice: ['invoice price', 'billed price', 'invoiced price'],
} as const;
type Column = keyof typeof COLUMNS;
const REQUIRED: Column[] = ['retailer', 'claimNo', 'invoiceNo', 'sku', 'qty', 'heldBack'];

export interface ImportItem {
  claimNo: string;
  retailer: string;
  invoiceNo: string;
  heldBack: string;
  deadline: string;
  status: 'new' | 'exists' | 'problem';
  note: string;
  /** Only for new claims: what will be created. */
  claim?: NewClaim;
}

export interface ImportPlan { items: ImportItem[]; problems: string[]; newCount: number }

export const windowFor = (windows: Windows, retailer: string) => windows[retailer.trim().toLowerCase()];

/** Last day to dispute, from the retailer's window. Undefined if the user has not set one. */
export function deadlineFrom(windows: Windows, retailer: string, takenOn: string): string | undefined {
  const w = windowFor(windows, retailer);
  return w ? new Date(Date.parse(`${takenOn}T00:00:00Z`) + w.days * DAY_MS).toISOString().slice(0, 10) : undefined;
}

/** Reads the report and checks every claim in it against the claims already in Jira. Creates nothing. */
export function planImport(text: string, existing: Ticket[], windows: Windows, today: string): ImportPlan {
  const rows = splitRows(text);
  if (rows.length === 0) return { items: [], problems: ['The report is empty.'], newCount: 0 };
  const header = rows[0].cells.map((c) => c.toLowerCase().replace(/[_\s]+/g, ' ').trim());
  const at = {} as Partial<Record<Column, number>>;
  for (const name of Object.keys(COLUMNS) as Column[]) {
    const i = COLUMNS[name].map((n) => header.indexOf(n)).find((x) => x >= 0);
    if (i !== undefined) at[name] = i;
  }
  const missing = REQUIRED.filter((c) => at[c] === undefined);
  if (missing.length) {
    return { items: [], problems: [`The first row must name these columns: ${missing.map((c) => COLUMNS[c][0]).join(', ')}.`], newCount: 0 };
  }

  // One claim can have several rows, one per product.
  const groups = new Map<string, { number: number; cells: Record<Column, string> }[]>();
  for (const row of rows.slice(1)) {
    const cells = {} as Record<Column, string>;
    for (const name of Object.keys(at) as Column[]) cells[name] = (row.cells[at[name]!] ?? '').trim();
    const key = JSON.stringify([cells.retailer.toLowerCase(), cells.claimNo.toLowerCase()]);
    groups.set(key, [...(groups.get(key) ?? []), { number: row.number, cells }]);
  }
  if (groups.size > MAX_IMPORT) {
    return { items: [], problems: [`The report has ${groups.size} claims. Import at most ${MAX_IMPORT} at a time.`], newCount: 0 };
  }

  const seen = [...existing];
  const items: ImportItem[] = [];
  for (const group of groups.values()) {
    const first = group[0].cells;
    const base = { claimNo: first.claimNo || `(row ${group[0].number})`, retailer: first.retailer, invoiceNo: first.invoiceNo };
    try {
      const form = toForm(group, windows, today);
      const claim = newClaim(form, seen, today);
      seen.push({ id: String(1e12 + seen.length), key: '', summary: claim.summary, record: claim.record });
      items.push({
        ...base, heldBack: money(claim.record.claim.deductedCents), status: 'new', claim,
        deadline: claim.record.claim.disputeBy ?? 'Not set',
        note: !form.disputeBy ? `No deadline: set ${first.retailer}'s dispute window to fill it in`
          : first.disputeBy ? 'Ready' : `Ready. Deadline from ${first.retailer}'s ${windowFor(windows, first.retailer)!.days}-day window`,
      });
    } catch (error) {
      const message = (error as Error).message;
      const already = /already here, in (\S+?)\.?$/.exec(message);
      items.push({
        ...base, heldBack: '-', deadline: '-',
        status: already ? 'exists' : 'problem',
        note: already ? `Already in ${already[1]}, so it is skipped` : message,
      });
    }
  }
  return { items, problems: [], newCount: items.filter((i) => i.status === 'new').length };
}

function toForm(group: { number: number; cells: Record<Column, string> }[], windows: Windows, today: string): NewClaimForm {
  const rows = group.map((r) => r.cells);
  const where = group.length === 1 ? `Row ${group[0].number}` : `Rows ${group.map((r) => r.number).join(', ')}`;
  const fail = (what: string): never => { throw new Error(`${where}: ${what}.`); };
  const same = (name: Column, what: string) => {
    const values = new Set(rows.map((r) => r[name] ?? ''));
    if (values.size > 1) fail(`the rows of one claim show different ${what}`);
    return rows[0][name] ?? '';
  };

  const priced = rows.some((r) => r.claimedPrice);
  const typeText = same('type', 'types').toLowerCase();
  const type: ClaimType = /price|pricing|overcharge/.test(typeText) || priced ? 'price' : 'shortage';
  if (type === 'price' && rows.some((r) => !r.claimedPrice)) fail('a price claim needs the claimed price on every row');

  let heldCents = 0;
  for (const r of rows) {
    const cents = parseMoney(r.heldBack.replace(/,(?=\d{3}\b)/g, ''));
    if (cents === undefined) fail(`"${r.heldBack || 'empty'}" is not an amount held back`);
    heldCents += cents!;
  }
  for (const r of rows) if (wholeNumber(r.qty) === undefined) fail(`"${r.qty || 'empty'}" is not a quantity`);

  const takenOn = same('takenOn', 'dates') || today;
  const disputeBy = same('disputeBy', 'deadlines') || deadlineFrom(windows, rows[0].retailer, takenOn) || '';
  const withInvoice = rows.every((r) => r.invoiceQty && r.invoicePrice);
  return {
    type,
    retailer: rows[0].retailer,
    claimNo: rows[0].claimNo,
    invoiceNo: same('invoiceNo', 'invoice numbers'),
    heldBack: (heldCents / 100).toFixed(2),
    takenOn,
    disputeBy,
    claimRows: [type === 'price' ? 'sku,qty,unit price' : 'sku,qty',
      ...rows.map((r) => [r.sku, r.qty, ...(type === 'price' ? [r.claimedPrice] : [])].map(csv).join(','))].join('\n'),
    invoiceRows: withInvoice
      ? ['sku,qty,unit price', ...rows.map((r) => [r.sku, r.invoiceQty, r.invoicePrice].map(csv).join(','))].join('\n')
      : '',
  };
}

const csv = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Checks and tidies the dispute windows a person typed in. */
export function cleanWindows(input: unknown): Windows {
  const out: Windows = {};
  if (!Array.isArray(input)) return out;
  for (const item of input.slice(0, 100)) {
    const retailer = String(item?.retailer ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const raw = String(item?.days ?? '').trim();
    if (!retailer || !raw) continue;
    const days = wholeNumber(raw);
    if (days === undefined || days < 1 || days > 730) throw new Error(`${retailer}: the window must be a number of days from 1 to 730.`);
    out[retailer.toLowerCase()] = { retailer, days };
  }
  return out;
}
