import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DonutChart, DynamicTable, Inline, Label, Link, LoadingButton, Modal, ModalBody, ModalFooter,
  ModalHeader, ModalTitle, ModalTransition, SectionMessage, Select, Spinner, Stack, Tab, TabList, TabPanel,
  Tabs, Text, xcss,
} from '@forge/react';
import { rovo } from '@forge/bridge';
import { NewClaim } from './new-claim';
import { Patterns } from './patterns';
import { ResultLozenge } from './result';
import { ImportReport } from './import-report';
import { DisputeWindows } from './windows';
import { Amount, DeadlineLozenge, VerdictLozenge, call } from './shared';

const SAMPLE_SIZE = 10;
// The same colours as the answer labels, whatever the amounts.
const CHART_COLOURS = [
  { key: 'Fight', value: '#22A06B' }, { key: 'Accept', value: '#8590A2' }, { key: 'Waiting for proof', value: '#E2B203' },
];
const FULL_WIDTH = xcss({ width: '100%', paddingBlockStart: 'space.200' }); // A tab shrinks to fit its content otherwise.
const HEAD = ['Ticket', 'Retailer', 'Answer', 'Held back', 'Fight', 'Accept', 'Waiting for proof', 'Next step', 'Deadline'];

/** What to do next, or the result once the retailer has answered. */
const NextStep = ({ claim }) => {
  if (claim.result && claim.result.status !== 'waiting') return <ResultLozenge result={claim.result} />;
  if (claim.nextStep.kind === 'none') return <Text color="color.text.subtle">{claim.nextStep.text}</Text>;
  if (claim.nextStep.kind === 'late') return <Text color="color.text.danger">{claim.nextStep.text}</Text>;
  return <Text>{claim.nextStep.text}</Text>;
};

const Dashboard = () => {
  const [view, setView] = useState();
  const [error, setError] = useState();
  const [busy, setBusy] = useState('getDashboard');
  const [confirming, setConfirming] = useState(false);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editingWindows, setEditingWindows] = useState(false);
  const [hasRovo, setHasRovo] = useState(false);

  const run = async (name, spaceKey = view?.spaceKey) => {
    setBusy(name);
    setError(undefined);
    try {
      setView(await call(name, { spaceKey }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(undefined);
    }
  };
  useEffect(() => {
    run('getDashboard');
    rovo.isEnabled().then(setHasRovo).catch(() => {}); // Without Rovo, everything else still works.
  }, []);

  const addClaim = async (form) => {
    setView(await call('addClaim', { spaceKey: view.spaceKey, form })); // The form shows any error itself.
    setError(undefined);
    setAdding(false);
  };

  const importReport = async (text) => {
    setView(await call('runImport', { spaceKey: view.spaceKey, text })); // The import form shows any error itself.
    setError(undefined);
    setImporting(false);
  };

  const askAgent = async () => {
    try {
      // Keep the name and key in step with manifest.yml.
      await rovo.open({
        type: 'forge', agentName: 'ShortPaid', agentKey: 'shortpaid-agent', prompt: 'Which claims should we fight first?',
      });
    } catch {
      setError('Could not open Rovo. You can also open it with Ask Rovo at the top, then choose ShortPaid.');
    }
  };

  if (!view && busy) return <Spinner label="Loading claims" />;
  if (view?.spaces?.length === 0) {
    return (
      <SectionMessage title="Create a space first" appearance="information">
        <Text>ShortPaid keeps each claim as a Jira ticket. Create a space with the Kanban template, then come back here.</Text>
      </SectionMessage>
    );
  }
  // Claims with a document nobody has asked for yet.
  const unasked = view?.claims?.filter((c) => c.proofRequests.some((p) => !p.requestedIn && p.doc !== 'other')).length ?? 0;
  const options = view?.spaces?.map((s) => ({ value: s.key, label: `${s.name} (${s.key})` }));

  const claimsTable = view && (
    <DynamicTable
      emptyView="No claims yet. Add one with New claim, or load the sample data to see how ShortPaid works."
      head={{ cells: HEAD.map((c) => ({ key: c, content: c })) }}
      rows={view.claims.map((c) => ({
        key: c.key,
        cells: [
          <Link href={`/browse/${c.key}`} openNewTab>{c.key}</Link>,
          c.retailer, <VerdictLozenge claim={c} />, c.heldBack, c.fight, c.accept, c.unresolved,
          <NextStep claim={c} />,
          <DeadlineLozenge claim={c} />,
        ].map((content, i) => ({ key: `${c.key}-${i}`, content })),
      }))}
    />
  );

  return (
    <Stack space="space.300">
      <Text>Find out which retailer claims to fight, which to accept, and what proof is missing.</Text>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {view?.created && (
        <SectionMessage appearance="success" title="Claim added">
          <Text>
            <Link href={`/browse/${view.created}`} openNewTab>{view.created}</Link>
            {` says: ${view.claims.find((c) => c.key === view.created)?.headline ?? 'open it to see the answer'}. Open it to add proof.`}
          </Text>
        </SectionMessage>
      )}
      {view?.asked > 0 && (
        <SectionMessage appearance="success" title={`Asked for ${view.asked} missing ${view.asked === 1 ? 'document' : 'documents'}`}>
          <Text>Each team now has a linked task that says exactly what is needed. The claims update when the proof is added.</Text>
        </SectionMessage>
      )}
      {view?.imported > 0 && (
        <SectionMessage appearance="success" title={`${view.imported} ${view.imported === 1 ? 'claim' : 'claims'} added from the report`}>
          <Text>Each one now has its answer. Follow the Next step column.</Text>
        </SectionMessage>
      )}
      {view?.broken.length > 0 && (
        <SectionMessage appearance="warning">
          <Text>{`These claims have details that do not add up and are left out: ${view.broken.join(', ')}`}</Text>
        </SectionMessage>
      )}

      {options && (
        <Stack space="space.050">
          <Label labelFor="space">Space</Label>
          <Select
            inputId="space"
            options={options}
            value={options.find((o) => o.value === view.spaceKey)}
            isDisabled={Boolean(busy)}
            onChange={(o) => run('getDashboard', o.value)}
          />
        </Stack>
      )}

      <Inline space="space.100">
        <Button
          appearance={view?.claims.length ? 'primary' : 'default'}
          isDisabled={Boolean(busy) || !view}
          onClick={() => setAdding(true)}
        >
          New claim
        </Button>
        <Button isDisabled={Boolean(busy) || !view} onClick={() => setImporting(true)}>Import report</Button>
        {unasked > 0 && (
          <LoadingButton isLoading={busy === 'requestAllProof'} isDisabled={Boolean(busy)} onClick={() => run('requestAllProof')}>
            {`Ask for all missing proof (${unasked})`}
          </LoadingButton>
        )}
        <LoadingButton
          appearance={view?.claims.length ? 'default' : 'primary'}
          isLoading={busy === 'loadSample'}
          isDisabled={Boolean(busy) || !view || view.sampleCount >= SAMPLE_SIZE}
          onClick={() => run('loadSample')}
        >
          Load sample data
        </LoadingButton>
        {view?.sampleCount > 0 && (
          <LoadingButton
            isLoading={busy === 'removeSample'}
            isDisabled={Boolean(busy)}
            onClick={() => setConfirming(true)}
          >
            Remove sample data
          </LoadingButton>
        )}
        <LoadingButton isLoading={busy === 'getDashboard'} isDisabled={Boolean(busy)} onClick={() => run('getDashboard')}>
          Refresh
        </LoadingButton>
        <Button isDisabled={Boolean(busy)} onClick={() => setEditingWindows(true)}>Dispute windows</Button>
        {hasRovo && view?.claims.length > 0 && <Button onClick={askAgent}>Ask the ShortPaid agent</Button>}
      </Inline>

      {view?.totals.dueSoonCount > 0 && (
        <SectionMessage appearance="warning" title={`${view.totals.dueSoonCount} ${view.totals.dueSoonCount === 1 ? 'claim is' : 'claims are'} due within 7 days`}>
          <Text>{`${view.totals.dueSoon} is still at stake on them. They are at the top of the list.`}</Text>
        </SectionMessage>
      )}
      {view && view.claims.length > 0 && (
        <Inline space="space.400" alignBlock="center">
          <Amount label="Held back" value={view.totals.heldBack} />
          <Amount label="Fight" value={view.totals.fight} />
          <Amount label="Accept" value={view.totals.accept} />
          <Amount label="Waiting for proof" value={view.totals.unresolved} />
          <Amount label="Won back" value={view.totals.wonBack} />
          {view.chart.length > 0 && (
            <DonutChart
              data={view.chart}
              colorAccessor="part"
              labelAccessor="part"
              valueAccessor="dollars"
              width={380}
              height={240}
              colorPalette={CHART_COLOURS}
              hideMenu
            />
          )}
        </Inline>
      )}

      {view && view.claims.length === 0 && claimsTable}
      {view && view.claims.length > 0 && (
        <Tabs id="views">
          <TabList>
            <Tab>Claims</Tab>
            <Tab>Why you lose money</Tab>
          </TabList>
          <TabPanel><Box xcss={FULL_WIDTH}>{claimsTable}</Box></TabPanel>
          <TabPanel>
            <Box xcss={FULL_WIDTH}><Patterns patterns={view.patterns} accepted={view.totals.accept} /></Box>
          </TabPanel>
        </Tabs>
      )}

      <ModalTransition>
        {adding && <NewClaim onSubmit={addClaim} onClose={() => setAdding(false)} />}
        {importing && <ImportReport spaceKey={view.spaceKey} onImport={importReport} onClose={() => setImporting(false)} />}
        {editingWindows && <DisputeWindows onClose={() => { setEditingWindows(false); run('getDashboard'); }} />}
        {confirming && (
          <Modal onClose={() => setConfirming(false)}>
            <ModalHeader><ModalTitle>Remove sample data?</ModalTitle></ModalHeader>
            <ModalBody>
              <Text>This permanently deletes the sample tickets ShortPaid created in this space. Your own tickets stay.</Text>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirming(false)}>Cancel</Button>
              <Button appearance="danger" onClick={() => { setConfirming(false); run('removeSample'); }}>Remove</Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><Dashboard /></React.StrictMode>);
