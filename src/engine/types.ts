// All money is in whole cents and all quantities are whole units (cases).
// The engine is plain TypeScript: no Forge, no network, no AI.

export type Team = 'warehouse' | 'sales' | 'finance';
export type ClaimType = 'shortage' | 'price';

/** What the retailer says is wrong with one product line. */
export interface ClaimLine {
  sku: string;
  /** shortage: units they say never arrived. price: units they say were overcharged. */
  qty: number;
  /** price claims only: the unit price they say was agreed. */
  claimedUnitPriceCents?: number;
}

export interface Claim {
  id: string;
  retailer: string;
  type: ClaimType;
  invoiceNo: string;
  deductedCents: number;
  /** Last day to dispute, as YYYY-MM-DD. Set by the user, never guessed. */
  disputeBy?: string;
  lines: ClaimLine[];
}

/** A claim the retailer already took money for on the same invoice. */
export interface EarlierClaim extends Claim {
  /** True if the retailer has paid this one back. */
  reversed?: boolean;
}

export interface PricedLine { sku: string; qty: number; unitPriceCents: number }

export interface Evidence {
  order?: { ref: string; lines: PricedLine[] };
  invoice?: { ref: string; lines: PricedLine[] };
  receipt?: { ref: string; signed: boolean; lines: { sku: string; receivedQty: number }[] };
  earlierClaims?: EarlierClaim[];
}

export interface LineDecision {
  sku: string;
  fightQty: number;
  acceptQty: number;
  unresolvedQty: number;
  fightCents: number;
  acceptCents: number;
  unresolvedCents: number;
  reason: string;
  /** Documents this answer rests on. */
  sources: string[];
}

/** The document that would settle it. 'other' means a person has to sort it out with the retailer. */
export type ProofDoc = 'receipt' | 'order' | 'invoice' | 'other';

export interface ProofRequest { team: Team; doc: ProofDoc; need: string }

export type Verdict = 'fight' | 'accept' | 'split' | 'needs_proof';

export interface Decision {
  verdict: Verdict;
  headline: string;
  fightCents: number;
  acceptCents: number;
  unresolvedCents: number;
  lines: LineDecision[];
  proofRequests: ProofRequest[];
  deadline: { status: 'unknown' | 'open' | 'urgent' | 'passed'; daysLeft?: number };
}
