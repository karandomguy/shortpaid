// Ready-made documents for the sample claims that are missing proof, so anyone can try the full story.
export const SAMPLE_PROOFS: Record<number, { doc: 'receipt'; ref: string; signed: boolean; text: string }> = {
  4: { doc: 'receipt', ref: 'POD-1004', signed: true, text: 'sku,received\nJACKET-RAIN,400' },
  9: { doc: 'receipt', ref: 'POD-1009', signed: true, text: 'sku,received\nCOAT-WOOL,141' },
};
