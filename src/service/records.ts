// The shape of a claim as stored on a Jira ticket, plus the pure logic around it.
// Nothing here talks to Jira, so all of it can be tested directly.
import { decide, money } from '../engine/decide';
import type { Claim, Decision, EarlierClaim, Evidence } from '../engine/types';

/** Saved as a property on the Jira ticket. Keep in step with jira:entityProperty in manifest.yml. */
export interface ClaimRecord {
  kind: 'claim';
  /** Set only on sample claims: 1 to 10. */
  sample?: number;
  claim: Claim;
  /** The day the retailer took the money, as YYYY-MM-DD. Decides which of two claims came first. */
  takenOn: string;
  evidence: Omit<Evidence, 'earlierClaims'>;
}

export interface Ticket { id: string; key: string; summary: string; record: ClaimRecord }

/** Decide one ticket, using the other tickets to spot money the retailer already took. */
export function decideTicket(ticket: Ticket, all: Ticket[], today: string): Decision {
  const { claim, takenOn, evidence } = ticket.record;
  const earlierClaims: EarlierClaim[] = all
    .filter((other) => other.key !== ticket.key
      && other.record.claim.invoiceNo === claim.invoiceNo
      && (other.record.takenOn < takenOn
        || (other.record.takenOn === takenOn && Number(other.id) < Number(ticket.id))))
    .map((other) => other.record.claim);
  return decide(claim, { ...evidence, earlierClaims }, today);
}

const LABELS = { fight: 'Fight', accept: 'Accept', split: 'Split', needs_proof: 'Proof missing' } as const;

/** Everything the claim panel shows, already formatted. */
export function claimView(ticket: Ticket, all: Ticket[], today: string) {
  const d = decideTicket(ticket, all, today);
  const { claim } = ticket.record;
  return {
    key: ticket.key,
    claimNo: claim.id,
    retailer: claim.retailer,
    invoiceNo: claim.invoiceNo,
    verdict: d.verdict,
    verdictLabel: LABELS[d.verdict],
    headline: d.headline,
    heldBack: money(claim.deductedCents),
    fight: money(d.fightCents),
    accept: money(d.acceptCents),
    unresolved: money(d.unresolvedCents),
    deadline: { ...d.deadline, text: deadlineText(d.deadline) },
    lines: d.lines,
    proofRequests: d.proofRequests,
  };
}

/** Everything the dashboard shows, already formatted. */
export function dashboardView(tickets: Ticket[], today: string) {
  const totals = { heldBack: 0, fight: 0, accept: 0, unresolved: 0 };
  const claims: ReturnType<typeof claimView>[] = [];
  const broken: string[] = [];
  for (const ticket of tickets) {
    try {
      const d = decideTicket(ticket, tickets, today);
      claims.push(claimView(ticket, tickets, today));
      totals.heldBack += ticket.record.claim.deductedCents;
      totals.fight += d.fightCents;
      totals.accept += d.acceptCents;
      totals.unresolved += d.unresolvedCents;
    } catch {
      broken.push(ticket.key); // One bad ticket must not hide the rest.
    }
  }
  return {
    claims,
    broken,
    sampleCount: tickets.filter((t) => t.record.sample).length,
    totals: {
      heldBack: money(totals.heldBack), fight: money(totals.fight),
      accept: money(totals.accept), unresolved: money(totals.unresolved),
    },
  };
}

function deadlineText({ status, daysLeft }: Decision['deadline']): string {
  if (status === 'unknown') return 'No deadline set';
  if (status === 'passed') return `Deadline passed ${days(-daysLeft!)} ago`;
  return daysLeft === 0 ? 'Last day to dispute' : `${days(daysLeft!)} left`;
}

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
