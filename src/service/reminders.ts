// The daily deadline check: one comment on each claim that is close to its deadline and still needs work.
import { kvs } from '@forge/kvs';
import { money } from '../engine/decide';
import { commentAsApp, listClaims } from './jira';
import { claimView, decideTicket, type Ticket } from './records';

export const REMIND_DAYS = 3;
const NEEDS_WORK = new Set(['ask', 'wait', 'review']);

export interface Reminder { key: string; issueId: string; disputeBy: string; text: string }

/** Which claims need a reminder today. Each claim is reminded once per deadline. */
export function pickReminders(tickets: Ticket[], today: string, alreadySent: (issueId: string) => string | undefined): Reminder[] {
  const due: Reminder[] = [];
  for (const ticket of tickets) {
    try {
      const v = claimView(ticket, tickets, today);
      const { disputeBy } = ticket.record.claim;
      const left = v.deadline.status === 'closed' ? undefined : v.deadline.daysLeft;
      if (!disputeBy || left === undefined || left < 0 || left > REMIND_DAYS) continue;
      if (!NEEDS_WORK.has(v.nextStep.kind) || alreadySent(ticket.id) === disputeBy) continue;
      const when = left === 0 ? 'Today is the last day' : `${left} ${left === 1 ? 'day is' : 'days are'} left`;
      const d = decideTicket(ticket, tickets, today);
      const atStake = d.fightCents + d.unresolvedCents;
      due.push({
        key: ticket.key, issueId: ticket.id, disputeBy,
        text: `ShortPaid deadline check: ${when} to dispute ${ticket.record.claim.retailer} claim ${v.claimNo}, `
          + `with ${money(atStake)} at stake. Next step: ${v.nextStep.text}.`,
      });
    } catch {
      // A claim that does not add up is shown on the dashboard instead.
    }
  }
  return due;
}

const sentKey = (issueId: string) => `reminded-${issueId}`;

/** Runs once a day as the app, across every space. */
export async function runDeadlineCheck(today: string): Promise<number> {
  const tickets = await listClaims(undefined, [], true);
  const sent = new Map<string, string>();
  await Promise.all(tickets.map(async (t) => {
    const on = await kvs.get<string>(sentKey(t.id));
    if (on) sent.set(t.id, on);
  }));
  const due = pickReminders(tickets, today, (id) => sent.get(id));
  for (const r of due) {
    try {
      await commentAsApp(r.key, r.text);
      await kvs.set(sentKey(r.issueId), r.disputeBy);
    } catch (error) {
      console.warn(`Could not remind ${r.key}`, error);
    }
  }
  return due.length;
}
