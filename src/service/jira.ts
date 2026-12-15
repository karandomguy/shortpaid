// All Jira and storage calls live here. Every Jira call runs as the person using the app,
// so they can only see and change what Jira already allows them to.
import api, { route, type Route } from '@forge/api';
import { kvs } from '@forge/kvs';
import type { ClaimRecord, Ticket } from './records';
import type { SampleClaim } from './sample';

const PROPERTY = 'shortpaid-claim';
const PAGE_SIZE = 100;
const MAX_CLAIMS = 1_000;

/** An error whose message is safe and useful to show to the user. */
export class UserError extends Error {}

async function jira(path: Route, options: { method?: string; body?: unknown } = {}): Promise<any> {
  const response = await api.asUser().requestJira(path, {
    method: options.method ?? 'GET',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  if (!response.ok) {
    console.error(`Jira answered ${response.status}: ${text.slice(0, 500)}`);
    const error = new UserError(
      response.status === 401 || response.status === 403
        ? 'You do not have permission to do this in Jira.'
        : response.status === 404 ? 'Jira could not find this item, or you cannot see it.'
          : `Jira could not finish this (error ${response.status}). Please try again.`,
    );
    (error as any).status = response.status;
    throw error;
  }
  return text ? JSON.parse(text) : undefined;
}

const sampleIdsKey = (projectId: string) => `sample-tickets-${projectId}`;

export async function listClaims(project: { id: string }): Promise<Ticket[]> {
  // Search can lag a few seconds behind new tickets. Naming the sample ids makes Jira include them.
  const sampleIds = (await kvs.get<string[]>(sampleIdsKey(project.id))) ?? [];
  const tickets: Ticket[] = [];
  let nextPageToken: string | undefined;
  do {
    const page = await jira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: {
        jql: `project = ${Number(project.id)} AND shortpaidKind = "claim" ORDER BY created ASC`,
        fields: ['summary'],
        properties: [PROPERTY],
        maxResults: PAGE_SIZE,
        ...(sampleIds.length ? { reconcileIssues: sampleIds.map(Number) } : {}),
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

/** Returns nothing if the ticket is not a ShortPaid claim. */
export async function readClaim(issueKey: string): Promise<Ticket | undefined> {
  const issue = await jira(route`/rest/api/3/issue/${issueKey}?fields=summary&properties=${PROPERTY}`);
  const record = issue.properties?.[PROPERTY];
  return record?.kind === 'claim'
    ? { id: issue.id, key: issue.key, summary: issue.fields.summary, record } : undefined;
}

export async function saveClaim(issueKey: string, record: ClaimRecord): Promise<void> {
  await jira(route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY}`, { method: 'PUT', body: record });
}

export async function createClaims(project: { id: string }, claims: SampleClaim[]): Promise<void> {
  if (claims.length === 0) return;
  const types = (await jira(route`/rest/api/3/issue/createmeta/${project.id}/issuetypes`)).issueTypes
    .filter((t: any) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  const type = types.find((t: any) => t.name === 'Task') ?? types[0];
  if (!type) throw new UserError('You cannot create tickets in this space.');

  const created = await jira(route`/rest/api/3/issue/bulk`, {
    method: 'POST',
    body: {
      issueUpdates: claims.map((c) => ({
        fields: {
          project: { id: project.id },
          issuetype: { id: type.id },
          summary: c.summary,
          description: {
            type: 'doc', version: 1,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: c.description }] }],
          },
        },
      })),
    },
  });
  if (created.errors?.length) {
    console.error(`Some tickets were not created: ${JSON.stringify(created.errors).slice(0, 500)}`);
  }

  // Remember the ids first, so "Remove sample data" still works if a later call fails.
  const ids: string[] = created.issues.map((i: any) => i.id);
  const known = (await kvs.get<string[]>(sampleIdsKey(project.id))) ?? [];
  // Keep the newest: Jira accepts at most 50 ids in one search.
  await kvs.set(sampleIdsKey(project.id), [...known, ...ids].slice(-50));

  if (created.errors?.length) {
    // Without every ticket we cannot tell which claim belongs to which, so undo and report.
    await deleteTickets(ids);
    throw new UserError('Jira refused some sample tickets, so nothing was added. This space may have extra required fields.');
  }
  await Promise.all(created.issues.map((issue: any, i: number) => saveClaim(issue.key, claims[i].record)));
}

export async function removeSampleTickets(project: { id: string }): Promise<number> {
  const ids = (await kvs.get<string[]>(sampleIdsKey(project.id))) ?? [];
  await deleteTickets(ids);
  await kvs.delete(sampleIdsKey(project.id));
  return ids.length;
}

async function deleteTickets(ids: string[]): Promise<void> {
  const results = await Promise.allSettled(ids.map((id) => jira(route`/rest/api/3/issue/${id}`, { method: 'DELETE' })));
  const failed = results.find((r) => r.status === 'rejected' && (r.reason as any).status !== 404);
  if (failed) throw (failed as PromiseRejectedResult).reason; // 404 means it is already gone.
}
