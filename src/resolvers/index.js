import Resolver from '@forge/resolver';
import {
  UserError, createClaims, listClaims, readClaim, removeSampleTickets,
} from '../service/jira';
import { claimView, dashboardView } from '../service/records';
import { sampleClaims } from '../service/sample';

const resolver = new Resolver();
const today = () => new Date().toISOString().slice(0, 10);

// Every answer is { data } or { error }, so the screens can always show something useful.
const define = (name, run) => resolver.define(name, async ({ context }) => {
  try {
    return { data: await run(context.extension) };
  } catch (error) {
    console.error(`${name} failed`, error);
    return { error: error instanceof UserError ? error.message : 'Something went wrong. Please try again.' };
  }
});

const dashboard = async (project) => dashboardView(await listClaims(project), today());

define('getClaim', async ({ issue, project }) => {
  const ticket = await readClaim(issue.key);
  if (!ticket) return null;
  return claimView(ticket, await listClaims(project), today());
});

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
