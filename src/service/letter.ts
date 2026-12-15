// Writes the dispute letter. Every number comes from the rules engine, never from an AI or a person's edit.
import { createHash } from 'node:crypto';
import { money } from '../engine/decide';
import type { Claim, Decision } from '../engine/types';
import { UserError } from './errors';

const MAX_LETTER = 10_000;

/** Saved on the claim once someone has changed, approved or sent back the letter. */
export interface SavedLetter {
  status: 'draft' | 'approved' | 'rejected';
  text: string;
  /** Which answer the letter was written for. If the answer changes, this no longer matches. */
  basis: string;
  /** Jira account id of the person who approved it or sent it back. */
  by?: string;
  on?: string;
  /** Why it was sent back. */
  reason?: string;
}

export interface LetterView {
  status: 'ready' | 'approved' | 'rejected';
  text: string;
  basis: string;
  by?: string;
  on?: string;
  reason?: string;
  /** True if an earlier approval no longer counts because the answer changed. */
  outdated: boolean;
}

/** The letter for this claim, or undefined if there is nothing to fight. */
export function letterView(claim: Claim, decision: Decision, saved?: SavedLetter): LetterView | undefined {
  if (decision.fightCents === 0) return undefined;
  const text = draftLetter(claim, decision);
  const basis = createHash('sha256').update(text).digest('hex').slice(0, 16);
  if (saved?.basis === basis) {
    const { status, ...rest } = saved;
    return { ...rest, status: status === 'draft' ? 'ready' : status, outdated: false };
  }
  return { status: 'ready', text, basis, outdated: saved?.status === 'approved' };
}

export function draftLetter(claim: Claim, d: Decision): string {
  const lines = d.lines.filter((l) => l.fightCents > 0).map((l) => {
    const what = claim.type === 'shortage' ? `${l.fightQty} ${l.fightQty === 1 ? 'case' : 'cases'} (${money(l.fightCents)})` : money(l.fightCents);
    const why = l.reason.replace(/The retailer claims/g, 'You claimed');
    return `${l.sku}: please repay ${what}. ${why} Documents: ${l.sources.join(', ')}.`;
  });
  return [
    `Subject: Dispute of claim ${claim.id}, invoice ${claim.invoiceNo}`,
    `Hello ${claim.retailer} accounts team,`,
    `You held back ${money(claim.deductedCents)} on invoice ${claim.invoiceNo} under claim ${claim.id}. `
      + `We checked this against our records. Please repay ${money(d.fightCents)}.`,
    ...lines,
    ...(d.acceptCents > 0 ? [`We accept ${money(d.acceptCents)} of this claim and will not dispute that part.`] : []),
    ...(d.unresolvedCents > 0 ? [`We are still checking the other ${money(d.unresolvedCents)} and will write to you about it separately.`] : []),
    'We can send copies of the documents listed above. If you disagree, please reply with the documents that support your claim.',
    'Kind regards,\nAccounts receivable',
  ].join('\n\n');
}

/** Refuses an edited letter that no longer matches the claim. */
export function checkLetter(text: string, claim: Claim, d: Decision): string {
  const letter = text.replace(/\r\n/g, '\n').trim();
  if (!letter) throw new UserError('The letter is empty.');
  if (letter.length > MAX_LETTER) throw new UserError('The letter is too long.');

  const amounts = (s: string) => (s.match(/\$\s?\d[\d,]*(?:\.\d+)?/g) ?? [])
    .map((found) => ({ found: found.replace(/,$/, ''), cents: Math.round(Number(found.replace(/[$,\s]/g, '')) * 100) }));
  const allowed = new Set(amounts(draftLetter(claim, d)).map((a) => a.cents));
  const wrong = amounts(letter).find((a) => !allowed.has(a.cents));
  if (wrong) throw new UserError(`The letter says ${wrong.found}, but that amount is not in this claim.`);
  if (!amounts(letter).some((a) => a.cents === d.fightCents)) {
    throw new UserError(`The letter must ask for ${money(d.fightCents)}.`);
  }
  for (const must of [claim.id, claim.invoiceNo]) {
    if (!letter.includes(must)) throw new UserError(`The letter must mention ${must}.`);
  }
  return letter;
}
