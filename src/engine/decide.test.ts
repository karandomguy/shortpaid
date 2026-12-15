import { describe, expect, it } from 'vitest';
import { decide } from './decide';
import type { Claim, Evidence } from './types';

const TODAY = '2026-12-15';
const PRICE = 4_000; // $40.00 a case

const shortage = (over: Partial<Claim> = {}): Claim => ({
  id: 'C-2', retailer: 'Northlane Stores', type: 'shortage', invoiceNo: 'INV-1',
  deductedCents: 20 * PRICE, disputeBy: '2026-12-21', lines: [{ sku: 'TEE', qty: 20 }], ...over,
});
const invoice = { ref: 'INV-1', lines: [{ sku: 'TEE', qty: 500, unitPriceCents: PRICE }] };
const receipt = (receivedQty: number, signed = true) => ({ ref: 'POD-1', signed, lines: [{ sku: 'TEE', receivedQty }] });

describe('shortage claims', () => {
  it('splits a claim: 20 claimed, 8 really short', () => {
    const d = decide(shortage(), { invoice, receipt: receipt(492) }, TODAY);
    expect(d.verdict).toBe('split');
    expect(d.lines[0]).toMatchObject({ fightQty: 12, acceptQty: 8, sources: ['INV-1', 'POD-1'] });
    expect(d.headline).toBe('Fight $480.00, accept $320.00');
  });
  it('fights when everything arrived, even if too much arrived', () => {
    expect(decide(shortage(), { invoice, receipt: receipt(500) }, TODAY).verdict).toBe('fight');
    expect(decide(shortage(), { invoice, receipt: receipt(510) }, TODAY).verdict).toBe('fight');
  });
  it('accepts when the retailer is right, and never accepts more than claimed', () => {
    expect(decide(shortage(), { invoice, receipt: receipt(480) }, TODAY).verdict).toBe('accept');
    expect(decide(shortage(), { invoice, receipt: receipt(400) }, TODAY).acceptCents).toBe(20 * PRICE);
  });
  it.each([
    ['no receipt', { invoice }],
    ['an unsigned receipt', { invoice, receipt: receipt(500, false) }],
    ['a receipt without this product', { invoice, receipt: { ref: 'POD-1', signed: true, lines: [] } }],
  ] as [string, Evidence][])('asks the warehouse when there is %s', (_, evidence) => {
    const d = decide(shortage(), evidence, TODAY);
    expect(d.verdict).toBe('needs_proof');
    expect(d.fightCents).toBe(0);
    expect(d.proofRequests.map((p) => p.team)).toEqual(['warehouse']);
  });
  it('asks finance when the invoice is missing', () => {
    const d = decide(shortage(), { receipt: receipt(492) }, TODAY);
    expect(d.unresolvedCents).toBe(20 * PRICE);
    expect(d.proofRequests[0].team).toBe('finance');
  });
});

describe('repeat claims', () => {
  const earlier = (over = {}) => ({ ...shortage({ id: 'C-1' }), ...over });
  it('fights an exact repeat, even with no receipt', () => {
    const d = decide(shortage(), { invoice, earlierClaims: [earlier()] }, TODAY);
    expect(d.verdict).toBe('fight');
    expect(d.lines[0].sources).toContain('C-1');
  });
  it('uses the receipt to tell a repeat from a second real shortage', () => {
    const earlierClaims = [earlier()];
    expect(decide(shortage(), { invoice, receipt: receipt(480), earlierClaims }, TODAY).verdict).toBe('fight');
    expect(decide(shortage(), { invoice, receipt: receipt(460), earlierClaims }, TODAY).verdict).toBe('accept');
  });
  it('ignores itself, reversed claims and other invoices', () => {
    const earlierClaims = [shortage(), earlier({ reversed: true }), earlier({ id: 'C-0', invoiceNo: 'INV-9' })];
    expect(decide(shortage(), { invoice, receipt: receipt(480), earlierClaims }, TODAY).verdict).toBe('accept');
  });
  it('counts units already deducted by a different earlier claim', () => {
    const earlierClaims = [earlier({ lines: [{ sku: 'TEE', qty: 5 }] })];
    const d = decide(shortage(), { invoice, receipt: receipt(492), earlierClaims }, TODAY);
    expect(d.lines[0]).toMatchObject({ acceptQty: 3, fightQty: 17 });
  });
});

describe('price claims', () => {
  const claim: Claim = {
    id: 'P-1', retailer: 'Northlane Stores', type: 'price', invoiceNo: 'INV-1',
    deductedCents: 100 * 500, lines: [{ sku: 'TEE', qty: 100, claimedUnitPriceCents: 3_500 }],
  };
  const order = (unitPriceCents: number) => ({ ref: 'PO-1', lines: [{ sku: 'TEE', qty: 500, unitPriceCents }] });
  it('fights, accepts or splits by the agreed price', () => {
    expect(decide(claim, { invoice, order: order(4_000) }, TODAY).verdict).toBe('fight');
    expect(decide(claim, { invoice, order: order(3_500) }, TODAY).verdict).toBe('accept');
    expect(decide(claim, { invoice, order: order(3_800) }, TODAY)).toMatchObject({ verdict: 'split', acceptCents: 20_000, fightCents: 30_000 });
  });
  it('asks sales when the order is missing', () => {
    expect(decide(claim, { invoice }, TODAY).proofRequests[0].team).toBe('sales');
  });
});

describe('money that does not add up', () => {
  it('flags an amount no line explains', () => {
    const d = decide(shortage({ deductedCents: 20 * PRICE + 5_000 }), { invoice, receipt: receipt(492) }, TODAY);
    expect(d.verdict).toBe('needs_proof');
    expect(d).toMatchObject({ fightCents: 48_000, acceptCents: 32_000, unresolvedCents: 5_000 });
  });
  it('refuses to judge a claim whose lines exceed the deduction', () => {
    const d = decide(shortage({ deductedCents: 1_000 }), { invoice, receipt: receipt(492) }, TODAY);
    expect(d).toMatchObject({ verdict: 'needs_proof', unresolvedCents: 1_000, lines: [] });
  });
  it('does not price a product that was never billed', () => {
    const d = decide(shortage({ lines: [{ sku: 'HAT', qty: 20 }] }), { invoice, receipt: receipt(492) }, TODAY);
    expect(d).toMatchObject({ verdict: 'needs_proof', unresolvedCents: 20 * PRICE });
  });
  it('always accounts for every cent (5,000 random claims)', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    for (let i = 0; i < 5_000; i++) {
      const skus = ['A', 'B', 'C'].slice(0, 1 + rnd(3));
      const type = rnd(2) ? 'shortage' as const : 'price' as const;
      const priced = (base: number) => skus.filter(() => rnd(10) > 0).map((sku) => ({ sku, qty: rnd(50), unitPriceCents: base + rnd(900) }));
      const claim: Claim = {
        id: 'X', retailer: 'R', type, invoiceNo: 'I', deductedCents: 1 + rnd(90_000),
        lines: skus.map((sku) => ({ sku, qty: 1 + rnd(40), claimedUnitPriceCents: type === 'price' ? rnd(1_000) : undefined })),
      };
      const d = decide(claim, {
        invoice: rnd(8) ? { ref: 'I', lines: priced(1_000) } : undefined,
        order: rnd(4) ? { ref: 'O', lines: priced(500) } : undefined,
        receipt: rnd(4) ? { ref: 'P', signed: rnd(5) > 0, lines: skus.map((sku) => ({ sku, receivedQty: rnd(60) })) } : undefined,
        earlierClaims: rnd(3) ? [] : [{ ...claim, id: 'Y', lines: claim.lines.map((l) => ({ ...l, qty: 1 + rnd(10) })) }],
      }, TODAY);
      expect(d.fightCents + d.acceptCents + d.unresolvedCents).toBe(claim.deductedCents);
      for (const n of [d.fightCents, d.acceptCents, d.unresolvedCents]) expect(n).toBeGreaterThanOrEqual(0);
      expect(d.verdict === 'needs_proof').toBe(d.unresolvedCents > 0);
      if (d.unresolvedCents > 0) expect(d.proofRequests.length).toBeGreaterThan(0);
    }
  });
});

describe('deadlines and bad input', () => {
  const on = (disputeBy?: string) => decide(shortage({ disputeBy }), { invoice, receipt: receipt(492) }, TODAY).deadline;
  it('counts days left', () => {
    expect(on('2026-12-21')).toEqual({ status: 'urgent', daysLeft: 6 });
    expect(on('2027-01-15')).toEqual({ status: 'open', daysLeft: 31 });
    expect(on('2026-12-15')).toEqual({ status: 'urgent', daysLeft: 0 });
    expect(on('2026-12-14').status).toBe('passed');
    expect(on()).toEqual({ status: 'unknown' });
  });
  it('rejects bad dates, fractions and repeated products', () => {
    expect(() => on('2026-02-30')).toThrow();
    expect(() => decide(shortage({ deductedCents: 10.5 }), { invoice }, TODAY)).toThrow();
    expect(() => decide(shortage({ lines: [{ sku: 'TEE', qty: 1 }, { sku: 'TEE', qty: 2 }] }), { invoice }, TODAY)).toThrow();
  });
});
