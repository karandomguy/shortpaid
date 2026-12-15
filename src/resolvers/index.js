import Resolver from '@forge/resolver';
import { UserError } from '../service/errors';
import {
  commentLetter, createClaims, createProofTask, exists, finishTask, listClaims, readTicket, removeSampleTickets, saveClaim,
} from '../service/jira';
import { addProof, claimView, dashboardView, decideLetter } from '../service/records';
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

const dashboard = async (project) => dashboardView(await listClaims(project), today());

/** Finds the claim behind a ticket, whether it is the claim itself or a task asking for its proof. */
const findClaim = async (issueKey) => {
  const { claim, proof } = await readTicket(issueKey);
  if (claim || !proof) return { claim };
  return { claim: (await readTicket(proof.claimKey)).claim, proof };
};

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

  if (!request.requestedIn || !(await exists(request.requestedIn))) {
    const key = await createProofTask(project, claim, request);
    const others = (claim.record.requests ?? []).filter((r) => r.doc !== doc || r.need !== need);
    claim.record = { ...claim.record, requests: [...others, { doc, need, key }] };
    await saveClaim(claim.key, claim.record);
  }
  return panelView(claim, undefined, all);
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

define('getDashboard', ({ project }) => dashboard(project));

define('loadSample', async ({ project }) => {
  // Only add what is missing, so pressing the button twice never makes duplicates.
  const have = new Set((await listClaims(project)).map((t) => t.record.sample));
  await createClaims(project, sampleClaims(today()).filter((c) => !have.has(c.record.sample)));
  return dashboard(project);
});

define('removeSample', async ({ project }) => {
  await removeSampleTickets(project);
  return dashboard(project);
});

export const handler = resolver.getDefinitions();
