import React, { useState } from 'react';
import {
  Button, Heading, HelperMessage, Inline, Label, LoadingButton, Lozenge, SectionMessage, Stack, Text, TextArea,
  Textfield, User,
} from '@forge/react';

const LOOK = {
  ready: ['Ready to review', 'new'], approved: ['Approved', 'success'], rejected: ['Sent back', 'moved'],
};

export const LetterLozenge = ({ status }) => <Lozenge appearance={LOOK[status][1]}>{LOOK[status][0]}</Lozenge>;

/** The dispute letter. A person always reads it and approves it or sends it back. */
export const Letter = ({ letter, isClosed, busy, run, problem }) => {
  const [text, setText] = useState(letter.text);
  const [reason, setReason] = useState();
  const approved = letter.status === 'approved';
  const decide = (name, extra) => run(name, { basis: letter.basis, text, ...extra });

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Heading as="h4">Dispute letter</Heading>
        <LetterLozenge status={letter.status} />
      </Inline>
      {letter.outdated && (
        <SectionMessage appearance="warning">
          <Text>The answer changed after this letter was approved. Please check the new letter below.</Text>
        </SectionMessage>
      )}
      {letter.by && (
        <Inline space="space.100" alignBlock="center">
          <Text>{`${approved ? 'Approved' : 'Sent back'} on ${letter.on} by`}</Text>
          <User accountId={letter.by} />
        </Inline>
      )}
      {letter.reason && <Text>{`Reason: ${letter.reason}`}</Text>}
      <Stack space="space.050">
        <Label labelFor="letter-text">{approved ? 'Approved letter' : 'Read it and change the wording if you need to'}</Label>
        <TextArea
          id="letter-text"
          minimumRows={12}
          defaultValue={letter.text} // Not `value`: redrawing while someone types fast loses letters.
          isReadOnly={approved}
          onChange={(e) => setText(e.target.value)}
        />
        <HelperMessage>
          {approved
            ? `${letter.by ? 'Also saved as a comment on this ticket.' : 'This sample letter was approved in advance.'} Copy it to the retailer. ShortPaid does not send it.`
            : 'Nothing is sent to the retailer. The amounts must match this claim.'}
        </HelperMessage>
      </Stack>
      {reason !== undefined && (
        <Stack space="space.050">
          <Label labelFor="letter-reason">What needs to change?</Label>
          <Textfield id="letter-reason" defaultValue="" onChange={(e) => setReason(e.target.value)} />
        </Stack>
      )}
      {problem}
      {approved && !isClosed && (
        <Inline>
          <LoadingButton isLoading={busy === 'reopenLetter'} isDisabled={Boolean(busy)} onClick={() => decide('reopenLetter')}>
            Change this letter
          </LoadingButton>
        </Inline>
      )}
      {!approved && reason === undefined && (
        <Inline space="space.100">
          <LoadingButton
            appearance="primary"
            isLoading={busy === 'approveLetter'}
            isDisabled={Boolean(busy) || !text.trim()}
            onClick={() => decide('approveLetter')}
          >
            Approve letter
          </LoadingButton>
          <Button isDisabled={Boolean(busy)} onClick={() => setReason('')}>Send back</Button>
        </Inline>
      )}
      {!approved && reason !== undefined && (
        <Inline space="space.100">
          <LoadingButton
            appearance="primary"
            isLoading={busy === 'rejectLetter'}
            isDisabled={Boolean(busy) || !reason.trim()}
            onClick={() => decide('rejectLetter', { reason })}
          >
            Send back
          </LoadingButton>
          <Button appearance="subtle" isDisabled={Boolean(busy)} onClick={() => setReason(undefined)}>Cancel</Button>
        </Inline>
      )}
    </Stack>
  );
};
