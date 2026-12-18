// The shape of a claim as stored on a Jira ticket, plus the pure logic around it.
// Nothing here talks to Jira, so all of it can be tested directly.
import { decide, money } from '../engine/decide';
import type {
  Claim, Decision, EarlierClaim, Evidence, ProofDoc, Team,
} from '../engine/types';
import { parsePricedLines, parseReceiptLines } from './documents';
import { UserError } from './errors';
import { checkLetter, letterView, type LetterView, type SavedLetter } from './letter';
import { findPatterns } from './patterns';
import { paidCents, resultView, type ResultChoice, type SavedResult } from './result';
import { SAMPLE_PROOFS } from './sample-proofs';

/** Saved as a property on the Jira ticket. Keep in step with jira:entityProperty in manifest.yml. */
export interface ClaimRecord {
  kind: 'claim';
  /** Set only on sample claims: 1 to 10. */
  sample?: number;
  claim: Claim;
  /** The day the retailer took the money, as YYYY-MM-DD. Decides which of two claims came first. */
  takenOn: string;
  evidence: Omit<Evidence, 'earlierClaims'>;
  /** Tasks already created to ask for missing documents. */
  requests?: { doc: ProofDoc; need: string; key: string }[];
  letter?: SavedLetter;
  /** What the retailer did after the letter. Once set, the claim is closed. */
  result?: SavedResult;
  /** What happened to the claim, newest last. */
  history?: { on: string; text: string }[];
}

/** Saved on a task that asks a team for a document. */
export interface ProofTask { kind: 'proof'; claimKey: string; doc: ProofDoc; team: Team; need: string }

export interface NewProof { doc: ProofDoc; ref: string; signed: boolean; text: string }

export interface Ticket { id: string; key: string; summary: string; record: ClaimRecord }

/** Decide one ticket, using the other tickets to spot money the retailer already took. */
export function decideTicket(ticket: Ticket, all: Ticket[], today: string): Decision {
  const { claim, takenOn, evidence } = ticket.record;
  const earlierClaims: EarlierClaim[] = all
    .filter((other) => other.key !== ticket.key
      && other.record.claim.invoiceNo === claim.invoiceNo
      && (other.record.takenOn < takenOn
        || (other.record.takenOn === takenOn && Number(other.id) < Number(ticket.id))))
    // Money that was paid back in full no longer counts as already taken.
    .map(({ record }) => ({ ...record.claim, reversed: record.result?.paidCents === record.claim.deductedCents }));
  return decide(claim, { ...evidence, earlierClaims }, today);
}

const DOC_NAMES = { receipt: 'Delivery receipt', order: 'Order', invoice: 'Invoice', other: 'Reply' } as const;
const MAX_HISTORY = 20;

/** Reads a pasted document and returns the claim with it added. The old record is not changed. */
export function withProof(record: ClaimRecord, proof: NewProof): ClaimRecord {
  const ref = proof.ref.trim();
  if (!ref) throw new UserError('Enter the document number.');
  if (ref.length > 60) throw new UserError('The document number is too long.');
  if (proof.doc === 'receipt') {
    const parsed = parseReceiptLines(proof.text);
    if (!parsed.ok) throw new UserError(summarise(parsed.errors));
    return { ...record, evidence: { ...record.evidence, receipt: { ref, signed: proof.signed, lines: parsed.lines } } };
  }
  if (proof.doc === 'order' || proof.doc === 'invoice') {
    const parsed = parsePricedLines(proof.text);
    if (!parsed.ok) throw new UserError(summarise(parsed.errors));
    return { ...record, evidence: { ...record.evidence, [proof.doc]: { ref, lines: parsed.lines } } };
  }
  throw new UserError('This one needs an answer from the retailer, not a document.');
}

/** Adds a proof, works out the new answer and notes what changed. */
export function addProof(ticket: Ticket, all: Ticket[], proof: NewProof, today: string): Ticket {
  checkOpen(ticket);
  const before = titleOf(ticket, decideTicket(ticket, all, today));
  const updated: Ticket = { ...ticket, record: withProof(ticket.record, proof) };
  let after: string;
  try {
    after = titleOf(updated, decideTicket(updated, all, today));
  } catch (error) {
    throw new UserError(`This document does not fit the claim: ${(error as Error).message}.`);
  }
  const text = `${DOC_NAMES[proof.doc]} ${proof.ref.trim()} added. `
    + (before === after ? `Answer stays: ${after}.` : `Answer changed from "${before}" to "${after}".`);
  updated.record = noted(updated.record, text, today);
  return updated;
}

const noted = (record: ClaimRecord, text: string, on: string): ClaimRecord =>
  ({ ...record, history: [...(record.history ?? []), { on, text }].slice(-MAX_HISTORY) });

/** A closed claim stays as it was when the retailer answered. */
function checkOpen(ticket: Ticket): void {
  if (ticket.record.result) {
    throw new UserError(`This claim is closed. To change it, open ${ticket.key} and press "Change result" first.`);
  }
}

export interface LetterChoice { basis: string; text: string; reason: string }

/** Approves the letter, sends it back, or reopens an approved one. The old ticket is not changed. */
export function decideLetter(
  ticket: Ticket, all: Ticket[], action: 'approve' | 'reject' | 'reopen', choice: LetterChoice, by: string, today: string,
): Ticket {
  checkOpen(ticket);
  const { claim } = ticket.record;
  const decision = decideTicket(ticket, all, today);
  const current = letterView(claim, decision, ticket.record.letter);
  if (!current) throw new UserError('There is nothing to dispute on this claim.');
  if (current.basis !== choice.basis) {
    throw new UserError('The answer changed while you were reading. Press Recheck and read the new letter.');
  }
  if (action === 'reopen') {
    if (current.status !== 'approved') throw new UserError('This letter is already open. Press Recheck.');
    return { ...ticket, record: noted({
      ...ticket.record, letter: { status: 'draft', text: current.text, basis: current.basis },
    }, 'Letter reopened for changes.', today) };
  }
  if (current.status === 'approved') throw new UserError('Someone already approved this letter. Press Recheck.');

  const saved = { basis: current.basis, by, on: today };
  if (action === 'approve') {
    const letter: SavedLetter = { ...saved, status: 'approved', text: checkLetter(choice.text, claim, decision) };
    return { ...ticket, record: noted({ ...ticket.record, letter }, `Letter approved, asking for ${money(decision.fightCents)}.`, today) };
  }
  const reason = choice.reason.trim().slice(0, 500);
  if (!reason) throw new UserError('Say what needs to change.');
  const letter: SavedLetter = { ...saved, status: 'rejected', text: choice.text.slice(0, 10_000), reason };
  return { ...ticket, record: noted({ ...ticket.record, letter }, `Letter sent back: ${reason}`, today) };
}

/** Records what the retailer paid back, and closes the claim. Needs an approved letter. */
export function recordResult(ticket: Ticket, all: Ticket[], choice: ResultChoice, by: string, today: string): Ticket {
  if (ticket.record.result) throw new UserError('Someone already recorded a result. Press Recheck.');
  const decision = decideTicket(ticket, all, today);
  if (letterView(ticket.record.claim, decision, ticket.record.letter)?.status !== 'approved') {
    throw new UserError('Approve the letter first. If the answer changed, the new letter needs approval too.');
  }
  const askedCents = decision.fightCents;
  const result: SavedResult = { paidCents: paidCents(choice, askedCents), askedCents, on: today, by };
  const { retailer } = ticket.record.claim;
  const text = result.paidCents === 0
    ? `${retailer} refused to pay back ${money(askedCents)}.`
    : result.paidCents === askedCents
      ? `${retailer} paid back all ${money(askedCents)}.`
      : `${retailer} paid back ${money(result.paidCents)} of ${money(askedCents)}.`;
  return { ...ticket, record: noted({ ...ticket.record, result }, text, today) };
}

/** Takes the result away again, so it can be corrected. */
export function clearResult(ticket: Ticket, today: string): Ticket {
  if (!ticket.record.result) throw new UserError('There is no result to change. Press Recheck.');
  const { result: _removed, ...record } = ticket.record;
  return { ...ticket, record: noted(record, 'Result removed, so it can be corrected.', today) };
}

export function summarise(errors: string[]): string {
  const shown = errors.slice(0, 3).join('. ');
  return errors.length > 3 ? `${shown}. And ${errors.length - 3} more problems.` : `${shown}.`;
}

/** Shortages read best in cases. Everything else reads best in money. */
function titleOf(ticket: Ticket, d: Decision): string {
  if (ticket.record.claim.type !== 'shortage' || d.verdict === 'needs_proof') return d.headline;
  const fight = d.lines.reduce((n, l) => n + l.fightQty, 0);
  const accept = d.lines.reduce((n, l) => n + l.acceptQty, 0);
  const cases = (n: number) => `${n} ${n === 1 ? 'case' : 'cases'}`;
  if (d.verdict === 'split') return `Fight ${cases(fight)}, accept ${accept}`;
  return d.verdict === 'fight' ? `Fight all ${cases(fight)}` : `Accept all ${cases(accept)}`;
}

/** Saves new wording for a person to review. Used by the Rovo agent, which can never approve. */
export function draftWording(ticket: Ticket, all: Ticket[], text: string, today: string): Ticket {
  checkOpen(ticket);
  const { claim } = ticket.record;
  const decision = decideTicket(ticket, all, today);
  const current = letterView(claim, decision, ticket.record.letter);
  if (!current) throw new UserError('There is nothing to dispute on this claim.');
  if (current.status === 'approved') {
    throw new UserError('A person already approved this letter. They must press "Change this letter" in the ShortPaid panel first.');
  }
  const letter: SavedLetter = { status: 'draft', basis: current.basis, text: checkLetter(text, claim, decision) };
  return { ...ticket, record: noted({ ...ticket.record, letter }, 'New wording drafted for review.', today) };
}

export type StepKind = 'ask' | 'wait' | 'review' | 'reply' | 'late' | 'none' | 'done';
const TEAM_NAMES = { warehouse: 'the warehouse', sales: 'sales', finance: 'finance' } as const;

/** The one thing to do next on a claim, so nobody has to work it out. */
function nextStep(
  record: ClaimRecord, d: Decision, requests: { team: keyof typeof TEAM_NAMES; doc: ProofDoc; requestedIn?: string }[],
  letter: LetterView | undefined, today: string,
): { kind: StepKind; text: string } {
  if (record.result) return { kind: 'done', text: 'Done' };
  if (d.deadline.status === 'passed' && letter?.status !== 'approved') {
    return { kind: 'late', text: 'Deadline passed. Ask the retailer for more time, or accept it' };
  }
  const unasked = requests.find((r) => !r.requestedIn && r.doc !== 'other');
  if (unasked) return { kind: 'ask', text: `Ask ${TEAM_NAMES[unasked.team]} for proof` };
  if (letter && letter.status !== 'approved') {
    return { kind: 'review', text: letter.status === 'rejected' ? 'Fix the letter that was sent back' : 'Review and approve the letter' };
  }
  if (letter?.status === 'approved') {
    const waited = Math.max(0, Math.round((Date.parse(today) - Date.parse(letter.on!)) / 86_400_000));
    return { kind: 'reply', text: `Send the letter, then record the reply${waited ? ` (${waited} ${waited === 1 ? 'day' : 'days'} so far)` : ''}` };
  }
  const waiting = requests.find((r) => r.requestedIn);
  if (waiting) return { kind: 'wait', text: `Wait for proof from ${TEAM_NAMES[waiting.team]} (${waiting.requestedIn})` };
  if (requests.some((r) => r.doc === 'other')) return { kind: 'ask', text: 'Ask the retailer to explain the rest' };
  return { kind: 'none', text: 'Nothing to dispute. Accept it' };
}

const LABELS = { fight: 'Fight', accept: 'Accept', split: 'Split', needs_proof: 'Proof missing' } as const;

/** Everything the claim panel shows, already formatted. */
export function claimView(ticket: Ticket, all: Ticket[], today: string) {
  const d = decideTicket(ticket, all, today);
  const { claim, result } = ticket.record;
  const letter = letterView(claim, d, ticket.record.letter);
  const proofRequests = (result ? [] : d.proofRequests).map((p) => ({
    ...p,
    requestedIn: ticket.record.requests?.find((r) => r.doc === p.doc && r.need === p.need)?.key,
  }));
  return {
    key: ticket.key,
    claimNo: claim.id,
    retailer: claim.retailer,
    invoiceNo: claim.invoiceNo,
    verdict: d.verdict,
    verdictLabel: LABELS[d.verdict],
    headline: titleOf(ticket, d),
    heldBack: money(claim.deductedCents),
    fight: money(d.fightCents),
    accept: money(d.acceptCents),
    unresolved: money(d.unresolvedCents),
    deadline: result ? { status: 'closed' as const, text: 'Closed' } : { ...d.deadline, text: deadlineText(d.deadline) },
    lines: d.lines,
    // Nobody needs to look for proof once the retailer has answered.
    proofRequests,
    nextStep: nextStep(ticket.record, d, proofRequests, letter, today),
    letter,
    result: resultView(d.fightCents, letter, result, today),
    wonBack: result && money(result.paidCents),
    history: ticket.record.history ?? [],
    hasUnresolved: d.unresolvedCents > 0,
    products: claim.lines.map((l) => l.sku),
    sampleProof: ticket.record.sample ? SAMPLE_PROOFS[ticket.record.sample] : undefined,
  };
}

/** Everything the dashboard shows, already formatted. */
export function dashboardView(tickets: Ticket[], today: string) {
  const totals = { heldBack: 0, fight: 0, accept: 0, unresolved: 0, wonBack: 0, dueSoon: 0, dueSoonCount: 0 };
  const decided: { ticket: Ticket; decision: Decision }[] = [];
  const claims: (Omit<ReturnType<typeof claimView>, 'letter'> & { letterStatus?: LetterView['status'] })[] = [];
  const size = new Map<string, number>();
  const broken: string[] = [];
  for (const ticket of tickets) {
    try {
      const d = decideTicket(ticket, tickets, today);
      const { letter, ...view } = claimView(ticket, tickets, today);
      claims.push({ ...view, letterStatus: letter?.status });
      decided.push({ ticket, decision: d });
      size.set(ticket.key, ticket.record.claim.deductedCents);
      totals.heldBack += ticket.record.claim.deductedCents;
      totals.fight += d.fightCents;
      totals.accept += d.acceptCents;
      totals.unresolved += d.unresolvedCents;
      totals.wonBack += ticket.record.result?.paidCents ?? 0;
      // Open claims with money still at stake and a week or less left.
      if (!ticket.record.result && d.deadline.daysLeft !== undefined && d.deadline.daysLeft >= 0 && d.deadline.daysLeft <= 7
        && d.fightCents + d.unresolvedCents > 0) {
        totals.dueSoon += d.fightCents + d.unresolvedCents;
        totals.dueSoonCount += 1;
      }
    } catch {
      broken.push(ticket.key); // One bad ticket must not hide the rest.
    }
  }
  // The most urgent claims come first, then the biggest. Claims with no deadline go after those, and closed claims go last.
  const daysLeft = ({ deadline }: (typeof claims)[number]) =>
    (deadline.status === 'closed' ? Number.MAX_SAFE_INTEGER : deadline.daysLeft ?? Number.MAX_SAFE_INTEGER - 1);
  claims.sort((a, b) => daysLeft(a) - daysLeft(b) || size.get(b.key)! - size.get(a.key)!);
  return {
    claims,
    broken,
    sampleCount: tickets.filter((t) => t.record.sample).length,
    totals: {
      heldBack: money(totals.heldBack), fight: money(totals.fight),
      accept: money(totals.accept), unresolved: money(totals.unresolved),
      wonBack: money(totals.wonBack),
      dueSoon: money(totals.dueSoon),
      dueSoonCount: totals.dueSoonCount,
    },
    /** Whole dollars, for charts. */
    chart: [
      { part: 'Fight', dollars: totals.fight / 100 },
      { part: 'Accept', dollars: totals.accept / 100 },
      { part: 'Waiting for proof', dollars: totals.unresolved / 100 },
    ].filter((p) => p.dollars > 0),
    patterns: findPatterns(decided),
  };
}

function deadlineText({ status, daysLeft }: Decision['deadline']): string {
  if (status === 'unknown') return 'No deadline set';
  if (status === 'passed') return `Deadline passed ${days(-daysLeft!)} ago`;
  return daysLeft === 0 ? 'Last day to dispute' : `${days(daysLeft!)} left`;
}

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
