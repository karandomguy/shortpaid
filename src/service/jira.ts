// All Jira and storage calls live here. Every Jira call runs as the person using the app,
// so they can only see and change what Jira already allows them to.
import api, { getAppContext, route, type Route } from '@forge/api';
import { kvs } from '@forge/kvs';
import type { ProofRequest } from '../engine/types';
import { UserError } from './errors';
import type { ClaimRecord, ProofTask, Ticket } from './records';
import type { NewClaim } from './new-claim';
import type { SampleClaim } from './sample';
import type { Windows } from './importer';

const PROPERTY = 'shortpaid-claim';
const PROOF_PROPERTY = 'shortpaid-proof';
const PANEL_KEY = 'claim-panel'; // Keep in step with manifest.yml.
const PAGE_SIZE = 100;
const MAX_CLAIMS = 1_000;
const MAX_RECORD = 32_000; // Jira refuses properties over 32,768 characters.

async function jira(path: Route, options: { method?: string; body?: unknown; asApp?: boolean } = {}): Promise<any> {
  // The daily deadline check runs with nobody signed in, so it acts as the app.
  const caller = options.asApp ? api.asApp() : api.asUser();
  const response = await caller.requestJira(path, {
    method: options.method ?? 'GET',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  if (!response.ok) {
    console.error(`Jira answered ${response.status}: ${text.slice(0, 500)}`);
    throw new UserError(
      response.status === 401 || response.status === 403
        ? 'You do not have permission to do this in Jira.'
        : response.status === 404 ? 'Jira could not find this item, or you cannot see it.'
          : `Jira could not finish this (error ${response.status}). Please try again.`,
      response.status,
    );
  }
  return text ? JSON.parse(text) : undefined;
}

const sampleIdsKey = (projectId: string) => `sample-tickets-${projectId}`;

/** Claims in one space, or in every space the person can see. */
export async function listClaims(project?: { id: string }, justCreated: string[] = [], asApp = false): Promise<Ticket[]> {
  // Search can lag a few seconds behind new tickets. Naming their ids makes Jira include them.
  const sampleIds = project ? (await kvs.get<string[]>(sampleIdsKey(project.id))) ?? [] : [];
  const newest = [...justCreated, ...sampleIds].slice(0, 50).map(Number);
  const tickets: Ticket[] = [];
  let nextPageToken: string | undefined;
  do {
    const page = await jira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      asApp,
      body: {
        jql: `${project ? `project = ${Number(project.id)} AND ` : ''}shortpaidKind = "claim" ORDER BY created ASC`,
        fields: ['summary'],
        properties: [PROPERTY],
        maxResults: PAGE_SIZE,
        ...(newest.length ? { reconcileIssues: newest } : {}),
        ...(nextPageToken ? { nextPageToken } : {}),
      },
    });
    for (const issue of page.issues ?? []) {
      const record = issue.properties?.[PROPERTY];
      if (record?.kind === 'claim') {
        tickets.push({ id: issue.id, key: issue.key, summary: issue.fields.summary, record });
      }
    }
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && tickets.length < MAX_CLAIMS);
  return tickets;
}

/** What ShortPaid knows about one ticket: a claim, a task asking for proof, or nothing. */
export async function readTicket(issueKey: string): Promise<{
  claim?: Ticket; proof?: ProofTask; project: { id: string };
}> {
  const issue = await jira(route`/rest/api/3/issue/${issueKey}?fields=summary,project&properties=${PROPERTY},${PROOF_PROPERTY}`);
  const record = issue.properties?.[PROPERTY];
  const proof = issue.properties?.[PROOF_PROPERTY];
  return {
    claim: record?.kind === 'claim' ? { id: issue.id, key: issue.key, summary: issue.fields.summary, record } : undefined,
    proof: proof?.kind === 'proof' ? proof : undefined,
    project: issue.fields.project,
  };
}

export async function findProject(projectKey: string): Promise<{ id: string }> {
  return jira(route`/rest/api/3/project/${projectKey}`);
}

/** Spaces the person can see that suit claims. Service desks are left out: they expect customer requests. */
export async function listSpaces(): Promise<{ id: string; key: string; name: string }[]> {
  const { values } = await jira(route`/rest/api/3/project/search?typeKey=software,business&status=live&orderBy=name&maxResults=50`);
  return values.map((p: any) => ({ id: p.id, key: p.key, name: p.name }));
}

export async function exists(issueKey: string): Promise<boolean> {
  try {
    await jira(route`/rest/api/3/issue/${issueKey}?fields=summary`);
    return true;
  } catch (error) {
    if ((error as UserError).status === 404) return false;
    throw error;
  }
}

function checkSize(record: ClaimRecord): void {
  if (JSON.stringify(record).length > MAX_RECORD) {
    throw new UserError('This claim is too big to save on one ticket. Paste only the products the retailer is disputing.');
  }
}

export async function saveClaim(issueKey: string, record: ClaimRecord): Promise<void> {
  checkSize(record);
  await jira(route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY}`, { method: 'PUT', body: record });
}

/**
 * Makes the ShortPaid panel open by itself on a new ticket, as if someone had picked it from the Apps menu.
 * Jira has no official way to do this. If it ever stops working, the panel is still in the Apps menu.
 * It must be sent while creating the ticket: the name contains slashes, which Forge refuses in an address.
 */
function openPanel() {
  const environment = getAppContext().environmentAri.toString();
  return {
    key: `${environment.replace('::environment/', '::extension/')}/static/${PANEL_KEY}`,
    value: [{ added: Date.now(), id: Math.random().toString(16).slice(2, 10).padEnd(8, '0'), collapsed: false }],
  };
}

interface NewTicket { summary: string; paragraphs: string[]; property: { key: string; value: unknown } }

async function createTickets(project: { id: string }, tickets: NewTicket[]): Promise<{ id: string; key: string }[]> {
  const types = (await jira(route`/rest/api/3/issue/createmeta/${project.id}/issuetypes`)).issueTypes
    .filter((t: any) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  const type = types.find((t: any) => t.name === 'Task') ?? types[0];
  if (!type) throw new UserError('You cannot create tickets in this space.');

  const created = await jira(route`/rest/api/3/issue/bulk`, {
    method: 'POST',
    body: {
      issueUpdates: tickets.map((t) => ({
        fields: {
          project: { id: project.id },
          issuetype: { id: type.id },
          summary: t.summary.slice(0, 250),
          description: {
            type: 'doc', version: 1,
            content: t.paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
          },
        },
        properties: [t.property, openPanel()],
      })),
    },
  });
  if (created.errors?.length) {
    // Without every ticket we cannot tell which is which, so undo and report.
    console.error(`Some tickets were not created: ${JSON.stringify(created.errors).slice(0, 500)}`);
    await deleteTickets(created.issues.map((i: any) => i.id));
    throw new UserError('Jira refused some tickets, so nothing was added. This space may have extra required fields.');
  }
  return created.issues;
}

/** Remembers sample tickets, so "Remove sample data" deletes exactly those. */
async function rememberSample(project: { id: string }, ids: string[]): Promise<void> {
  const known = (await kvs.get<string[]>(sampleIdsKey(project.id))) ?? [];
  await kvs.set(sampleIdsKey(project.id), [...known, ...ids]);
}

export async function createClaims(project: { id: string }, claims: SampleClaim[]): Promise<void> {
  if (claims.length === 0) return;
  const created = await createTickets(project, claims.map((c) => ({
    summary: c.summary, paragraphs: [c.description], property: { key: PROPERTY, value: c.record },
  })));
  await rememberSample(project, created.map((i) => i.id));
}

const WINDOWS_KEY = 'dispute-windows';

/** Days each retailer allows for a dispute, as the user typed them. */
export async function getWindows(): Promise<Windows> {
  return (await kvs.get<Windows>(WINDOWS_KEY)) ?? {};
}

export async function saveWindows(windows: Windows): Promise<void> {
  await kvs.set(WINDOWS_KEY, windows);
}

/** Adds many claims at once, from a report. Claims from the sample report are remembered as sample data. */
export async function createImported(project: { id: string }, claims: NewClaim[]): Promise<{ id: string; key: string }[]> {
  if (claims.length === 0) return [];
  claims.forEach((c) => checkSize(c.record));
  const created = await createTickets(project, claims.map((c) => ({
    summary: c.summary, paragraphs: [c.description], property: { key: PROPERTY, value: c.record },
  })));
  const samples = created.filter((_, i) => claims[i].record.sample);
  if (samples.length) await rememberSample(project, samples.map((i) => i.id));
  return created;
}

/** Adds a comment as the app, for the daily deadline check. */
export async function commentAsApp(issueKey: string, text: string): Promise<void> {
  await jira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST', asApp: true,
    body: { body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } },
  });
}

/** Adds a claim someone typed in. It is not a sample, so "Remove sample data" never touches it. */
export async function createClaim(project: { id: string }, claim: NewClaim): Promise<{ id: string; key: string }> {
  checkSize(claim.record);
  const [created] = await createTickets(project, [{
    summary: claim.summary, paragraphs: [claim.description], property: { key: PROPERTY, value: claim.record },
  }]);
  return created;
}

/** Creates a task that asks a team for a document, and links it to the claim. */
export async function createProofTask(
  project: { id: string }, claim: Ticket, request: ProofRequest,
): Promise<string> {
  const { retailer, id: claimNo } = claim.record.claim;
  const proof: ProofTask = { kind: 'proof', claimKey: claim.key, doc: request.doc, team: request.team, need: request.need };
  const [task] = await createTickets(project, [{
    summary: `${request.team[0].toUpperCase()}${request.team.slice(1)}: ${request.need}`,
    paragraphs: [
      `${retailer} held back money on claim ${claimNo} (${claim.key}). We need this to answer it: ${request.need}.`,
      request.doc === 'other'
        ? `Please sort this out with the retailer and reply on ${claim.key}.`
        : 'Open the ShortPaid panel on this task and paste the document there. The claim updates by itself.',
    ],
    property: { key: PROOF_PROPERTY, value: proof },
  }]);
  if (claim.record.sample) await rememberSample(project, [task.id]);
  try {
    await jira(route`/rest/api/3/issueLink`, {
      method: 'POST',
      body: { type: { name: 'Relates' }, inwardIssue: { key: claim.key }, outwardIssue: { key: task.key } },
    });
  } catch (error) {
    console.warn('Could not link the task to the claim', error); // Some sites turn links off.
  }
  return task.key;
}

/** Keeps the approved letter in the ticket's comments, under the name of the person who approved it. */
export async function commentLetter(issueKey: string, retailer: string, letter: string): Promise<void> {
  const paragraph = (text: string) => ({
    type: 'paragraph',
    content: text.split('\n').flatMap((line, i) => [
      ...(i ? [{ type: 'hardBreak' }] : []), ...(line ? [{ type: 'text', text: line }] : []),
    ]),
  });
  await jira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    body: {
      body: {
        type: 'doc', version: 1,
        content: [
          paragraph(`Dispute letter approved. Please send it to ${retailer}. ShortPaid does not send it.`),
          { type: 'rule' },
          ...letter.split(/\n{2,}/).map(paragraph),
        ],
      },
    },
  });
}

/** Moves a finished task to Done, if its workflow allows that. */
export async function finishTask(issueKey: string): Promise<void> {
  try {
    const { transitions } = await jira(route`/rest/api/3/issue/${issueKey}/transitions`);
    const done = transitions.find((t: any) => t.to?.statusCategory?.key === 'done');
    if (done) {
      await jira(route`/rest/api/3/issue/${issueKey}/transitions`, { method: 'POST', body: { transition: { id: done.id } } });
    }
  } catch (error) {
    console.warn(`Could not close ${issueKey}`, error);
  }
}

export async function removeSampleTickets(project: { id: string }): Promise<void> {
  await deleteTickets((await kvs.get<string[]>(sampleIdsKey(project.id))) ?? []);
  await kvs.delete(sampleIdsKey(project.id));
}

async function deleteTickets(ids: string[]): Promise<void> {
  const results = await Promise.allSettled(ids.map((id) => jira(route`/rest/api/3/issue/${id}`, { method: 'DELETE' })));
  const failed = results.find((r) => r.status === 'rejected' && r.reason.status !== 404);
  if (failed) throw (failed as PromiseRejectedResult).reason; // 404 means it is already gone.
}
