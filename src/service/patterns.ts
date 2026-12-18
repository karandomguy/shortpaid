// Finds where money is lost again and again, so a supplier can fix the cause instead of only fighting claims.
import { money } from '../engine/decide';
import type { Decision } from '../engine/types';
import type { Ticket } from './records';

const CAUSES = {
  shortage: { cause: 'Short delivery', fix: 'Check how this product is counted and loaded before it leaves.' },
  price: { cause: 'Wrong price on the invoice', fix: 'Make the invoice price match the order.' },
} as const;

/** Uses only money that proof has already settled. Nothing here is an estimate. */
export function findPatterns(decided: { ticket: Ticket; decision: Decision }[]) {
  const losses = new Map<string, { product: string; type: keyof typeof CAUSES; cents: number; cases: number; tickets: string[] }>();
  const retailers = new Map<string, { claims: number; held: number; wrong: number; valid: number; won: number }>();

  for (const { ticket, decision } of decided) {
    const { claim, result } = ticket.record;
    const r = retailers.get(claim.retailer) ?? { claims: 0, held: 0, wrong: 0, valid: 0, won: 0 };
    retailers.set(claim.retailer, {
      claims: r.claims + 1,
      held: r.held + claim.deductedCents,
      wrong: r.wrong + decision.fightCents,
      valid: r.valid + decision.acceptCents,
      won: r.won + (result?.paidCents ?? 0),
    });
    for (const line of decision.lines) {
      if (line.acceptCents === 0) continue;
      const key = JSON.stringify([claim.type, line.sku]);
      const loss = losses.get(key) ?? { product: line.sku, type: claim.type, cents: 0, cases: 0, tickets: [] };
      losses.set(key, {
        ...loss, cents: loss.cents + line.acceptCents, cases: loss.cases + line.acceptQty, tickets: [...loss.tickets, ticket.key],
      });
    }
  }

  const byCause = new Map<string, number>();
  for (const { type, cents } of losses.values()) byCause.set(CAUSES[type].cause, (byCause.get(CAUSES[type].cause) ?? 0) + cents);

  return {
    /** Totals per cause, so nobody has to add the rows up themselves. */
    causes: [...byCause].sort(([, a], [, b]) => b - a).map(([cause, cents]) => ({ cause, lost: money(cents) })),
    losses: [...losses.values()].sort((a, b) => b.cents - a.cents).map(({ product, type, cents, cases, tickets }) => ({
      product, ...CAUSES[type], lost: money(cents), lostDollars: cents / 100, cases, tickets,
    })),
    retailers: [...retailers].sort(([, a], [, b]) => b.wrong - a.wrong).map(([retailer, r]) => ({
      retailer,
      claims: r.claims,
      heldBack: money(r.held),
      wrong: money(r.wrong),
      valid: money(r.valid),
      wonBack: money(r.won),
      /** Share of the settled money that was wrongly held back. */
      wrongShare: r.wrong + r.valid > 0 ? `${Math.round((100 * r.wrong) / (r.wrong + r.valid))}%` : '-',
      wrongDollars: r.wrong / 100,
      validDollars: r.valid / 100,
    })),
  };
}
