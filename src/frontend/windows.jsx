import React, { useEffect, useState } from 'react';
import {
  Box, Button, HelperMessage, Inline, Label, LoadingButton, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  Spinner, Stack, Text, Textfield, xcss,
} from '@forge/react';

const NAME = xcss({ width: '200px' });
import { call } from './shared';

/** How many days each retailer allows for a dispute. ShortPaid never guesses these: the user types them in. */
export const DisputeWindows = ({ onClose }) => {
  const [rows, setRows] = useState();
  const [added, setAdded] = useState({ retailer: '', days: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState();

  useEffect(() => {
    call('getWindows').then(({ windows }) => setRows(windows.map((w) => ({ ...w, days: String(w.days) }))))
      .catch((e) => setError(e.message));
  }, []);

  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await call('saveWindows', { windows: [...rows, added] });
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose}>
      <ModalHeader><ModalTitle>Dispute windows</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <Text>How many days each retailer gives you to dispute a claim, counted from the day the money was held back. Claims without a deadline get one from here. Leave a box empty for no window.</Text>
          {!rows && !error && <Spinner label="Loading" />}
          {rows?.map((row, i) => (
            <Inline key={row.retailer} space="space.200" alignBlock="center">
              <Box xcss={NAME}><Label labelFor={`days-${i}`}>{row.retailer}</Label></Box>
              <Textfield
                id={`days-${i}`}
                width={80}
                defaultValue={row.days}
                onChange={(e) => setRows((old) => old.map((r, j) => (j === i ? { ...r, days: e.target.value } : r)))}
              />
              <Text>days</Text>
            </Inline>
          ))}
          {rows && (
            <Stack space="space.050">
              <Label labelFor="new-retailer">Add a retailer</Label>
              <Inline space="space.200" alignBlock="center">
                <Textfield id="new-retailer" placeholder="Retailer" onChange={(e) => setAdded((a) => ({ ...a, retailer: e.target.value }))} />
                <Textfield id="new-days" width={80} placeholder="30" onChange={(e) => setAdded((a) => ({ ...a, days: e.target.value }))} />
                <Text>days</Text>
              </Inline>
              <HelperMessage>Check the retailer's supplier agreement for the right number.</HelperMessage>
            </Stack>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        {error && <Text color="color.text.danger">{error}</Text>}
        <Button appearance="subtle" isDisabled={busy} onClick={onClose}>Cancel</Button>
        <LoadingButton appearance="primary" isLoading={busy} isDisabled={!rows} onClick={save}>Save</LoadingButton>
      </ModalFooter>
    </Modal>
  );
};
