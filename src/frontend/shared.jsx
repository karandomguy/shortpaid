import React from 'react';
import { Lozenge, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

/** Calls the backend and turns a reported problem into an error the screen can show. */
export const call = async (name, payload) => {
  const { data, error } = await invoke(name, payload);
  if (error) throw new Error(error);
  return data;
};

const VERDICT_LOOK = { fight: 'success', accept: 'default', split: 'inprogress', needs_proof: 'moved' };
const DEADLINE_LOOK = { passed: 'removed', urgent: 'moved', open: 'default', unknown: 'default', closed: 'default' };

export const VerdictLozenge = ({ claim }) => (
  <Lozenge appearance={VERDICT_LOOK[claim.verdict]} isBold>{claim.verdictLabel}</Lozenge>
);

export const DeadlineLozenge = ({ claim }) => (
  <Lozenge appearance={DEADLINE_LOOK[claim.deadline.status]}>{claim.deadline.text}</Lozenge>
);

export const Amount = ({ label, value }) => (
  <Stack space="space.0">
    <Text size="small" color="color.text.subtle">{label}</Text>
    <Text weight="bold">{value}</Text>
  </Stack>
);
