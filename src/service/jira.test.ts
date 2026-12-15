import { beforeEach, describe, expect, it, vi } from 'vitest';

// A tiny pretend Jira, so we can check what happens on load, double load, remove and refusal.
const fake = vi.hoisted(() => ({
  issues: new Map<string, any>(), store: new Map<string, any>(), nextId: 100, refuse: '' as string, lagging: false,
}));

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (k: string) => fake.store.get(k),
    set: async (k: string, v: unknown) => void fake.store.set(k, v),
    delete: async (k: string) => void fake.store.delete(k),
  },
}));
vi.mock('@forge/api', () => {
  const route = (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, x, i) => a + x + (v[i] ?? ''), '');
  const reply = (status: number, body?: unknown) => ({
    ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)),
  });
  const find = (id: string) => [...fake.issues.values()].find((i) => i.id === id || i.key === id);
  const requestJira = async (path: string, { method, body }: any) => {
    const data = body && JSON.parse(body);
    if (path.includes('/search/jql')) {
      const issues = [...fake.issues.values()].filter((i) => i.properties['shortpaid-claim']
        && (!fake.lagging || data.reconcileIssues?.includes(Number(i.id))));
      return reply(200, { issues });
    }
    if (path.includes('/createmeta/')) return reply(200, { issueTypes: [{ id: '9', name: 'Epic', hierarchyLevel: 1 }, { id: '1', name: 'Task' }] });
    if (path.endsWith('/issue/bulk')) {
      const keep = fake.refuse === 'one' ? data.issueUpdates.slice(1) : data.issueUpdates;
      const issues = keep.map((u: any) => {
        const id = String(fake.nextId++);
        const issue = { id, key: `CLAIM-${id}`, fields: u.fields, properties: {} };
        fake.issues.set(id, issue);
        return { id, key: issue.key };
      });
      return reply(201, { issues, errors: fake.refuse === 'one' ? [{ status: 400 }] : [] });
    }
    const [, id, rest] = /\/issue\/([^/?]+)(.*)/.exec(path)!;
    const issue = find(id);
    if (!issue) return reply(404, {});
    if (method === 'DELETE') {
      if (fake.refuse === 'delete') return reply(403, {});
      fake.issues.delete(issue.id);
      return reply(204);
    }
    if (method === 'PUT') { issue.properties[rest.split('/').pop()!] = data; return reply(200); }
    return reply(200, issue);
  };
  return { default: { asUser: () => ({ requestJira }) }, route };
});

const project = { id: '10001', key: 'CLAIM' };

describe('jira service', async () => {
  const { createClaims, listClaims, readClaim, removeSampleTickets } = await import('./jira');
  const { sampleClaims } = await import('./sample');
  const sample = () => sampleClaims('2026-12-15');

  beforeEach(() => { fake.issues.clear(); fake.store.clear(); fake.refuse = ''; fake.lagging = false; vi.spyOn(console, 'error').mockImplementation(() => {}); });

  it('loads ten claims and sees them at once, even when search lags', async () => {
    fake.lagging = true;
    await createClaims(project, sample());
    const tickets = await listClaims(project);
    expect(tickets.map((t) => t.record.sample)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(tickets[0].summary).toBe('Northlane Stores: 20 cases missing on INV-1001');
  });
  it('removes only the sample tickets', async () => {
    fake.issues.set('1', { id: '1', key: 'CLAIM-1', fields: { summary: 'Mine' }, properties: {} });
    await createClaims(project, sample());
    await removeSampleTickets(project);
    expect([...fake.issues.keys()]).toEqual(['1']);
    expect(await readClaim('CLAIM-1')).toBeUndefined();
  });
  it('copes when someone already deleted a sample ticket', async () => {
    await createClaims(project, sample());
    fake.issues.delete('100'); fake.issues.delete([...fake.issues.keys()][0]);
    await expect(removeSampleTickets(project)).resolves.toBe(10);
    expect(fake.issues.size).toBe(0);
  });
  it('undoes a partial load', async () => {
    fake.refuse = 'one';
    await expect(createClaims(project, sample())).rejects.toThrow('nothing was added');
    expect(fake.issues.size).toBe(0);
  });
  it('keeps track of sample tickets it was not allowed to delete', async () => {
    await createClaims(project, sample());
    fake.refuse = 'delete';
    await expect(removeSampleTickets(project)).rejects.toThrow('permission');
    fake.refuse = '';
    await removeSampleTickets(project);
    expect(fake.issues.size).toBe(0);
  });
});
