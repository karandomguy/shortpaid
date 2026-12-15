import type {
  Claim, ClaimLine, Decision, EarlierClaim, Evidence, LineDecision, ProofRequest, Verdict,
} from './types';

const URGENT_DAYS = 7;
const DAY_MS = 86_400_000;

/**
 * Decide what to do with one retailer deduction.
 * Guarantee: fightCents + acceptCents + unresolvedCents === claim.deductedCents.
 */
export function decide(claim: Claim, evidence: Evidence, today: string): Decision {
  validate(claim, evidence);

  const proofRequests: ProofRequest[] = [];
  const ask = (request: ProofRequest) => {
    if (!proofRequests.some((p) => p.team === request.team && p.need === request.need)) {
      proofRequests.push(request);
    }
  };

  let lines: LineDecision[] = [];
  let outsideLinesCents = claim.deductedCents;

  if (!evidence.invoice) {
    ask({ team: 'finance', doc: 'invoice', need: `Invoice ${claim.invoiceNo}` });
  } else {
    lines = claim.lines.map((line) =>
      claim.type === 'shortage'
        ? decideShortage(claim, line, evidence, ask)
        : decidePrice(claim, line, evidence, ask));

    const explained = sum(lines, (l) => l.fightCents + l.acceptCents + l.unresolvedCents);
    if (explained > claim.deductedCents) {
      // The claim contradicts itself, so no split of the money can be trusted.
      lines = [];
      ask({ team: 'finance', doc: 'other', need: 'A corrected claim from the retailer: its lines add up to more than it deducted' });
    } else {
      outsideLinesCents = claim.deductedCents - explained;
      if (outsideLinesCents > 0) {
        ask({ team: 'finance', doc: 'other', need: `A breakdown from the retailer for ${money(outsideLinesCents)} that no claim line explains` });
      }
    }
  }

  const fightCents = sum(lines, (l) => l.fightCents);
  const acceptCents = sum(lines, (l) => l.acceptCents);
  const unresolvedCents = sum(lines, (l) => l.unresolvedCents) + outsideLinesCents;
  const verdict = pickVerdict(fightCents, acceptCents, unresolvedCents);

  return {
    verdict,
    headline: headline(verdict, fightCents, acceptCents, unresolvedCents),
    fightCents, acceptCents, unresolvedCents, lines, proofRequests,
    deadline: deadline(claim.disputeBy, today),
  };
}

function decideShortage(
  claim: Claim, line: ClaimLine, evidence: Evidence, ask: (p: ProofRequest) => void,
): LineDecision {
  const invoice = evidence.invoice!;
  const billed = invoice.lines.find((l) => l.sku === line.sku);
  if (!billed) return notBilled(line, invoice.ref, ask);

  const price = billed.unitPriceCents;
  const earlier = earlierUnits(claim, line.sku, evidence.earlierClaims);
  const receipt = evidence.receipt;
  const received = receipt?.lines.find((l) => l.sku === line.sku);
  if (!receipt || !receipt.signed || !received) {
    // With a receipt the count below settles repeats. Without one, an identical claim is the best proof.
    if (earlier.repeat) {
      return split(line.sku, price, line.qty, 0, 0,
        `Already deducted for the same ${line.qty} units in claim ${earlier.repeat.id}.`,
        [invoice.ref, earlier.repeat.id]);
    }
    const need = !receipt ? `Signed delivery receipt for invoice ${claim.invoiceNo}`
      : !receipt.signed ? `A signed copy of delivery receipt ${receipt.ref}`
        : `The received count for ${line.sku}, which is missing from receipt ${receipt.ref}`;
    ask({ team: 'warehouse', doc: 'receipt', need });
    return split(line.sku, price, 0, 0, line.qty, `Cannot judge yet. Needed: ${need}.`,
      [invoice.ref, ...(receipt ? [receipt.ref] : [])]);
  }

  const reallyShort = Math.max(0, billed.qty - received.receivedQty);
  const stillOwed = Math.max(0, reallyShort - earlier.units);
  const acceptQty = Math.min(line.qty, stillOwed);
  const already = earlier.units > 0 ? ` ${earlier.units} were already deducted in earlier claims.` : '';
  return split(line.sku, price, line.qty - acceptQty, acceptQty, 0,
    `Billed ${billed.qty}, signed for ${received.receivedQty}, so ${reallyShort} were short. The retailer claims ${line.qty}.${already}`,
    [invoice.ref, receipt.ref, ...earlier.ids]);
}

function decidePrice(
  claim: Claim, line: ClaimLine, evidence: Evidence, ask: (p: ProofRequest) => void,
): LineDecision {
  const invoice = evidence.invoice!;
  const billed = invoice.lines.find((l) => l.sku === line.sku);
  if (!billed) return notBilled(line, invoice.ref, ask);

  const claimedGap = billed.unitPriceCents - line.claimedUnitPriceCents!;
  const total = claimedGap * line.qty;
  const base = { sku: line.sku, fightQty: 0, acceptQty: 0, unresolvedQty: 0, fightCents: 0, acceptCents: 0, unresolvedCents: 0 };

  const earlier = earlierUnits(claim, line.sku, evidence.earlierClaims);
  if (earlier.repeat) {
    return { ...base, fightQty: line.qty, fightCents: total,
      reason: `Already deducted for the same ${line.qty} units in claim ${earlier.repeat.id}.`,
      sources: [invoice.ref, earlier.repeat.id] };
  }

  const ordered = evidence.order?.lines.find((l) => l.sku === line.sku);
  if (!evidence.order || !ordered) {
    const need = evidence.order
      ? `The agreed price for ${line.sku}, which is missing from order ${evidence.order.ref}`
      : `Purchase order for invoice ${claim.invoiceNo}, showing the agreed price`;
    ask({ team: 'sales', doc: 'order', need });
    return { ...base, unresolvedQty: line.qty, unresolvedCents: total,
      reason: `Cannot judge yet. Needed: ${need}.`, sources: [invoice.ref] };
  }

  // Only units we billed, and that no earlier claim covered, can have been overcharged.
  const validQty = Math.min(line.qty, Math.max(0, billed.qty - earlier.units));
  const realGap = Math.max(0, billed.unitPriceCents - ordered.unitPriceCents);
  const acceptCents = Math.min(claimedGap, realGap) * validQty;
  return { ...base,
    acceptQty: acceptCents > 0 ? validQty : 0,
    fightQty: acceptCents > 0 ? line.qty - validQty : line.qty,
    acceptCents, fightCents: total - acceptCents,
    reason: `Billed at ${money(billed.unitPriceCents)}, ordered at ${money(ordered.unitPriceCents)}. The retailer claims ${money(line.claimedUnitPriceCents!)}.`,
    sources: [invoice.ref, evidence.order.ref, ...earlier.ids] };
}

/** Units the retailer already took money for, and any claim that is an exact repeat of this line. */
function earlierUnits(claim: Claim, sku: string, earlierClaims: EarlierClaim[] = []) {
  const held = earlierClaims.filter((e) =>
    e.id !== claim.id && !e.reversed && e.type === claim.type
    && e.retailer === claim.retailer && e.invoiceNo === claim.invoiceNo
    && e.lines.some((l) => l.sku === sku));
  const current = claim.lines.find((l) => l.sku === sku)!;
  const repeat = held.find((e) => e.lines.some((l) =>
    l.sku === sku && l.qty === current.qty && l.claimedUnitPriceCents === current.claimedUnitPriceCents));
  const units = held.reduce((n, e) => n + sum(e.lines.filter((l) => l.sku === sku), (l) => l.qty), 0);
  return { repeat, units, ids: held.map((e) => e.id) };
}

/** We cannot price a product that is not on the invoice, so its money stays outside the lines. */
function notBilled(line: ClaimLine, invoiceRef: string, ask: (p: ProofRequest) => void): LineDecision {
  ask({ team: 'finance', doc: 'other', need: `Why ${line.sku} was claimed: it is not on invoice ${invoiceRef}` });
  return split(line.sku, 0, 0, 0, line.qty, `${line.sku} is not on the invoice.`, [invoiceRef]);
}

function split(
  sku: string, price: number, fightQty: number, acceptQty: number, unresolvedQty: number,
  reason: string, sources: string[],
): LineDecision {
  return {
    sku, fightQty, acceptQty, unresolvedQty,
    fightCents: fightQty * price, acceptCents: acceptQty * price, unresolvedCents: unresolvedQty * price,
    reason, sources,
  };
}

function pickVerdict(fight: number, accept: number, unresolved: number): Verdict {
  if (unresolved > 0) return 'needs_proof';
  if (fight > 0 && accept > 0) return 'split';
  return fight > 0 ? 'fight' : 'accept';
}

function headline(verdict: Verdict, fight: number, accept: number, unresolved: number): string {
  if (verdict === 'fight') return `Fight all ${money(fight)}`;
  if (verdict === 'accept') return `Accept all ${money(accept)}`;
  if (verdict === 'split') return `Fight ${money(fight)}, accept ${money(accept)}`;
  const known = [fight > 0 && `fight ${money(fight)}`, accept > 0 && `accept ${money(accept)}`].filter(Boolean);
  return `Proof missing for ${money(unresolved)}${known.length ? `. So far: ${known.join(', ')}` : ''}`;
}

function deadline(disputeBy: string | undefined, today: string): Decision['deadline'] {
  if (!disputeBy) return { status: 'unknown' };
  const daysLeft = Math.round((parseDay(disputeBy) - parseDay(today)) / DAY_MS);
  return { daysLeft, status: daysLeft < 0 ? 'passed' : daysLeft <= URGENT_DAYS ? 'urgent' : 'open' };
}

function parseDay(day: string): number {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day) {
    throw new Error(`Not a valid date (YYYY-MM-DD): ${day}`);
  }
  return ms;
}

function validate(claim: Claim, evidence: Evidence): void {
  const whole = (n: number | undefined, what: string, min = 0) => {
    if (!Number.isSafeInteger(n) || n! < min) throw new Error(`${what} must be a whole number of at least ${min}`);
  };
  const unique = (skus: string[], what: string) => {
    if (new Set(skus).size !== skus.length) throw new Error(`${what} lists the same product twice`);
  };

  whole(claim.deductedCents, 'Deducted amount', 1);
  unique(claim.lines.map((l) => l.sku), 'The claim');
  for (const l of claim.lines) {
    whole(l.qty, `Claimed quantity for ${l.sku}`, 1);
    if (claim.type === 'price') whole(l.claimedUnitPriceCents, `Claimed price for ${l.sku}`);
  }
  for (const [name, doc] of [['The order', evidence.order], ['The invoice', evidence.invoice]] as const) {
    if (!doc) continue;
    unique(doc.lines.map((l) => l.sku), name);
    for (const l of doc.lines) {
      whole(l.qty, `${name} quantity for ${l.sku}`);
      whole(l.unitPriceCents, `${name} price for ${l.sku}`);
    }
  }
  if (evidence.receipt) {
    unique(evidence.receipt.lines.map((l) => l.sku), 'The receipt');
    for (const l of evidence.receipt.lines) whole(l.receivedQty, `Received quantity for ${l.sku}`);
  }
  if (claim.type === 'price' && evidence.invoice) {
    for (const l of claim.lines) {
      const billed = evidence.invoice.lines.find((b) => b.sku === l.sku);
      if (billed && l.claimedUnitPriceCents! >= billed.unitPriceCents) {
        throw new Error(`Claimed price for ${l.sku} is not below the billed price, so there is nothing to deduct`);
      }
    }
  }
}

function sum<T>(items: T[], pick: (item: T) => number): number {
  return items.reduce((total, item) => total + pick(item), 0);
}

export function money(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
