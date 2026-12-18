import { describe, expect, it } from 'vitest';
import { parsePricedLines, parseReceiptLines } from './documents';
import { claimView, dashboardView, decideTicket, type Ticket } from './records';
import { sampleClaims } from './sample';

const TODAY = '2026-12-15';
const tickets: Ticket[] = sampleClaims(TODAY).map((s, i) => ({
  id: String(100 + i), key: `CLAIM-${i + 2}`, summary: s.summary, record: s.record,
}));

describe('sample data', () => {
  it('gives the answers in the plan', () => {
    const got = tickets.map((t) => {
      const d = decideTicket(t, tickets, TODAY);
      return [d.verdict, d.fightCents / 100, d.acceptCents / 100, d.unresolvedCents / 100];
    });
    expect(got).toEqual([
      ['split', 480, 320, 0], ['fight', 1800, 0, 0], ['accept', 0, 550, 0], ['needs_proof', 0, 0, 1200],
      ['fight', 500, 0, 0], ['accept', 0, 400, 0], ['split', 300, 300, 0], ['fight', 550, 0, 0],
      ['needs_proof', 0, 0, 1050], ['needs_proof', 800, 0, 200],
    ]);
  });
  it('adds up on the dashboard', () => {
    const view = dashboardView(tickets, TODAY);
    expect(view.totals).toEqual({
      heldBack: '$8,450.00', fight: '$4,430.00', accept: '$1,570.00', unresolved: '$2,450.00', wonBack: '$500.00',
      dueSoon: '$3,480.00', dueSoonCount: 3,
    });
    expect(view.chart).toEqual([
      { part: 'Fight', dollars: 4430 }, { part: 'Accept', dollars: 1570 }, { part: 'Waiting for proof', dollars: 2450 },
    ]);
    expect(view).toMatchObject({ sampleCount: 10, broken: [] });
  });
  it('puts the answer in cases for shortages and money for prices', () => {
    const view = (n: number) => claimView(tickets[n - 1], tickets, TODAY).headline;
    expect([1, 2, 3, 4, 7].map(view)).toEqual([
      'Fight 12 cases, accept 8', 'Fight all 30 cases', 'Accept all 10 cases', 'Proof missing for $1,200.00', 'Fight $300.00, accept $300.00',
    ]);
  });
  it('lists the most urgent claims first and closed claims last', () => {
    const { claims } = dashboardView(tickets, TODAY);
    const left = claims.slice(0, -1).map((c) => ('daysLeft' in c.deadline ? c.deadline.daysLeft! : NaN));
    expect(left).toEqual([...left].sort((a, b) => a - b));
    expect(claims.at(-1)).toMatchObject({ claimNo: 'NL-4103', deadline: { text: 'Closed' }, result: { text: 'Won back $500.00' } });
  });
  it('shows how long an approved letter has waited', () => {
    expect(claimView(tickets[7], tickets, TODAY).result).toMatchObject({ status: 'waiting', text: 'Waiting 4 days for reply', slow: false });
    expect(claimView(tickets[7], tickets, '2026-12-25').result).toMatchObject({ text: 'Waiting 14 days for reply', slow: true });
    expect(claimView(tickets[0], tickets, TODAY).result).toBeUndefined();
  });
  it('shows which mistakes cost the most, and adds up to the accepted total', () => {
    const { losses, causes } = dashboardView(tickets, TODAY).patterns;
    expect(causes).toEqual([{ cause: 'Short delivery', lost: '$870.00' }, { cause: 'Wrong price on the invoice', lost: '$700.00' }]);
    expect(losses.map((l) => [l.product, l.cause, l.lost, l.cases])).toEqual([
      ['DENIM-SLIM', 'Short delivery', '$550.00', 10], ['POLO-KNIT', 'Wrong price on the invoice', '$400.00', 200],
      ['TEE-CLASSIC', 'Short delivery', '$320.00', 8], ['SHORTS-LINEN', 'Wrong price on the invoice', '$300.00', 150],
    ]);
  });
  it('shows how often each retailer is wrong, leaving out money still waiting for proof', () => {
    expect(dashboardView(tickets, TODAY).patterns.retailers).toMatchObject([
      { retailer: 'Northlane Stores', claims: 4, heldBack: '$4,150.00', wrong: '$2,780.00', valid: '$320.00', wonBack: '$500.00', wrongShare: '90%' },
      { retailer: 'Quillmart', claims: 6, heldBack: '$4,300.00', wrong: '$1,650.00', valid: '$1,250.00', wonBack: '$0.00', wrongShare: '57%' },
    ]);
    const waiting = dashboardView([tickets[3]], TODAY).patterns;
    expect(waiting).toMatchObject({ losses: [], retailers: [{ wrongShare: '-' }] });
  });
  it('groups the same mistake across claims', () => {
    const again = structuredClone(tickets[0]);
    again.id = '300'; again.key = 'CLAIM-77'; again.record.claim.id = 'NL-5000'; again.record.claim.invoiceNo = 'INV-2000';
    const [top] = dashboardView([tickets[0], again], TODAY).patterns.losses;
    expect(top).toMatchObject({ product: 'TEE-CLASSIC', lost: '$640.00', cases: 16, tickets: ['CLAIM-2', 'CLAIM-77'] });
  });
  it('stops counting money as already taken once all of it was paid back', () => {
    const first = structuredClone(tickets[3]); // No receipt, so a repeat can only be judged by the first claim.
    const repeat = structuredClone(first);
    repeat.id = '300'; repeat.key = 'CLAIM-77'; repeat.record.claim.id = 'QM-9'; repeat.record.takenOn = TODAY;
    expect(decideTicket(repeat, [first, repeat], TODAY).verdict).toBe('fight');
    first.record.result = { paidCents: 120_000, askedCents: 120_000, on: TODAY };
    expect(decideTicket(repeat, [first, repeat], TODAY).verdict).toBe('needs_proof');
  });
  it('blames the later claim for a repeat, in any order', () => {
    const d = decideTicket(tickets[7], [...tickets].reverse(), TODAY);
    expect(d.lines[0].sources).toContain('QM-7301');
  });
  it('keeps one broken ticket from hiding the rest', () => {
    const bad = structuredClone(tickets[0]);
    bad.key = 'CLAIM-99'; bad.record.claim.deductedCents = -1;
    const view = dashboardView([...tickets, bad], TODAY);
    expect(view.broken).toEqual(['CLAIM-99']);
    expect(view.claims).toHaveLength(10);
  });
  it('fits in a Jira ticket property (32 KB)', () => {
    for (const t of tickets) expect(JSON.stringify(t.record).length).toBeLessThan(32_768);
  });
  it('writes deadlines in words', () => {
    const text = (disputeBy?: string) => {
      const t = structuredClone(tickets[0]); t.record.claim.disputeBy = disputeBy;
      return claimView(t, [], TODAY).deadline.text;
    };
    expect([text('2026-12-16'), text('2026-12-15'), text('2026-12-13'), text()])
      .toEqual(['1 day left', 'Last day to dispute', 'Deadline passed 2 days ago', 'No deadline set']);
  });
});

describe('documents', () => {
  it('reads CSV, pasted cells, quotes and money', () => {
    const want = { ok: true, lines: [{ sku: 'TEE, BLUE', qty: 1200, unitPriceCents: 1999 }] };
    expect(parsePricedLines('SKU,Qty,Unit Price\r\n"TEE, BLUE","1,200",$19.99\r\n')).toEqual(want);
    expect(parsePricedLines('﻿sku\tquantity\tprice\nTEE, BLUE\t1200\t19.99\n\n')).toEqual(want);
  });
  it('reads receipts and prefers the received column', () => {
    expect(parseReceiptLines('sku,qty,received\nTEE,500,492')).toEqual({ ok: true, lines: [{ sku: 'TEE', receivedQty: 492 }] });
  });
  it('points at every bad row', () => {
    expect(parsePricedLines('sku,qty,unit price\nA,5,10\nB,,10\n\nA,x,1.999\n,1,1')).toEqual({ ok: false, errors: [
      'Row 3: quantity is missing', 'Row 5: A is listed twice', 'Row 5: quantity "x" is not valid',
      'Row 5: unit price "1.999" is not valid', 'Row 6: product is missing',
    ] });
  });
  it('explains missing columns and empty files', () => {
    expect(parseReceiptLines('sku\nA')).toEqual({ ok: false, errors: ['Row 1: no "received" column'] });
    expect(parseReceiptLines(' \n')).toEqual({ ok: false, errors: ['The document is empty'] });
    expect(parseReceiptLines('sku,received')).toEqual({ ok: false, errors: ['There are no rows under the header'] });
  });
});
