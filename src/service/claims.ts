// Steps shared by the ticket panel and the Rovo agent.
import type { ProofRequest } from '../engine/types';
import { createProofTask, exists, readTicket, saveClaim } from './jira';
import type { ProofTask, Ticket } from './records';

/** Finds the claim behind a ticket, whether it is the claim itself or a task asking for its proof. */
export async function findClaim(issueKey: string): Promise<{ claim?: Ticket; proof?: ProofTask; project: { id: string } }> {
  const ticket = await readTicket(issueKey);
  if (ticket.claim || !ticket.proof) return { claim: ticket.claim, project: ticket.project };
  const behind = await readTicket(ticket.proof.claimKey);
  return { claim: behind.claim, proof: ticket.proof, project: behind.project };
}

/** Creates a task for a missing document, unless one is already open, and notes it on the claim. */
export async function askForProof(
  project: { id: string }, claim: Ticket, request: ProofRequest & { requestedIn?: string },
): Promise<Ticket> {
  const { doc, need, requestedIn } = request;
  if (requestedIn && (await exists(requestedIn))) return claim;
  const key = await createProofTask(project, claim, request);
  const others = (claim.record.requests ?? []).filter((r) => r.doc !== doc || r.need !== need);
  const asked = { ...claim, record: { ...claim.record, requests: [...others, { doc, need, key }] } };
  await saveClaim(asked.key, asked.record);
  return asked;
}
