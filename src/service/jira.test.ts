import { beforeEach, describe, expect, it, vi } from 'vitest';

// A tiny pretend Jira, so we can check what happens on load, double load, remove and refusal.
const fake = vi.hoisted(() => ({
  issues: new Map<string, any>(), store: new Map<string, any>(), nextId: 100, refuse: '' as string, lagging: false, links: [] as any[], comments: [] as any[], spaces: [] as any[],
}));

// Lets a test press a button the way a screen would.
const buttons = vi.hoisted(() => new Map<string, (request: any) => Promise<any>>());
vi.mock('@forge/resolver', () => ({
  default: class { define(name: string, run: any) { buttons.set(name, run); } getDefinitions() { return () => {}; } },
}));

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (k: string) => fake.store.get(k),
    set: async (k: string, v: unknown) => void fake.store.set(k, v),
    delete: async (k: string) => void fake.store.delete(k),
  },
}));
vi.mock('@forge/api', async (original) => {
  // Forge's real address builder, because it refuses some values (anything with a slash, for example).
  const { route } = await original<typeof import('@forge/api')>();
  const reply = (status: number, body?: unknown) => ({
    ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)),
  });
  const find = (id: string) => [...fake.issues.values()].find((i) => i.id === id || i.key === id);
  const requestJira = async ({ value }: any, { method, body }: any) => {
    const path = decodeURIComponent(value);
    const data = body && JSON.parse(body);
    if (path.includes('/search/jql')) {
      const issues = [...fake.issues.values()].filter((i) => i.properties['shortpaid-claim']
        && (!fake.lagging || data.reconcileIssues?.includes(Number(i.id))));
      return reply(200, { issues });
    }
    if (path.includes('/project/search')) return reply(200, { values: fake.spaces });
    if (path.includes('/project/')) return path.endsWith('/CLAIM') ? reply(200, { id: '10001' }) : reply(404, {});
    if (path.includes('/createmeta/')) return reply(200, { issueTypes: [{ id: '9', name: 'Epic', hierarchyLevel: 1 }, { id: '1', name: 'Task' }] });
    if (path.endsWith('/issueLink')) { fake.links.push(data); return reply(201); }
    if (path.endsWith('/comment')) {
      if (fake.refuse === 'comment') return reply(403, {});
      fake.comments.push(data); return reply(201);
    }
    if (path.endsWith('/transitions')) {
      if (method === 'POST') { find(/issue\/([^/]+)/.exec(path)![1])!.done = true; return reply(204); }
      return reply(200, { transitions: [{ id: '3', to: { statusCategory: { key: 'done' } } }] });
    }
    if (path.endsWith('/issue/bulk')) {
      const keep = fake.refuse === 'one' ? data.issueUpdates.slice(1) : data.issueUpdates;
      const issues = keep.map((u: any) => {
        const id = String(fake.nextId++);
        const properties = Object.fromEntries((u.properties ?? []).map((p: any) => [p.key, p.value]));
        const issue = { id, key: `CLAIM-${id}`, fields: u.fields, properties };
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
    if (method === 'PUT') { issue.properties[rest.replace('/properties/', '')] = data; return reply(200); }
    return reply(200, issue);
  };
  return { default: { asUser: () => ({ requestJira }), asApp: () => ({ requestJira }) }, route, getAppContext: () => ({ environmentAri: { toString: () => 'ari:cloud:ecosystem::environment/app/env' } }) };
});

const EXTENSION = 'ari:cloud:ecosystem::extension/app/env/static/';
const project = { id: '10001', key: 'CLAIM' };

describe('jira service', async () => {
  const { createClaims, listClaims, readTicket, removeSampleTickets } = await import('./jira');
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
    expect(await readTicket('CLAIM-1')).toMatchObject({ claim: undefined, proof: undefined });
  });
  it('copes when someone already deleted a sample ticket', async () => {
    await createClaims(project, sample());
    fake.issues.delete('100'); fake.issues.delete([...fake.issues.keys()][0]);
    await expect(removeSampleTickets(project)).resolves.toBeUndefined();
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

describe('proof chasing', async () => {
  await import('../resolvers/index.js');
  const press = async (name: string, issueKey?: string, payload = {}) => {
    const { data, error } = await buttons.get(name)!({
      context: { accountId: 'karan', extension: { project, issue: { key: issueKey } } }, payload,
    });
    if (error) throw new Error(error);
    return data;
  };
  const keyOf = (sample: number) => [...fake.issues.values()]
    .find((i) => i.properties['shortpaid-claim']?.sample === sample)!.key;
  const receipt = { doc: 'receipt', ref: 'POD-1004', signed: true, text: 'sku,received\nJACKET-RAIN,400' };

  beforeEach(async () => {
    fake.issues.clear(); fake.store.clear(); fake.links.length = 0; fake.comments.length = 0; fake.refuse = ''; fake.lagging = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await press('loadSample');
  });

  it('works from the Apps menu, where the person picks the space', async () => {
    const home = async (name: string, spaceKey?: string) =>
      (await buttons.get(name)!({ context: { extension: { type: 'jira:globalPage' } }, payload: { spaceKey } })).data;
    fake.spaces = [];
    expect(await home('getDashboard')).toEqual({ spaces: [] });
    fake.spaces = [{ id: '10009', key: 'ALPHA', name: 'Alpha' }, { id: '10001', key: 'CLAIM', name: 'Claims' }];
    fake.lagging = false;
    expect(await home('getDashboard')).toMatchObject({ spaceKey: 'CLAIM', sampleCount: 10 });
    expect(await home('getDashboard', 'ALPHA')).toMatchObject({ spaceKey: 'ALPHA' });
    expect(await home('removeSample', 'CLAIM')).toMatchObject({ spaceKey: 'CLAIM', sampleCount: 0 });
    expect(await home('loadSample', 'CLAIM')).toMatchObject({ sampleCount: 10 });
  });
  it('adds a typed claim, shows it at once, and never removes it with the sample', async () => {
    fake.spaces = [{ id: '10001', key: 'CLAIM', name: 'Claims' }];
    fake.lagging = true; // Search has not caught up with the new ticket yet.
    const day = new Date().toISOString().slice(0, 10);
    const form = {
      type: 'shortage', retailer: 'Harbour Goods', claimNo: 'HG-1', invoiceNo: 'INV-77', heldBack: '250', takenOn: day, disputeBy: '',
      claimRows: 'sku,qty\nHAT-WOOL,10', invoiceRows: 'sku,qty,unit price\nHAT-WOOL,200,25',
    };
    const add = (payload: object) => buttons.get('addClaim')!({ context: { extension: { type: 'jira:globalPage' } }, payload: { spaceKey: 'CLAIM', ...payload } });
    const { data } = await add({ form });
    expect(data.claims).toHaveLength(11);
    expect(data.claims.find((c: any) => c.key === data.created)).toMatchObject({ retailer: 'Harbour Goods', headline: 'Proof missing for $250.00' });
    fake.lagging = false;
    expect((await add({ form })).error).toContain(`already here, in ${data.created}`);
    expect((await add({})).error).toBe('Enter the retailer.');
    const left = (await buttons.get('removeSample')!({ context: { extension: { project } }, payload: {} })).data;
    expect(left.claims.map((c: any) => c.key)).toEqual([data.created]);
  });
  it('opens the panel on every sample ticket', () => {
    for (const i of fake.issues.values()) expect(i.properties[`${EXTENSION}claim-panel`][0].collapsed).toBe(false);
  });
  it('asks the warehouse once, then changes the answer when proof arrives on the task', async () => {
    const claimKey = keyOf(4);
    const { claim } = await press('getPanel', claimKey);
    const [request] = claim.proofRequests;
    expect(request.team).toBe('warehouse');

    const asked = await press('requestProof', claimKey, request);
    const taskKey = asked.claim.proofRequests[0].requestedIn;
    await press('requestProof', claimKey, request);
    expect(fake.issues.size).toBe(11);
    expect(fake.links).toHaveLength(1);
    const task = [...fake.issues.values()].find((i) => i.key === taskKey);
    expect(task.properties[`${EXTENSION}claim-panel`][0].collapsed).toBe(false);

    expect((await press('getPanel', taskKey)).proof.done).toBe(false);
    const after = await press('addProof', taskKey, receipt);
    expect(after.proof.done).toBe(true);
    expect(after.claim.headline).toBe('Fight all 25 cases');
    expect([...fake.issues.values()].find((i) => i.key === taskKey).done).toBe(true);

    const seen = (await press('getPanel', claimKey)).claim;
    expect(seen.proofRequests).toEqual([]);
    expect(seen.history[0].text).toBe('Delivery receipt POD-1004 added. Answer changed from "Proof missing for $1,200.00" to "Fight all 25 cases".');
  });
  it('asks again if someone deleted the task', async () => {
    const claimKey = keyOf(4);
    const [request] = (await press('getPanel', claimKey)).claim.proofRequests;
    const first = (await press('requestProof', claimKey, request)).claim.proofRequests[0].requestedIn;
    fake.issues.delete(first.replace('CLAIM-', ''));
    const second = (await press('requestProof', claimKey, request)).claim.proofRequests[0].requestedIn;
    expect(second).not.toBe(first);
  });
  it('keeps asking when the receipt is unsigned or misses the product', async () => {
    const claimKey = keyOf(4);
    const unsigned = await press('addProof', claimKey, { ...receipt, signed: false });
    expect(unsigned.claim.proofRequests[0].need).toBe('A signed copy of delivery receipt POD-1004');
    const wrong = await press('addProof', claimKey, { ...receipt, text: 'sku,received\nHAT,5' });
    expect(wrong.claim.verdict).toBe('needs_proof');
  });
  it('changes nothing when the pasted text is bad', async () => {
    const claimKey = keyOf(4);
    await expect(press('addProof', claimKey, { ...receipt, text: 'sku,received\nJACKET-RAIN,' })).rejects.toThrow('Row 2: received quantity is missing.');
    await expect(press('addProof', claimKey, { ...receipt, ref: ' ' })).rejects.toThrow('document number');
    await expect(press('requestProof', claimKey, { doc: 'order', need: 'x' })).rejects.toThrow('no longer needed');
    expect((await press('getPanel', claimKey)).claim.history).toEqual([]);
  });
  it('approves a letter once, keeps it as a comment, and drops the approval when the answer changes', async () => {
    const key = keyOf(1);
    const { letter } = (await press('getPanel', key)).claim;
    const done = (await press('approveLetter', key, letter)).claim;
    expect(done.letter).toMatchObject({ status: 'approved', by: 'karan', outdated: false });
    expect(JSON.stringify(fake.comments)).toContain('Please repay $480.00.');
    await expect(press('approveLetter', key, letter)).rejects.toThrow('already approved');
    expect(fake.comments).toHaveLength(1);

    const after = (await press('addProof', key, { ...receipt, ref: 'POD-1001B', text: 'sku,received\nTEE-CLASSIC,495' })).claim;
    expect(after.letter).toMatchObject({ status: 'ready', outdated: true });
    expect(after.letter.text).toContain('Please repay $600.00.');
    await expect(press('approveLetter', key, letter)).rejects.toThrow('The answer changed');
  });
  it('does not approve a letter when Jira refuses the comment', async () => {
    const key = keyOf(1);
    const { letter } = (await press('getPanel', key)).claim;
    fake.refuse = 'comment';
    await expect(press('approveLetter', key, letter)).rejects.toThrow('permission');
    expect((await press('getPanel', key)).claim.letter.status).toBe('ready');
  });
  it('sends a letter back with a reason, then lets someone fix, approve and reopen it', async () => {
    const key = keyOf(2);
    const { letter } = (await press('getPanel', key)).claim;
    await expect(press('rejectLetter', key, { ...letter, reason: ' ' })).rejects.toThrow('what needs to change');
    const back = (await press('rejectLetter', key, { ...letter, reason: 'Too blunt' })).claim.letter;
    expect(back).toMatchObject({ status: 'rejected', reason: 'Too blunt' });
    const fixed = (await press('approveLetter', key, { ...back, text: `${back.text}\nThank you.` })).claim.letter;
    expect(fixed).toMatchObject({ status: 'approved' });
    expect(fixed.reason).toBeUndefined();
    expect(fixed.text).toContain('Thank you.');
    const open = (await press('reopenLetter', key, fixed)).claim.letter;
    expect(open.status).toBe('ready');
    expect(open.text).toContain('Thank you.');
    expect((await press('getDashboard')).claims.find((c: any) => c.key === key).letterStatus).toBe('ready');
  });
  it('records what the retailer paid, only after approval, and closes the claim', async () => {
    const key = keyOf(1);
    await expect(press('saveResult', key, { outcome: 'full' })).rejects.toThrow('Approve the letter first');
    const { letter } = (await press('getPanel', key)).claim;
    const waiting = (await press('approveLetter', key, letter)).claim;
    expect(waiting.result).toMatchObject({ status: 'waiting', text: 'Waiting for reply', asked: '$480.00' });

    await expect(press('saveResult', key, { outcome: 'part', amount: '480.01' })).rejects.toThrow('cannot be more');
    for (const amount of ['', '0', 'abc', '-5']) await expect(press('saveResult', key, { outcome: 'part', amount })).rejects.toThrow('Enter the amount');
    await expect(press('saveResult', key, { outcome: 'maybe' })).rejects.toThrow('Choose what');

    const done = (await press('saveResult', key, { outcome: 'part', amount: '$200' })).claim;
    expect(done).toMatchObject({ wonBack: '$200.00', deadline: { text: 'Closed' }, result: { text: 'Won back $200.00 of $480.00', by: 'karan' } });
    expect(done.history.at(-1).text).toBe('Northlane Stores paid back $200.00 of $480.00.');
    expect((await press('getDashboard')).totals.wonBack).toBe('$700.00');

    await expect(press('saveResult', key, { outcome: 'none' })).rejects.toThrow('already recorded');
    await expect(press('reopenLetter', key, letter)).rejects.toThrow('This claim is closed');
    await expect(press('addProof', key, receipt)).rejects.toThrow('This claim is closed');

    expect((await press('clearResult', key)).claim.result.status).toBe('waiting');
    expect((await press('saveResult', key, { outcome: 'none' })).claim).toMatchObject({ wonBack: '$0.00', result: { status: 'refused' } });
    expect((await press('getDashboard')).totals.wonBack).toBe('$500.00');
  });
  it('stops asking for proof once the claim is closed', async () => {
    const key = keyOf(10); // $800 to fight, and $200 the retailer has not explained.
    const open = (await press('getPanel', key)).claim;
    const task = (await press('requestProof', key, open.proofRequests[0])).claim.proofRequests[0].requestedIn;
    await press('approveLetter', key, open.letter);
    const closed = (await press('saveResult', key, { outcome: 'full' })).claim;
    expect(closed).toMatchObject({ wonBack: '$800.00', proofRequests: [] });
    expect(closed.history.at(-1).text).toBe('Quillmart paid back all $800.00.');
    expect([...fake.issues.values()].find((i) => i.key === task).done).toBe(true);
  });
  it('imports a report: previews first, adds only new claims, and removes the sample report with the sample', async () => {
    fake.lagging = true;
    const { text } = await press('sampleReport');
    const plan = await press('previewImport', undefined, { text });
    expect(plan).toMatchObject({ newCount: 8, problems: [] });
    expect(plan.items[0].claim).toBeUndefined(); // The screen never gets the records to send back.
    expect(plan.items[0].deadline).not.toBe('Not set'); // Loading the sample set the retailers' windows.
    expect(fake.issues.size).toBe(10);

    const after = await press('runImport', undefined, { text });
    expect(after).toMatchObject({ imported: 8 });
    expect(after.claims).toHaveLength(18);
    expect((await press('runImport', undefined, { text }).catch((e) => e.message))).toContain('Nothing new to add');
    await press('removeSample');
    expect(fake.issues.size).toBe(0);
  });
  it('asks for all missing proof in one click, and never twice', async () => {
    fake.lagging = false;
    const before = fake.issues.size;
    const first = await press('requestAllProof');
    expect(first.asked).toBe(2); // Sample claims 4 and 9 need a receipt.
    expect(fake.issues.size).toBe(before + 2);
    expect(first.claims.filter((c: any) => c.nextStep.kind === 'ask')).toHaveLength(0);
    expect((await press('requestAllProof')).asked).toBe(0);
    expect(fake.issues.size).toBe(before + 2);
  });
  it('keeps claims from other reports when the sample is removed', async () => {
    const text = 'retailer,claim,invoice,sku,qty,amount,invoice qty,invoice price\nHarbour Goods,HG-9,INV-90,HAT-WOOL,4,100,50,25';
    expect((await press('runImport', undefined, { text })).imported).toBe(1);
    await press('removeSample');
    expect([...fake.issues.values()].map((i) => i.properties['shortpaid-claim'].claim.id)).toEqual(['HG-9']);
  });
  it('saves dispute windows and uses them for new claims', async () => {
    fake.lagging = false;
    expect(await press('saveWindows', undefined, { windows: [{ retailer: 'Harbour Goods', days: '20' }] })).toEqual({
      windows: [{ retailer: 'Harbour Goods', days: 20 }],
    });
    await expect(press('saveWindows', undefined, { windows: [{ retailer: 'X', days: '-1' }] })).rejects.toThrow('from 1 to 730');
    const listed = (await press('getWindows')).windows;
    expect(listed[0]).toEqual({ retailer: 'Harbour Goods', days: 20 });
    expect(listed.map((w: any) => w.retailer)).toContain('Quillmart'); // Retailers with claims are offered too.
    const day = new Date().toISOString().slice(0, 10);
    const form = {
      type: 'shortage', retailer: 'harbour goods', claimNo: 'HG-2', invoiceNo: 'INV-78', heldBack: '50', takenOn: day, disputeBy: '',
      claimRows: 'sku,qty\nHAT-WOOL,2', invoiceRows: '',
    };
    const added = await press('addClaim', undefined, { form });
    const record = [...fake.issues.values()].find((i) => i.key === added.created).properties['shortpaid-claim'];
    expect(record.claim.disputeBy).toBe(new Date(Date.parse(`${day}T00:00:00Z`) + 20 * 86_400_000).toISOString().slice(0, 10));
  });
  it('comments once on claims close to their deadline, as the app', async () => {
    const { runDeadlineCheck } = await import('./reminders');
    const in2days = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    fake.lagging = false;
    expect(await runDeadlineCheck(in2days)).toBeGreaterThan(0);
    const first = fake.comments.length;
    expect(JSON.stringify(fake.comments)).toContain('ShortPaid deadline check');
    expect(await runDeadlineCheck(in2days)).toBe(0);
    expect(fake.comments).toHaveLength(first);
  });
  it('removes proof tasks along with the sample', async () => {
    const claimKey = keyOf(9);
    const [request] = (await press('getPanel', claimKey)).claim.proofRequests;
    await press('requestProof', claimKey, request);
    await press('removeSample');
    expect(fake.issues.size).toBe(0);
  });
});

describe('Rovo agent actions', async () => {
  const { draftLetterAction, getClaimAction, listClaimsAction, requestProofAction } = await import('../agent');
  const { createClaims } = await import('./jira');
  const { sampleClaims } = await import('./sample');
  const keyOf = (sample: number) => [...fake.issues.values()].find((i) => i.properties['shortpaid-claim']?.sample === sample)!.key;

  beforeEach(async () => {
    fake.issues.clear(); fake.store.clear(); fake.links.length = 0; fake.comments.length = 0; fake.refuse = ''; fake.lagging = false;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await createClaims(project, sampleClaims(new Date().toISOString().slice(0, 10)));
  });

  it('lists claims with the same totals as the dashboard, with or without a space', async () => {
    for (const payload of [{ projectKey: 'claim' }, {}]) {
      const list: any = await listClaimsAction(payload);
      expect(list.totals).toEqual({ heldBack: '$8,450.00', fight: '$4,430.00', accept: '$1,570.00', waitingForProof: '$2,450.00', wonBack: '$500.00', dueWithinAWeek: expect.stringContaining('$') });
      expect(list.mistakesToFix[0]).toMatchObject({ product: 'DENIM-SLIM', lost: '$550.00' });
      expect(list.claims[0]).toMatchObject({ answer: 'Proof missing for $1,200.00', deadline: '3 days left' });
    }
  });
  it('reads the claim the person is looking at', async () => {
    const seen: any = await getClaimAction({ context: { jira: { issueKey: keyOf(1) } } });
    expect(seen).toMatchObject({ answer: 'Fight 12 cases, accept 8', letter: { status: 'Waiting for a person to review' } });
  });
  it('gives the counts behind a claim, so nothing has to be guessed', async () => {
    expect(await getClaimAction({ claimKey: keyOf(4) })).toMatchObject({
      retailerSays: [{ product: 'JACKET-RAIN', neverArrived: 25 }],
      ourDocuments: [{ product: 'JACKET-RAIN', billed: '400 at $48.00 each', received: 'Not on file' }],
    });
    expect(await getClaimAction({ claimKey: keyOf(5) })).toMatchObject({
      retailerSays: [{ overcharged: 100, agreedPrice: '$35.00' }], ourDocuments: [{ ordered: '100 at $40.00 each' }],
    });
  });
  it('asks for proof once, and works from the proof task too', async () => {
    const first: any = await requestProofAction({ claimKey: keyOf(4) });
    const task = first.missingProof[0].requestedIn;
    expect(task).toMatch(/^CLAIM-/);
    const again: any = await requestProofAction({ claimKey: task });
    expect(again.missingProof[0].requestedIn).toBe(task);
    expect(fake.issues.size).toBe(11);
    expect(await requestProofAction({ claimKey: keyOf(2) })).toMatchObject({ result: expect.stringContaining('Nothing to ask for') });
  });
  it('saves wording for review but never a wrong amount, and never approves', async () => {
    const claimKey = keyOf(1);
    const { letter }: any = await getClaimAction({ claimKey });
    const polite = `${letter.text}\n\nThank you for your help.`;
    expect(await draftLetterAction({ claimKey, letter: polite })).toMatchObject({ result: expect.stringContaining('A person must now review') });
    expect(await getClaimAction({ claimKey })).toMatchObject({ letter: { status: 'Waiting for a person to review', text: polite } });
    expect(await draftLetterAction({ claimKey, letter: polite.replaceAll('$480.00', '$800.01') }))
      .toEqual({ error: 'The letter says $800.01, but that amount is not in this claim.' });
    expect(fake.comments).toHaveLength(0);
  });
  it('reads a result but leaves a closed claim alone', async () => {
    const claimKey = keyOf(5);
    const seen: any = await getClaimAction({ claimKey });
    expect(seen).toMatchObject({ retailerReply: 'Won back $500.00', letter: { status: 'Approved' } });
    expect(await draftLetterAction({ claimKey, letter: seen.letter.text })).toMatchObject({ error: expect.stringContaining('This claim is closed') });
    expect(await requestProofAction({ claimKey })).toMatchObject({ result: expect.stringContaining('closed') });
  });
  it('gives a clear error for bad or unknown keys', async () => {
    expect(await getClaimAction({ claimKey: '../1' })).toEqual({ error: 'Give a valid ticket key, for example CLAIM-12.' });
    expect(await getClaimAction({})).toMatchObject({ error: expect.stringContaining('valid ticket key') });
    expect(await listClaimsAction({ projectKey: 'NOPE' })).toMatchObject({ error: expect.stringContaining('could not find') });
    expect(await draftLetterAction({ claimKey: keyOf(3), letter: 'x' })).toEqual({ error: 'There is nothing to dispute on this claim.' });
  });
});
