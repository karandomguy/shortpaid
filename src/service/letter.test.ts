import { describe, expect, it } from 'vitest';
import { checkLetter, draftLetter, letterView } from './letter';
import { decideTicket, type Ticket } from './records';
import { sampleClaims } from './sample';

const TODAY = '2026-12-15';
const tickets: Ticket[] = sampleClaims(TODAY).map((s, i) => ({
  id: String(100 + i), key: `CLAIM-${i + 2}`, summary: s.summary, record: s.record,
}));
const of = (n: number) => {
  const ticket = tickets[n - 1];
  return [ticket.record.claim, decideTicket(ticket, tickets, TODAY)] as const;
};

describe('dispute letter', () => {
  it('is only written when there is money to fight for', () => {
    expect(tickets.map((_, i) => Boolean(letterView(...of(i + 1))))).toEqual(
      [true, true, false, false, true, false, true, true, false, true],
    );
  });
  it('reads well for a split shortage', () => {
    expect(draftLetter(...of(1))).toBe(`Subject: Dispute of claim NL-4101, invoice INV-1001

Hello Northlane Stores accounts team,

You held back $800.00 on invoice INV-1001 under claim NL-4101. We checked this against our records. Please repay $480.00.

TEE-CLASSIC: please repay 12 cases ($480.00). Billed 500, signed for 492, so 8 were short. You claimed 20. Documents: INV-1001, POD-1001.

We accept $320.00 of this claim and will not dispute that part.

We can send copies of the documents listed above. If you disagree, please reply with the documents that support your claim.

Kind regards,
Accounts receivable`);
  });
  it('talks to the retailer, and says what is still being checked', () => {
    for (const n of [1, 2, 5, 7, 8, 10]) expect(draftLetter(...of(n))).not.toContain('The retailer');
    expect(draftLetter(...of(8))).toContain('QM-7301');
    expect(draftLetter(...of(10))).toContain('still checking the other $200.00');
  });
  it('accepts its own draft and new wording', () => {
    for (const n of [1, 2, 5, 7, 8, 10]) expect(() => checkLetter(draftLetter(...of(n)), ...of(n))).not.toThrow();
    expect(checkLetter(' Re NL-4101 / INV-1001: please pay $480, thanks. ', ...of(1))).toBe('Re NL-4101 / INV-1001: please pay $480, thanks.');
  });
  it('refuses amounts and references that do not match the claim', () => {
    const check = (text: string) => () => checkLetter(text, ...of(1));
    const draft = draftLetter(...of(1));
    expect(check(draft.replaceAll('$480.00', '$580.00'))).toThrow('says $580.00, but that amount is not in this claim');
    expect(check('NL-4101 INV-1001 we accept $320.00')).toThrow('must ask for $480.00');
    expect(check('INV-1001 repay $480')).toThrow('must mention NL-4101');
    expect(check('  ')).toThrow('empty');
  });
});
