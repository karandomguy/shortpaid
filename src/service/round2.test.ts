import { describe, expect, it } from 'vitest';
import { cleanWindows, deadlineFrom, planImport, type Windows } from './importer';
import { claimView, dashboardView, type Ticket } from './records';
import { pickReminders } from './reminders';
import { sampleClaims, sampleReport } from './sample';

const TODAY = '2026-12-15';
const tickets: Ticket[] = sampleClaims(TODAY).map((s, i) => ({
  id: String(100 + i), key: `CLAIM-${i + 2}`, summary: s.summary, record: s.record,
}));
const WINDOWS: Windows = cleanWindows([{ retailer: 'Northlane Stores', days: '30' }, { retailer: 'Quillmart', days: 45 }]);

describe('next step', () => {
  it('says what to do on every sample claim', () => {
    expect(tickets.map((t) => claimView(t, tickets, TODAY).nextStep)).toEqual([
      { kind: 'review', text: 'Review and approve the letter' },
      { kind: 'review', text: 'Review and approve the letter' },
      { kind: 'none', text: 'Nothing to dispute. Accept it' },
      { kind: 'ask', text: 'Ask the warehouse for proof' },
      { kind: 'done', text: 'Done' },
      { kind: 'none', text: 'Nothing to dispute. Accept it' },
      { kind: 'review', text: 'Review and approve the letter' },
      { kind: 'reply', text: 'Send the letter, then record the reply (4 days so far)' },
      { kind: 'ask', text: 'Ask the warehouse for proof' },
      { kind: 'review', text: 'Review and approve the letter' },
    ]);
  });
  it('waits once proof is asked for, and warns when the deadline has passed', () => {
    const asked = structuredClone(tickets[3]);
    asked.record.requests = [{ doc: 'receipt', need: 'Signed delivery receipt for invoice INV-1004', key: 'CLAIM-40' }];
    expect(claimView(asked, tickets, TODAY).nextStep).toEqual({ kind: 'wait', text: 'Wait for proof from the warehouse (CLAIM-40)' });
    expect(claimView(asked, tickets, '2027-02-01').nextStep.kind).toBe('late');
  });
});

describe('deadline check', () => {
  it('reminds only claims within 3 days that still need work, once per deadline', () => {
    const due = pickReminders(tickets, TODAY, () => undefined);
    expect(due.map((r) => r.key)).toEqual(['CLAIM-5']);
    expect(due[0].text).toBe('ShortPaid deadline check: 3 days are left to dispute Quillmart claim QM-7302, with $1,200.00 at stake. Next step: Ask the warehouse for proof.');
    expect(pickReminders(tickets, '2026-12-17', () => undefined).map((r) => r.key)).toEqual(['CLAIM-3', 'CLAIM-5']);
    expect(pickReminders(tickets, TODAY, (id) => (id === '103' ? tickets[3].record.claim.disputeBy : undefined))).toEqual([]);
  });
  it('never reminds a closed claim or one waiting for the reply', () => {
    const keys = pickReminders(tickets, '2026-12-27', () => undefined).map((r) => r.key);
    expect(keys).not.toContain('CLAIM-6');
    expect(keys).not.toContain('CLAIM-9');
  });
});

describe('import a report', () => {
  it('reads the sample report, skips the claim already in Jira and fills deadlines from the windows', () => {
    const plan = planImport(sampleReport(TODAY), tickets, WINDOWS, TODAY);
    expect(plan.problems).toEqual([]);
    expect(plan.newCount).toBe(8);
    expect(plan.items.map((i) => [i.claimNo, i.status, i.heldBack, i.deadline])).toEqual([
      ['NL-4201', 'new', '$480.00', '2027-01-12'], ['NL-4202', 'new', '$600.00', '2027-01-12'], ['NL-4203', 'new', '$450.00', '2026-12-20'],
      ['QM-7401', 'new', '$440.00', '2027-01-26'], ['QM-7402', 'new', '$960.00', '2027-01-26'], ['QM-7403', 'new', '$800.00', '2027-01-28'],
      ['BW-118', 'new', '$420.00', '2026-12-27'], ['BW-119', 'new', '$320.00', '2026-12-27'], ['QM-7302', 'exists', '-', '-'],
    ]);
    expect(plan.items[8].note).toBe('Already in CLAIM-5, so it is skipped');
    expect(plan.items[0].note).toBe('Ready. Deadline set by the 30-day dispute window');
    const both = plan.items[5].claim!.record;
    expect(both.claim.lines).toEqual([{ sku: 'HOODIE-ZIP', qty: 10 }, { sku: 'TEE-STRIPE', qty: 5 }]);
    expect(both.evidence.invoice!.lines).toHaveLength(2);
    expect(plan.items[1].claim!.record.claim.type).toBe('price');
  });
  it('gives every imported claim a sensible answer', () => {
    const plan = planImport(sampleReport(TODAY), tickets, WINDOWS, TODAY);
    const imported: Ticket[] = plan.items.filter((i) => i.claim).map((i, n) => ({
      id: String(500 + n), key: `CLAIM-${50 + n}`, summary: i.claim!.summary, record: i.claim!.record,
    }));
    const all = [...tickets, ...imported];
    expect(imported.map((t) => claimView(t, all, TODAY).nextStep.text)).toEqual([
      'Ask the warehouse for proof', 'Ask sales for proof', 'Ask the warehouse for proof', 'Ask the warehouse for proof',
      'Ask the warehouse for proof', 'Ask the warehouse for proof', 'Ask the warehouse for proof', 'Ask sales for proof',
    ]);
    expect(dashboardView(all, TODAY).broken).toEqual([]);
  });
  it('says when there is no window, and explains bad rows without stopping the others', () => {
    const plan = planImport(sampleReport(TODAY), [], {}, TODAY);
    expect(plan.items[0]).toMatchObject({ deadline: 'Not set', note: 'No deadline. Set a dispute window for Northlane Stores to fill it in' });
    const bad = 'retailer,claim,invoice,sku,qty,amount\nA,1,INV-1,HAT,5,abc\nA,2,INV-2,HAT,5,10\nB,3,INV-3,HAT,x,10\nC,4,INV-4,HAT,1,10\nC,4,INV-5,CAP,1,10';
    const result = planImport(bad, [], {}, TODAY);
    expect(result.items.map((i) => [i.claimNo, i.status, i.note])).toEqual([
      ['1', 'problem', 'Row 2: "abc" is not an amount held back.'],
      ['2', 'new', 'No deadline. Set a dispute window for A to fill it in'],
      ['3', 'problem', 'Row 4: "x" is not a quantity.'],
      ['4', 'problem', 'Rows 5, 6: the rows of one claim show different invoice numbers.'],
    ]);
    expect(result.newCount).toBe(1);
  });
  it('explains a missing column, an empty report and a report that is too big', () => {
    expect(planImport('retailer,claim,sku\nA,1,HAT', [], {}, TODAY).problems[0]).toBe('The first row must name these columns: invoice, qty, held back.');
    expect(planImport('  ', [], {}, TODAY).problems).toEqual(['The report is empty.']);
    const big = ['retailer,claim,invoice,sku,qty,amount', ...Array.from({ length: 51 }, (_, i) => `A,${i},INV-${i},HAT,1,10`)].join('\n');
    expect(planImport(big, [], {}, TODAY).problems[0]).toContain('Import at most 50');
  });
});

describe('dispute windows', () => {
  it('works out the deadline and checks what was typed', () => {
    expect(deadlineFrom(WINDOWS, ' northlane stores', '2026-12-01')).toBe('2026-12-31');
    expect(deadlineFrom(WINDOWS, 'Brightway Market', '2026-12-01')).toBeUndefined();
    expect(cleanWindows([{ retailer: 'X', days: '' }, { retailer: '', days: 5 }])).toEqual({});
    expect(() => cleanWindows([{ retailer: 'X', days: '0' }])).toThrow('from 1 to 730');
    expect(() => cleanWindows([{ retailer: 'X', days: 'ten' }])).toThrow('from 1 to 730');
  });
});
