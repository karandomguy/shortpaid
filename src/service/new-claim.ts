// Turns the "New claim" form into a claim, and explains anything that is missing or does not add up.
import { decide, money } from '../engine/decide';
import type { ClaimLine, ClaimType } from '../engine/types';
import { parseClaimedRows, parseMoney, parsePricedLines, type Parsed } from './documents';
import { UserError } from './errors';
import { summarise, type ClaimRecord, type Ticket } from './records';

export interface NewClaimForm {
  type: ClaimType;
  retailer: string;
  claimNo: string;
  invoiceNo: string;
  heldBack: string;
  takenOn: string;
  disputeBy: string;
  /** What the retailer says is wrong, as pasted rows. */
  claimRows: string;
  /** Our invoice, as pasted rows. May be empty: ShortPaid then asks finance for it. */
  invoiceRows: string;
}

export interface NewClaim { summary: string; description: string; record: ClaimRecord }

const DAY_MS = 86_400_000;

export function newClaim(form: NewClaimForm, all: Ticket[], today: string): NewClaim {
  // Reuse the spelling already in this space, because repeat claims are found by retailer and invoice.
  const known = (value: string, pick: (t: Ticket) => string) =>
    all.map(pick).find((v) => v.toLowerCase() === value.toLowerCase()) ?? value;
  const retailer = known(text(form.retailer, 'the retailer', 100), (t) => t.record.claim.retailer);
  const id = text(form.claimNo, "the retailer's claim number", 60);
  const invoiceNo = known(text(form.invoiceNo, 'the invoice number', 60), (t) => t.record.claim.invoiceNo);

  const same = all.find(({ record: { claim } }) => claim.retailer === retailer && claim.id.toLowerCase() === id.toLowerCase());
  if (same) throw new UserError(`Claim ${id} from ${retailer} is already here, in ${same.key}.`);

  const deductedCents = parseMoney(form.heldBack.trim());
  if (!deductedCents) throw new UserError('Enter the amount held back, for example 800 or 1,250.50.');

  const takenOn = date(form.takenOn, 'the day the money was held back');
  // Allow one day ahead, because "today" starts earlier in some time zones than on the server.
  if (Date.parse(takenOn) > Date.parse(today) + DAY_MS) throw new UserError('The day the money was held back cannot be in the future.');
  const disputeBy = form.disputeBy ? date(form.disputeBy, 'the last day to dispute') : undefined;
  if (disputeBy && disputeBy < takenOn) throw new UserError('The last day to dispute cannot be before the money was held back.');

  const lines: ClaimLine[] = form.type === 'price'
    ? rows(parsePricedLines(form.claimRows), "The retailer's claim")
      .map((l) => ({ sku: l.sku, qty: l.qty, claimedUnitPriceCents: l.unitPriceCents }))
    : rows(parseClaimedRows(form.claimRows), "The retailer's claim");
  const none = lines.find((l) => l.qty === 0);
  if (none) throw new UserError(`The retailer's claim: the quantity for ${none.sku} must be at least 1.`);

  const record: ClaimRecord = {
    kind: 'claim',
    takenOn,
    claim: { id, retailer, type: form.type, invoiceNo, deductedCents, ...(disputeBy ? { disputeBy } : {}), lines },
    evidence: form.invoiceRows.trim()
      ? { invoice: { ref: invoiceNo, lines: rows(parsePricedLines(form.invoiceRows), 'Your invoice') } }
      : {},
  };
  try {
    decide(record.claim, record.evidence, today);
  } catch (error) {
    throw new UserError(`These details do not fit together: ${(error as Error).message}.`);
  }

  const units = lines.reduce((n, l) => n + l.qty, 0);
  const cases = `${units} ${units === 1 ? 'case' : 'cases'}`;
  const products = lines.length > 3 ? `${lines.length} products` : lines.map((l) => l.sku).join(', ');
  return {
    record,
    summary: form.type === 'shortage'
      ? `${retailer}: ${cases} missing on ${invoiceNo}`
      : `${retailer}: says it was overcharged on ${invoiceNo}`,
    description: form.type === 'shortage'
      ? `${retailer} held back ${money(deductedCents)} and says ${cases} never arrived (${products}).`
      : `${retailer} held back ${money(deductedCents)} and says the price was too high on ${cases} (${products}).`,
  };
}

function text(value: string, what: string, max: number): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean) throw new UserError(`Enter ${what}.`);
  if (clean.length > max) throw new UserError(`Make ${what} shorter. The limit is ${max} characters.`);
  return clean;
}

function date(value: string, what: string): string {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value) throw new UserError(`Choose ${what}.`);
  return value;
}

function rows<T>(parsed: Parsed<T>, what: string): T[] {
  if (!parsed.ok) throw new UserError(`${what}: ${summarise(parsed.errors)}`);
  return parsed.lines;
}
