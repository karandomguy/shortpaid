import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  DynamicTable, Heading, Inline, List, ListItem, SectionMessage, Spinner, Stack, Text,
} from '@forge/react';
import { Amount, DeadlineLozenge, VerdictLozenge, call } from './shared';

const Panel = () => {
  const [claim, setClaim] = useState();
  const [error, setError] = useState();

  useEffect(() => {
    call('getClaim').then(setClaim).catch((e) => setError(e.message));
  }, []);

  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (claim === undefined) return <Spinner label="Checking this claim" />;
  if (claim === null) {
    return <Text>This ticket is not a retailer claim. Open ShortPaid in this space to load the sample claims.</Text>;
  }

  return (
    <Stack space="space.200">
      <Stack space="space.100">
        <Heading as="h3">{claim.headline}</Heading>
        <Inline space="space.100">
          <VerdictLozenge claim={claim} />
          <DeadlineLozenge claim={claim} />
        </Inline>
        <Text>{`${claim.retailer}, claim ${claim.claimNo}, invoice ${claim.invoiceNo}`}</Text>
      </Stack>

      <Inline space="space.400">
        <Amount label="Held back" value={claim.heldBack} />
        <Amount label="Fight" value={claim.fight} />
        <Amount label="Accept" value={claim.accept} />
        <Amount label="Unresolved" value={claim.unresolved} />
      </Inline>

      {claim.proofRequests.length > 0 && (
        <SectionMessage title="Proof needed" appearance="warning">
          <List type="unordered">
            {claim.proofRequests.map((p) => (
              <ListItem key={p.team + p.need}>{`Ask ${p.team}: ${p.need}`}</ListItem>
            ))}
          </List>
        </SectionMessage>
      )}

      {claim.lines.length > 0 && (
        <DynamicTable
          head={{ cells: ['Product', 'Fight', 'Accept', 'Unresolved', 'Why', 'Based on'].map((c) => ({ key: c, content: c })) }}
          rows={claim.lines.map((l) => ({
            key: l.sku,
            cells: [l.sku, l.fightQty, l.acceptQty, l.unresolvedQty, l.reason, l.sources.join(', ')]
              .map((content, i) => ({ key: `${l.sku}-${i}`, content: String(content) })),
          }))}
        />
      )}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><Panel /></React.StrictMode>);
