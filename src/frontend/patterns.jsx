import React from 'react';
import { DynamicTable, Heading, Stack, Text } from '@forge/react';

const Table = ({ columns, rows, empty }) => (
  <DynamicTable
    emptyView={empty}
    head={{ cells: columns.map(([name, width]) => ({ key: name, content: name, width })) }}
    rows={rows.map((row, i) => ({
      key: String(i),
      cells: columns.map(([name, , read]) => ({ key: `${i}-${name}`, content: String(read(row)) })),
    }))}
  />
);

/** Shows what to fix, so the same claim does not come back. */
export const Patterns = ({ patterns, accepted }) => (
  <Stack space="space.300">
    <Stack space="space.100">
      <Heading as="h3">Mistakes to fix</Heading>
      <Text>{`The retailers were right about ${accepted}. Fix these causes to stop the next claim.`}</Text>
      <Table
        empty="No accepted claims yet, so there is nothing to fix."
        rows={patterns.losses}
        columns={[
          ['Product', 18, (l) => l.product.replace(/-/g, '‑')],
          ['Cause', 20, (l) => l.cause],
          ['Lost', 10, (l) => l.lost],
          ['Cases', 8, (l) => l.cases],
          ['Claims', 14, (l) => (l.tickets.length > 2 ? l.tickets.length : l.tickets.join(', '))],
          ['What to do', 30, (l) => l.fix],
        ]}
      />
    </Stack>
    <Stack space="space.100">
      <Heading as="h3">Retailers</Heading>
      <Text>How often each retailer holds back money it should have paid. Money still waiting for proof is not counted in the share.</Text>
      <Table
        rows={patterns.retailers}
        columns={[
          ['Retailer', 22, (r) => r.retailer],
          ['Claims', 10, (r) => r.claims],
          ['Held back', 14, (r) => r.heldBack],
          ['Wrongly held back', 16, (r) => r.wrong],
          ['Share that was wrong', 18, (r) => r.wrongShare],
          ['Won back', 14, (r) => r.wonBack],
        ]}
      />
    </Stack>
  </Stack>
);
