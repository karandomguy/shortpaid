import React from 'react';
import {
  DynamicTable, Heading, HorizontalBarChart, HorizontalStackBarChart, Stack, Text,
} from '@forge/react';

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
      {patterns.losses.length > 0 && (
        <HorizontalBarChart
          data={patterns.losses.map((l) => ({ product: l.product, dollars: l.lostDollars }))}
          xAccessor="product"
          yAccessor="dollars"
          title="Money lost by product ($)"
          height={Math.max(160, 48 * patterns.losses.length)}
          hideMenu
        />
      )}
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
      {patterns.retailers.length > 0 && (
        <HorizontalStackBarChart
          data={patterns.retailers.flatMap((r) => [
            { retailer: r.retailer, part: 'Wrongly held back', dollars: r.wrongDollars },
            { retailer: r.retailer, part: 'Rightly held back', dollars: r.validDollars },
          ])}
          xAccessor="retailer"
          yAccessor="dollars"
          colorAccessor="part"
          colorPalette={[{ key: 'Wrongly held back', value: '#1D7AFC' }, { key: 'Rightly held back', value: '#8590A2' }]}
          title="Wrong and right deductions by retailer ($)"
          height={Math.max(140, 60 * patterns.retailers.length)}
          hideMenu
        />
      )}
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
