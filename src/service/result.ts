// What the retailer did after the letter: paid it all back, paid part, or refused. Only a person records this.
import { money } from '../engine/decide';
import { parseMoney } from './documents';
import { UserError } from './errors';
import type { LetterView } from './letter';

const DAY_MS = 86_400_000;
const SLOW_DAYS = 14;

export interface SavedResult {
  paidCents: number;
  /** What the approved letter asked for. Kept here, so the result still reads correctly later. */
  askedCents: number;
  on: string;
  /** Jira account id of the person who recorded it. */
  by?: string;
}

export interface ResultChoice { outcome: 'full' | 'part' | 'none'; amount?: string }

export interface ResultView {
  status: 'waiting' | 'won' | 'part' | 'refused';
  text: string;
  asked: string;
  /** True if the retailer has had the letter for two weeks without an answer on record. */
  slow?: boolean;
  on?: string;
  by?: string;
}

/** Works out how much came back, and refuses more than the letter asked for. */
export function paidCents(choice: ResultChoice, askedCents: number): number {
  if (choice.outcome === 'full') return askedCents;
  if (choice.outcome === 'none') return 0;
  const paid = parseMoney(String(choice.amount ?? '').trim());
  if (!paid) throw new UserError('Enter the amount paid back, for example 250 or 250.50.');
  if (paid > askedCents) throw new UserError(`The letter asked for ${money(askedCents)}, so the amount paid back cannot be more than that.`);
  return paid;
}

/** The result to show, or undefined if no letter has been approved yet. */
export function resultView(
  fightCents: number, letter: LetterView | undefined, saved: SavedResult | undefined, today: string,
): ResultView | undefined {
  if (saved) {
    const asked = money(saved.askedCents);
    const { on, by } = saved;
    if (saved.paidCents === 0) return { status: 'refused', text: 'Refused', asked, on, by };
    if (saved.paidCents < saved.askedCents) return { status: 'part', text: `Won back ${money(saved.paidCents)} of ${asked}`, asked, on, by };
    return { status: 'won', text: `Won back ${asked}`, asked, on, by };
  }
  if (letter?.status !== 'approved') return undefined;
  const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(letter.on!)) / DAY_MS));
  const text = days === 0 ? 'Waiting for reply' : `Waiting ${days} ${days === 1 ? 'day' : 'days'} for reply`;
  return { status: 'waiting', text, asked: money(fightCents), slow: days >= SLOW_DAYS };
}
