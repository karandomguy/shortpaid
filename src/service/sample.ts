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

/**
 * An invented deduction report, as a retailer portal might export it, for trying "Import report".
 * One row is claim 4 of the sample again, to show that claims already in Jira are skipped.
 */
export function sampleReport(today: string): string {
  const day = (offset: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
  const rows = [
    ['Northlane Stores', 'NL-4201', 'INV-2001', 'Shortage', 'TEE-CLASSIC', '12', '', '480.00', day(-2), '', '300', '40.00'],
    ['Northlane Stores', 'NL-4202', 'INV-2002', 'Pricing', 'POLO-KNIT', '150', '48.00', '600.00', day(-2), '', '150', '52.00'],
    ['Northlane Stores', 'NL-4203', 'INV-2008', 'Shortage', 'DRESS-WRAP', '9', '', '450.00', day(-1), day(5), '180', '50.00'],
    ['Quillmart', 'QM-7401', 'INV-2003', 'Shortage', 'DENIM-SLIM', '8', '', '440.00', day(-3), '', '120', '55.00'],
    ['Quillmart', 'QM-7402', 'INV-2004', 'Shortage', 'JACKET-RAIN', '20', '', '960.00', day(-3), '', '250', '48.00'],
    ['Quillmart', 'QM-7403', 'INV-2005', 'Shortage', 'HOODIE-ZIP', '10', '', '600.00', day(-1), '', '200', '60.00'],
    ['Quillmart', 'QM-7403', 'INV-2005', 'Shortage', 'TEE-STRIPE', '5', '', '200.00', day(-1), '', '100', '40.00'],
    ['Brightway Market', 'BW-118', 'INV-2006', 'Shortage', 'COAT-WOOL', '6', '', '420.00', day(-4), day(12), '90', '70.00'],
    ['Brightway Market', 'BW-119', 'INV-2007', 'Pricing', 'SHORTS-LINEN', '80', '40.00', '320.00', day(-4), day(12), '80', '44.00'],
    ['Quillmart', 'QM-7302', 'INV-1004', 'Shortage', 'JACKET-RAIN', '25', '', '1200.00', day(-8), '', '', ''],
  ];
  const header = 'retailer,claim number,invoice number,reason,sku,qty,claimed price,amount,date,dispute by,invoice qty,invoice price';
  return [header, ...rows.map((r) => r.join(','))].join('\n');
}

/** Claims from the sample report count as sample data, so "Remove sample data" takes them away too. */
export const REPORT_SAMPLE_NUMBERS: Record<string, number> = {
  'NL-4201': 11, 'NL-4202': 12, 'NL-4203': 13, 'QM-7401': 14, 'QM-7402': 15, 'QM-7403': 16, 'BW-118': 17, 'BW-119': 18, 'QM-7302': 4,
};

/** Dispute windows for the invented retailers, set when the sample loads unless the user already set them. */
export const SAMPLE_WINDOWS = [{ retailer: 'Northlane Stores', days: 30 }, { retailer: 'Quillmart', days: 45 }];
