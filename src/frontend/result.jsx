import React, { useState } from 'react';
import {
  Button, Heading, Inline, Label, LoadingButton, Lozenge, Stack, Text, Textfield, User,
} from '@forge/react';

const LOOK = { waiting: 'inprogress', won: 'success', part: 'moved', refused: 'removed' };

export const ResultLozenge = ({ result }) => (
  <Lozenge appearance={result.slow ? 'moved' : LOOK[result.status]} maxWidth="300px">{result.text}</Lozenge>
);

/** After the letter is approved, a person records what the retailer did. */
export const Result = ({ result, retailer, busy, run, problem }) => {
  const [amount, setAmount] = useState();
  const save = (outcome) => run('saveResult', { outcome, amount });
  const waiting = result.status === 'waiting';

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Heading as="h4">Result</Heading>
        <ResultLozenge result={result} />
      </Inline>
      {waiting && <Text>{`The letter asks for ${result.asked}. When ${retailer} replies, record what happened.`}</Text>}
      {!waiting && (
        <Inline space="space.100" alignBlock="center">
          <Text>{`Recorded on ${result.on}${result.by ? ' by' : ''}`}</Text>
          {result.by && <User accountId={result.by} />}
        </Inline>
      )}
      {waiting && amount !== undefined && (
        <Stack space="space.050">
          <Label labelFor="result-amount">How much did they pay back?</Label>
          <Textfield id="result-amount" defaultValue="" placeholder="250.00" onChange={(e) => setAmount(e.target.value)} />
        </Stack>
      )}
      {problem}
      {waiting && amount === undefined && (
        <Inline space="space.100">
          <LoadingButton appearance="primary" isLoading={busy === 'saveResult'} isDisabled={Boolean(busy)} onClick={() => save('full')}>
            {`Paid back ${result.asked}`}
          </LoadingButton>
          <Button isDisabled={Boolean(busy)} onClick={() => setAmount('')}>Paid part</Button>
          <Button isDisabled={Boolean(busy)} onClick={() => save('none')}>Refused</Button>
        </Inline>
      )}
      {waiting && amount !== undefined && (
        <Inline space="space.100">
          <LoadingButton
            appearance="primary"
            isLoading={busy === 'saveResult'}
            isDisabled={Boolean(busy) || !amount.trim()}
            onClick={() => save('part')}
          >
            Save
          </LoadingButton>
          <Button appearance="subtle" isDisabled={Boolean(busy)} onClick={() => setAmount(undefined)}>Cancel</Button>
        </Inline>
      )}
      {!waiting && (
        <Inline>
          <LoadingButton isLoading={busy === 'clearResult'} isDisabled={Boolean(busy)} onClick={() => run('clearResult')}>
            Change result
          </LoadingButton>
        </Inline>
      )}
    </Stack>
  );
};
