// Ten invented claims that show every answer ShortPaid can give.
// All companies, products and numbers are made up.
import { claimView, decideLetter, recordResult, type ClaimRecord, type Ticket } from './records';

const NORTHLANE = 'Northlane Stores';
const QUILLMART = 'Quillmart';
const DAY_MS = 86_400_000;

export interface SampleClaim { summary: string; description: string; record: ClaimRecord }

/** Dates are set from the day the sample is loaded, so it always shows urgent and open claims. */
export function sampleClaims(today: string): SampleClaim[] {
  const day = (offset: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);

  const shortage = (
    sample: number, claimNo: string, retailer: string, invoiceNo: string, sku: string,
    n: { billed: number; price: number; claimed: number; received?: number; signed?: boolean; deducted?: number },
    daysAgo: number, daysLeft: number,
  ): SampleClaim => ({
    summary: `${retailer}: ${n.claimed} cases missing on ${invoiceNo}`,
    description: `${retailer} held back $${(n.deducted ?? n.claimed * n.price).toLocaleString('en-US')} and says ${n.claimed} cases of ${sku} never arrived.`,
    record: {
      kind: 'claim', sample, takenOn: day(-daysAgo),
      claim: {
        id: claimNo, retailer, type: 'shortage', invoiceNo, disputeBy: day(daysLeft),
        deductedCents: (n.deducted ?? n.claimed * n.price) * 100,
        lines: [{ sku, qty: n.claimed }],
      },
      evidence: {
        invoice: { ref: invoiceNo, lines: [{ sku, qty: n.billed, unitPriceCents: n.price * 100 }] },
        ...(n.received === undefined ? {} : {
          receipt: {
            ref: invoiceNo.replace('INV', 'POD'), signed: n.signed ?? true,
            lines: [{ sku, receivedQty: n.received }],
          },
        }),
      },
    },
  });

  const price = (
    sample: number, claimNo: string, retailer: string, invoiceNo: string, sku: string,
    n: { qty: number; billed: number; claimed: number; ordered: number },
    daysAgo: number, daysLeft: number,
  ): SampleClaim => ({
    summary: `${retailer}: overcharged $${n.billed - n.claimed} a case on ${invoiceNo}`,
    description: `${retailer} held back $${(n.qty * (n.billed - n.claimed)).toLocaleString('en-US')} and says ${sku} was agreed at $${n.claimed} a case, not $${n.billed}.`,
    record: {
      kind: 'claim', sample, takenOn: day(-daysAgo),
      claim: {
        id: claimNo, retailer, type: 'price', invoiceNo, disputeBy: day(daysLeft),
        deductedCents: n.qty * (n.billed - n.claimed) * 100,
        lines: [{ sku, qty: n.qty, claimedUnitPriceCents: n.claimed * 100 }],
      },
      evidence: {
        invoice: { ref: invoiceNo, lines: [{ sku, qty: n.qty, unitPriceCents: n.billed * 100 }] },
        order: { ref: invoiceNo.replace('INV', 'PO'), lines: [{ sku, qty: n.qty, unitPriceCents: n.ordered * 100 }] },
      },
    },
  });

  const claims = [
    shortage(1, 'NL-4101', NORTHLANE, 'INV-1001', 'TEE-CLASSIC', { billed: 500, price: 40, claimed: 20, received: 492 }, 10, 6),
    shortage(2, 'NL-4102', NORTHLANE, 'INV-1002', 'HOODIE-ZIP', { billed: 300, price: 60, claimed: 30, received: 300 }, 12, 4),
    shortage(3, 'QM-7301', QUILLMART, 'INV-1003', 'DENIM-SLIM', { billed: 200, price: 55, claimed: 10, received: 190 }, 25, 20),
    shortage(4, 'QM-7302', QUILLMART, 'INV-1004', 'JACKET-RAIN', { billed: 400, price: 48, claimed: 25 }, 8, 3),
    price(5, 'NL-4103', NORTHLANE, 'INV-1005', 'TEE-STRIPE', { qty: 100, billed: 40, claimed: 35, ordered: 40 }, 9, 12),
    price(6, 'QM-7303', QUILLMART, 'INV-1006', 'POLO-KNIT', { qty: 200, billed: 52, claimed: 50, ordered: 50 }, 14, 30),
    price(7, 'QM-7304', QUILLMART, 'INV-1007', 'SHORTS-LINEN', { qty: 150, billed: 44, claimed: 40, ordered: 42 }, 11, 15),
    // The same 10 cases as claim 3, taken a second time.
    shortage(8, 'QM-7305', QUILLMART, 'INV-1003', 'DENIM-SLIM', { billed: 200, price: 55, claimed: 10, received: 190 }, 5, 25),
    shortage(9, 'NL-4104', NORTHLANE, 'INV-1009', 'COAT-WOOL', { billed: 150, price: 70, claimed: 15, received: 150, signed: false }, 7, 9),
    shortage(10, 'QM-7306', QUILLMART, 'INV-1010', 'DRESS-WRAP', { billed: 160, price: 50, claimed: 16, received: 160, deducted: 1_000 }, 6, 18),
  ];

  // Two claims are further along, so the dashboard shows money won back and a letter waiting for a reply.
  const tickets: Ticket[] = claims.map(({ summary, record }, i) => ({ id: String(i), key: `S-${i}`, summary, record }));
  const approve = (sample: number, on: string) => {
    const ticket = tickets[sample - 1];
    const { basis, text } = claimView(ticket, tickets, on).letter!;
    return decideLetter(ticket, tickets, 'approve', { basis, text, reason: '' }, '', on);
  };
  claims[4].record = recordResult(approve(5, day(-6)), tickets, { outcome: 'full' }, '', day(-2)).record;
  claims[7].record = approve(8, day(-4)).record;
  return claims;
}
