import Resolver from '@forge/resolver';
import { askForProof, findClaim } from '../service/claims';
import { UserError } from '../service/errors';
import {
  commentLetter, createClaim, createClaims, finishTask, listClaims, listSpaces, readTicket, removeSampleTickets, saveClaim,
} from '../service/jira';
import { newClaim } from '../service/new-claim';
import {
  addProof, claimView, clearResult, dashboardView, decideLetter, recordResult,
} from '../service/records';
import { sampleClaims } from '../service/sample';

const resolver = new Resolver();
const today = () => new Date().toISOString().slice(0, 10);

// Every answer is { data } or { error }, so the screens can always show something useful.
const define = (name, run) => resolver.define(name, async ({ context, payload }) => {
  try {
    return { data: await run(context.extension, payload ?? {}, context.accountId) };
  } catch (error) {
    console.error(`${name} failed`, error);
    return { error: error instanceof UserError ? error.message : 'Something went wrong. Please try again.' };
  }
});

/**
 * On a space tab, Jira says which space we are in. On the Apps menu page there is none, so the person picks one.
 * Until they do, we open a space that already has claims.
 */
const pickSpace = async (project, spaceKey) => {
  if (project) return { space: project };
  const spaces = await listSpaces();
  let space = spaces.find((s) => s.key === spaceKey);
  if (!space && spaces.length > 0) {
    const withClaims = new Set((await listClaims()).map((t) => t.key.replace(/-\d+$/, '')));
    space = spaces.find((s) => withClaims.has(s.key)) ?? spaces[0];
  }
  return { space, spaces };
};

const defineForSpace = (name, run) => define(name, async ({ project }, { spaceKey, ...payload }) => {
  const { space, spaces } = await pickSpace(project, spaceKey);
  if (!space) return { spaces };
  const created = run && await run(space, payload); // Only addClaim returns something: the new ticket.
  const claims = await listClaims(space, created ? [created.id] : []);
  return { ...dashboardView(claims, today()), spaces, spaceKey: space.key, created: created?.key };
});

const panelView = (claim, proof, all) => {
  if (!claim) return null;
  const view = claimView(claim, all, today());
  return proof
    ? { proof: { ...proof, done: !view.proofRequests.some((p) => p.doc === proof.doc) }, claim: view }
    : { claim: view };
};

define('getPanel', async ({ issue, project }) => {
  const { claim, proof } = await findClaim(issue.key);
  return claim ? panelView(claim, proof, await listClaims(project)) : null;
});

define('requestProof', async ({ issue, project }, { doc, need }) => {
  const { claim } = await readTicket(issue.key);
  if (!claim) throw new UserError('This ticket is not a retailer claim.');
  const all = await listClaims(project);
  // Use our own answer, not the screen's, to decide what may be asked for.
  const request = claimView(claim, all, today()).proofRequests.find((p) => p.doc === doc && p.need === need);
  if (!request) throw new UserError('This proof is no longer needed. Press Recheck.');

  const asked = await askForProof(project, claim, request);
  return panelView(asked, undefined, all.map((t) => (t.key === asked.key ? asked : t)));
});

define('addProof', async ({ issue, project }, { doc, ref, signed, text }) => {
  const { claim, proof } = await findClaim(issue.key);
  if (!claim) throw new UserError('ShortPaid could not find the claim for this ticket.');
  const all = await listClaims(project);
  const updated = addProof(claim, all, {
    doc, ref: String(ref ?? ''), signed: Boolean(signed), text: String(text ?? '').slice(0, 20_000),
  }, today());
  await saveClaim(updated.key, updated.record);

  const view = panelView(updated, proof, all);
  const stillOpen = new Set(view.claim.proofRequests.map((p) => p.doc));
  await Promise.all((updated.record.requests ?? [])
    .filter((r) => r.doc === doc && !stillOpen.has(r.doc))
    .map((r) => finishTask(r.key)));
  return view;
});

for (const action of ['approve', 'reject', 'reopen']) {
  define(`${action}Letter`, async ({ issue, project }, { basis, text, reason }, accountId) => {
    const { claim } = await readTicket(issue.key);
    if (!claim) throw new UserError('This ticket is not a retailer claim.');
    const all = await listClaims(project);
    const updated = decideLetter(claim, all, action, {
      basis: String(basis ?? ''), text: String(text ?? ''), reason: String(reason ?? ''),
    }, accountId, today());
    // Comment first: if Jira refuses it, the letter must not look approved.
    if (action === 'approve') {
      await commentLetter(updated.key, updated.record.claim.retailer, updated.record.letter.text);
    }
    await saveClaim(updated.key, updated.record);
    return panelView(updated, undefined, all);
  });
}

define('saveResult', async ({ issue, project }, { outcome, amount }, accountId) => {
  const { claim } = await readTicket(issue.key);
  if (!claim) throw new UserError('This ticket is not a retailer claim.');
  if (!['full', 'part', 'none'].includes(outcome)) throw new UserError('Choose what the retailer did.');
  const all = await listClaims(project);
  const updated = recordResult(claim, all, { outcome, amount: String(amount ?? '').slice(0, 30) }, accountId, today());
  await saveClaim(updated.key, updated.record);
  // The claim is closed, so nobody needs to look for its proof any more.
  await Promise.all((updated.record.requests ?? []).map((r) => finishTask(r.key)));
  return panelView(updated, undefined, all);
});

define('clearResult', async ({ issue, project }) => {
  const { claim } = await readTicket(issue.key);
  if (!claim) throw new UserError('This ticket is not a retailer claim.');
  const updated = clearResult(claim, today());
  await saveClaim(updated.key, updated.record);
  return panelView(updated, undefined, await listClaims(project));
});

defineForSpace('getDashboard');

defineForSpace('loadSample', async (project) => {
  // Only add what is missing, so pressing the button twice never makes duplicates.
  const have = new Set((await listClaims(project)).map((t) => t.record.sample));
  await createClaims(project, sampleClaims(today()).filter((c) => !have.has(c.record.sample)));
});

defineForSpace('removeSample', (project) => removeSampleTickets(project));

defineForSpace('addClaim', async (project, { form }) => {
  const field = (name, max = 200) => String(form?.[name] ?? '').slice(0, max);
  const claim = newClaim({
    type: field('type') === 'price' ? 'price' : 'shortage',
    retailer: field('retailer'), claimNo: field('claimNo'), invoiceNo: field('invoiceNo'), heldBack: field('heldBack'),
    takenOn: field('takenOn'), disputeBy: field('disputeBy'),
    claimRows: field('claimRows', 20_000), invoiceRows: field('invoiceRows', 20_000),
  }, await listClaims(project), today());
  return createClaim(project, claim);
});

export const handler = resolver.getDefinitions();
