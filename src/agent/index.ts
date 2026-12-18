// What the Rovo agent and other AI apps can do. They read answers and prepare work.
// They never decide an amount, approve a letter, record a result or contact a retailer.
import { money } from '../engine/decide';
import { askForProof, findClaim } from '../service/claims';
import { UserError } from '../service/errors';
import { findProject, listClaims, saveClaim } from '../service/jira';
import { claimView, dashboardView, draftWording, type Ticket } from '../service/records';

interface Payload {
  projectKey?: string;
  claimKey?: string;
  letter?: string;
  context?: { jira?: { issueKey?: string } };
}

const MAX_LISTED = 50;
const today = () => new Date().toISOString().slice(0, 10);

const action = (name: string, run: (payload: Payload) => Promise<object>) => async (payload: Payload) => {
  try {
    return await run(payload ?? {});
  } catch (error) {
    console.error(`${name} failed`, error);
    return { error: error instanceof UserError ? error.message : 'ShortPaid could not do this. Please try again.' };
  }
};

/** An AI wrote these values, so check them before they go into a Jira address. */
function key(value: unknown, pattern: RegExp, what: string): string {
  const text = String(value ?? '').trim().toUpperCase();
  if (!pattern.test(text)) throw new UserError(`Give a valid ${what}.`);
  return text;
}

async function load(payload: Payload): Promise<{ claim: Ticket; all: Ticket[]; project: { id: string } }> {
  const claimKey = key(payload.claimKey || payload.context?.jira?.issueKey, /^[A-Z][A-Z0-9_]*-\d+$/, 'ticket key, for example CLAIM-12');
  const { claim, project } = await findClaim(claimKey);
  if (!claim) throw new UserError(`${claimKey} is not a retailer claim.`);
  return { claim, project, all: await listClaims(project) };
}

function describe(claim: Ticket, all: Ticket[]) {
  const v = claimView(claim, all, today());
  const { claim: says, evidence } = claim.record;
  const find = <T extends { sku: string }>(lines: T[] | undefined, sku: string) => lines?.find((l) => l.sku === sku);
  return {
    ticket: v.key, claim: v.claimNo, retailer: v.retailer, invoice: v.invoiceNo, answer: v.headline,
    heldBack: v.heldBack, fight: v.fight, accept: v.accept, waitingForProof: v.unresolved, deadline: v.deadline.text,
    products: v.lines.map((l) => ({
      product: l.sku, fight: l.fightQty, accept: l.acceptQty, waiting: l.unresolvedQty, reason: l.reason, documents: l.sources,
    })),
    // The raw counts, so an AI can explain the claim without guessing what the documents say.
    retailerSays: says.lines.map((l) => ({
      product: l.sku,
      ...(says.type === 'shortage' ? { neverArrived: l.qty } : { overcharged: l.qty, agreedPrice: money(l.claimedUnitPriceCents!) }),
    })),
    ourDocuments: says.lines.map(({ sku }) => {
      const billed = find(evidence.invoice?.lines, sku);
      const ordered = find(evidence.order?.lines, sku);
      const received = find(evidence.receipt?.lines, sku);
      return {
        product: sku,
        billed: billed ? `${billed.qty} at ${money(billed.unitPriceCents)} each` : 'Not on file',
        ...(says.type === 'price' ? { ordered: ordered ? `${ordered.qty} at ${money(ordered.unitPriceCents)} each` : 'Not on file' } : {}),
        ...(says.type === 'shortage'
          ? { received: received ? `${received.receivedQty} (${evidence.receipt!.signed ? 'signed' : 'not signed'} receipt)` : 'Not on file' }
          : {}),
      };
    }),
    missingProof: v.proofRequests.map((p) => ({ need: p.need, from: p.team, requestedIn: p.requestedIn ?? 'Not requested yet' })),
    letter: v.letter
      ? { status: LETTER[v.letter.status], text: v.letter.text, ...(v.letter.reason ? { sentBackBecause: v.letter.reason } : {}) }
      : 'No letter, because there is nothing to fight yet',
    retailerReply: v.result?.text ?? 'None, because no letter is approved yet',
    nextStep: v.nextStep.text,
    history: v.history,
  };
}
const LETTER = { ready: 'Waiting for a person to review', approved: 'Approved', rejected: 'Sent back for changes' } as const;

export const listClaimsAction = action('list-claims', async ({ projectKey }) => {
  const project = projectKey ? await findProject(key(projectKey, /^[A-Z][A-Z0-9_]*$/, 'space key, for example CLAIM')) : undefined;
  const { claims, totals, broken, patterns } = dashboardView(await listClaims(project), today());
  return {
    totals: {
      heldBack: totals.heldBack, fight: totals.fight, accept: totals.accept, waitingForProof: totals.unresolved, wonBack: totals.wonBack,
      dueWithinAWeek: `${totals.dueSoonCount} claims, ${totals.dueSoon} at stake`,
    },
    count: claims.length,
    claims: claims.slice(0, MAX_LISTED).map((c) => ({
      ticket: c.key, retailer: c.retailer, invoice: c.invoiceNo, answer: c.headline, heldBack: c.heldBack, fight: c.fight,
      accept: c.accept, waitingForProof: c.unresolved, deadline: c.deadline.text,
      letter: c.letterStatus ? LETTER[c.letterStatus] : 'None',
      retailerReply: c.result?.text ?? 'None',
      nextStep: c.nextStep.text,
      missingProof: c.proofRequests.map((p) => `${p.need} (${p.team}${p.requestedIn ? `, asked in ${p.requestedIn}` : ', not asked yet'})`),
    })),
    // Money the retailer was right about, by product and cause, then how each retailer behaves.
    lostByCause: patterns.causes,
    mistakesToFix: patterns.losses.slice(0, 10).map(({ lostDollars, ...l }) => l),
    retailers: patterns.retailers.slice(0, 10).map(({ wrongDollars, validDollars, ...r }) => r),
    ...(claims.length > MAX_LISTED ? { note: `Only the ${MAX_LISTED} most urgent claims are listed. The totals include all of them.` } : {}),
    ...(broken.length ? { leftOut: `These claims do not add up and are left out: ${broken.join(', ')}` } : {}),
  };
});

export const getClaimAction = action('get-claim', async (payload) => {
  const { claim, all } = await load(payload);
  return describe(claim, all);
});

export const requestProofAction = action('request-proof', async (payload) => {
  const { claim, all, project } = await load(payload);
  if (claim.record.result) return { result: 'Nothing to ask for. This claim is closed, because the retailer already answered.' };
  const needed = claimView(claim, all, today()).proofRequests;
  if (needed.length === 0) return { result: 'Nothing to ask for. This claim has all the proof it needs.', answer: describe(claim, all).answer };
  let asked = claim;
  for (const request of needed) asked = await askForProof(project, asked, request);
  return { result: 'Each missing document now has a linked task.', ...describe(asked, all) };
});

export const draftLetterAction = action('draft-letter', async (payload) => {
  const { claim, all } = await load(payload);
  const updated = draftWording(claim, all, String(payload.letter ?? ''), today());
  await saveClaim(updated.key, updated.record);
  return { result: `Saved. A person must now review and approve it in the ShortPaid panel on ${updated.key}.`, letter: updated.record.letter!.text };
});
