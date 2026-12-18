import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, DynamicTable, Heading, Inline, Link, List, ListItem, LoadingButton, SectionMessage,
  Spinner, Stack, Strong, Text,
} from '@forge/react';
import { view as page } from '@forge/bridge';
import { Letter } from './letter';
import { ProofForm } from './proof-form';
import { Result } from './result';
import { Amount, DeadlineLozenge, VerdictLozenge, call } from './shared';

/** Stops product codes such as TEE-CLASSIC from breaking across two lines. */
const unbroken = (text) => text.replace(/-/g, '‑');

const Answer = ({ claim }) => (
  <Stack space="space.200">
    <Stack space="space.100">
      <Heading as="h3">{claim.headline}</Heading>
      <Inline space="space.100">
        <VerdictLozenge claim={claim} />
        <DeadlineLozenge claim={claim} />
      </Inline>
      <Text>{`${claim.retailer}, claim ${claim.claimNo}, invoice ${claim.invoiceNo}`}</Text>
      {claim.nextStep.kind !== 'done' && (
        <Text>
          <Strong>Next step: </Strong>
          {claim.nextStep.text}
        </Text>
      )}
    </Stack>
    <Inline space="space.400">
      <Amount label="Held back" value={claim.heldBack} />
      <Amount label="Fight" value={claim.fight} />
      <Amount label="Accept" value={claim.accept} />
      {claim.hasUnresolved && <Amount label="Waiting for proof" value={claim.unresolved} />}
      {claim.wonBack && <Amount label="Won back" value={claim.wonBack} />}
    </Inline>
  </Stack>
);

const Lines = ({ claim }) => {
  const columns = [
    ['Product', 20, (l) => unbroken(l.sku)],
    ['Fight', 8, (l) => l.fightQty],
    ['Accept', 8, (l) => l.acceptQty],
    ...(claim.lines.some((l) => l.unresolvedQty > 0) ? [['Waiting', 9, (l) => l.unresolvedQty]] : []),
    ['Why', 37, (l) => l.reason],
    ['Based on', 18, (l) => l.sources.map(unbroken).join(', ')],
  ];
  return (
    <DynamicTable
      head={{ cells: columns.map(([name, width]) => ({ key: name, content: name, width })) }}
      rows={claim.lines.map((l) => ({
        key: l.sku,
        cells: columns.map(([name, , read]) => ({ key: `${l.sku}-${name}`, content: String(read(l)) })),
      }))}
    />
  );
};

const MissingProof = ({ request, claim, busy, run }) => {
  const [adding, setAdding] = useState(false);
  return (
    <SectionMessage title="Proof needed" appearance="warning">
      <Stack space="space.150">
        <Text>{`${request.need} (from ${request.team})`}</Text>
        {request.requestedIn && (
          <Text>Requested in <Link href={`/browse/${request.requestedIn}`}>{request.requestedIn}</Link></Text>
        )}
        {adding ? (
          <ProofForm
            doc={request.doc}
            claim={claim}
            busy={busy === 'addProof'}
            onSubmit={(proof) => run('addProof', proof)}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <Inline space="space.100">
            {!request.requestedIn && (
              <LoadingButton
                appearance="primary"
                isLoading={busy === 'requestProof'}
                isDisabled={Boolean(busy)}
                onClick={() => run('requestProof', { doc: request.doc, need: request.need })}
              >
                {`Ask ${request.team}`}
              </LoadingButton>
            )}
            {request.doc !== 'other' && (
              <Button isDisabled={Boolean(busy)} onClick={() => setAdding(true)}>Add it myself</Button>
            )}
          </Inline>
        )}
      </Stack>
    </SectionMessage>
  );
};

const ProofTask = ({ proof, claim, busy, run }) => (
  <Stack space="space.200">
    <Text>
      {proof.done ? 'All done. ' : `${proof.need}. `}
      This is for claim <Link href={`/browse/${proof.claimKey}`}>{proof.claimKey}</Link>.
    </Text>
    {proof.done && (
      <SectionMessage title="Proof received" appearance="success">
        <Text>{`The claim now says: ${claim.headline}.`}</Text>
      </SectionMessage>
    )}
    {!proof.done && proof.doc === 'other' && (
      <Text>{`Please sort this out with the retailer and reply on ${proof.claimKey}.`}</Text>
    )}
    {!proof.done && proof.doc !== 'other' && (
      <ProofForm doc={proof.doc} claim={claim} busy={busy === 'addProof'} onSubmit={(p) => run('addProof', p)} />
    )}
  </Stack>
);

const Panel = () => {
  const [view, setView] = useState();
  const [error, setError] = useState();
  const [busy, setBusy] = useState('getPanel');

  const run = async (name, payload) => {
    setBusy(name);
    setError(undefined);
    try {
      setView(await call(name, payload));
      // Shows new links and statuses in the rest of the ticket. Not worth an error if it fails.
      if (name !== 'getPanel') page.refresh().catch(() => {});
    } catch (e) {
      setError({ message: e.message, at: name.endsWith('Letter') ? 'letter' : name.endsWith('Result') ? 'result' : 'top' });
    } finally {
      setBusy(undefined);
    }
  };
  useEffect(() => { run('getPanel'); }, []);

  const problem = error && <SectionMessage appearance="error"><Text>{error.message}</Text></SectionMessage>;
  if (view === undefined) return problem || <Spinner label="Checking this claim" />;
  if (view === null) {
    return <Text>This ticket is not a retailer claim. Open ShortPaid in this space to load the sample claims.</Text>;
  }

  const { claim, proof } = view;
  if (proof) return <Stack space="space.200">{problem}<ProofTask proof={proof} claim={claim} busy={busy} run={run} /></Stack>;

  return (
    <Stack space="space.200">
      <Answer claim={claim} />
      {error?.at === 'top' && problem}
      {claim.proofRequests.map((r) => (
        <MissingProof key={r.doc + r.need} request={r} claim={claim} busy={busy} run={run} />
      ))}
      {claim.lines.length > 0 && <Lines claim={claim} />}
      {claim.letter && (
        <Letter
          key={`${claim.letter.basis}-${claim.letter.status}`}
          letter={claim.letter}
          isClosed={Boolean(claim.wonBack)}
          busy={busy}
          run={run}
          problem={error?.at === 'letter' && problem}
        />
      )}
      {claim.result && (
        <Result
          key={claim.result.status}
          result={claim.result}
          retailer={claim.retailer}
          busy={busy}
          run={run}
          problem={error?.at === 'result' && problem}
        />
      )}
      {claim.history.length > 0 && (
        <Stack space="space.050">
          <Heading as="h4">What changed</Heading>
          <List type="unordered">
            {claim.history.map((h, i) => <ListItem key={`${h.on}-${i}`}>{`${h.on}: ${h.text}`}</ListItem>)}
          </List>
        </Stack>
      )}
      <Inline>
        <LoadingButton appearance="subtle" isLoading={busy === 'getPanel'} isDisabled={Boolean(busy)} onClick={() => run('getPanel')}>
          Recheck
        </LoadingButton>
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><Panel /></React.StrictMode>);
