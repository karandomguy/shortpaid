import { describe, expect, it } from 'vitest';
import { newClaim, type NewClaimForm } from './new-claim';
import { addProof, claimView, dashboardView, type Ticket } from './records';

const TODAY = '2026-12-16';
const form: NewClaimForm = {
  type: 'shortage', retailer: 'Northlane Stores', claimNo: 'NL-9', invoiceNo: 'INV-9', heldBack: '$250.00',
  takenOn: '2026-12-13', disputeBy: '2026-12-26', claimRows: 'sku,qty\nHAT-WOOL,10', invoiceRows: 'sku,qty,unit price\nHAT-WOOL,200,25.00',
};
const make = (change: Partial<NewClaimForm> = {}, all: Ticket[] = []) => newClaim({ ...form, ...change }, all, TODAY);
const ticket = (change: Partial<NewClaimForm> = {}, id = 1): Ticket => ({ id: String(id), key: `T-${id}`, summary: '', record: make(change).record });

describe('a claim someone types in', () => {
  it('goes from missing proof to a split answer', () => {
    const t = ticket();
    expect(make().summary).toBe('Northlane Stores: 10 cases missing on INV-9');
    expect(claimView(t, [t], TODAY)).toMatchObject({ headline: 'Proof missing for $250.00', deadline: { text: '10 days left' } });
    const after = addProof(t, [t], { doc: 'receipt', ref: 'POD-9', signed: true, text: 'sku,received\nHAT-WOOL,196' }, TODAY);
    expect(claimView(after, [after], TODAY)).toMatchObject({ headline: 'Fight 6 cases, accept 4', fight: '$150.00', accept: '$100.00' });
  });
  it('handles a wrong price', () => {
    const t = ticket({ type: 'price', heldBack: '300', claimRows: 'sku,qty,unit price\nHAT-WOOL,100,22', invoiceRows: 'sku,qty,unit price\nHAT-WOOL,100,25' });
    expect(claimView(t, [t], TODAY).proofRequests[0]).toMatchObject({ team: 'sales', doc: 'order' });
  });
  it('asks finance for the invoice when there is none, and needs no deadline', () => {
    const t = ticket({ invoiceRows: '  ', disputeBy: '' });
    expect(claimView(t, [t], TODAY)).toMatchObject({ proofRequests: [{ team: 'finance', doc: 'invoice' }], deadline: { text: 'No deadline set' } });
  });
  it('explains every problem in plain words', () => {
    const cases: [Partial<NewClaimForm>, string][] = [
      [{ retailer: ' ' }, 'Enter the retailer.'],
      [{ claimNo: '' }, "Enter the retailer's claim number."],
      [{ invoiceNo: 'x'.repeat(61) }, 'Make the invoice number shorter'],
      [{ heldBack: 'lots' }, 'Enter the amount held back'],
      [{ heldBack: '0' }, 'Enter the amount held back'],
      [{ takenOn: '' }, 'Choose the day the money was held back.'],
      [{ takenOn: '2026-12-18' }, 'cannot be in the future'],
      [{ disputeBy: '2026-12-01' }, 'cannot be before'],
      [{ claimRows: '' }, "The retailer's claim: The document is empty."],
      [{ claimRows: 'sku,qty\nHAT-WOOL,0' }, 'the quantity for HAT-WOOL must be at least 1'],
      [{ claimRows: 'sku,qty\nHAT-WOOL,ten' }, 'Row 2: quantity "ten" is not valid'],
      [{ invoiceRows: 'sku,qty\nHAT-WOOL,200' }, 'Your invoice: Row 1: no "unit price" column'],
      [{ type: 'price', claimRows: 'sku,qty,unit price\nHAT-WOOL,10,30' }, 'These details do not fit together: Claimed price for HAT-WOOL is not below'],
    ];
    for (const [change, message] of cases) expect(() => make(change), message).toThrow(message);
  });
  it('refuses the same claim twice, whatever the capitals', () => {
    expect(() => make({ retailer: 'northlane stores', claimNo: 'nl-9' }, [ticket()])).toThrow('already here, in T-1');
  });
  it('spots a repeat even when the retailer is typed differently', () => {
    const first = ticket();
    const second: Ticket = { id: '2', key: 'T-2', summary: '', record: make({ retailer: 'NORTHLANE  stores', invoiceNo: 'inv-9', claimNo: 'NL-10', takenOn: '2026-12-15' }, [first]).record };
    expect(claimView(second, [first, second], TODAY).headline).toBe('Fight all 10 cases');
  });
  it('puts the bigger claim first when both have the same days left', () => {
    const all = [ticket({}, 1), ticket({ claimNo: 'B', invoiceNo: 'I-B', heldBack: '900' }, 2), ticket({ claimNo: 'C', invoiceNo: 'I-C', disputeBy: '' }, 3), ticket({ claimNo: 'D', invoiceNo: 'I-D', disputeBy: '', heldBack: '700' }, 4)];
    expect(dashboardView(all, TODAY).claims.map((c) => c.key)).toEqual(['T-2', 'T-1', 'T-4', 'T-3']);
  });
});
