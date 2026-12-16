import React, { useState } from 'react';
import {
  Button, Checkbox, HelperMessage, Inline, Label, LoadingButton, Stack, TextArea, Textfield,
} from '@forge/react';

const NAMES = { receipt: 'Delivery receipt', order: 'Order', invoice: 'Invoice' };

/** Lets someone paste a missing document. */
export const ProofForm = ({ doc, claim, busy, onSubmit, onCancel }) => {
  const [form, setForm] = useState({ ref: '', signed: false, text: '' });
  // The boxes own their text, because redrawing them while someone types fast loses letters.
  // Filling in the sample swaps in new boxes instead.
  const [start, setStart] = useState({ ref: '', text: '', round: 0 });
  const set = (change) => setForm((old) => ({ ...old, ...change }));
  const sample = claim.sampleProof?.doc === doc ? claim.sampleProof : undefined;
  const example = doc === 'receipt'
    ? `sku,received\n${claim.products[0]},100`
    : `sku,qty,unit price\n${claim.products[0]},100,40.00`;

  return (
    <Stack space="space.150">
      <Stack space="space.050">
        <Label labelFor="proof-ref">{`${NAMES[doc]} number`}</Label>
        <Textfield key={`ref-${start.round}`} id="proof-ref" defaultValue={start.ref} onChange={(e) => set({ ref: e.target.value })} />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="proof-text">Paste the rows from your spreadsheet or CSV file</Label>
        <TextArea key={`text-${start.round}`} id="proof-text" defaultValue={start.text} placeholder={example} onChange={(e) => set({ text: e.target.value })} />
        <HelperMessage>
          {doc === 'receipt' ? 'Include the header row: sku, received' : 'Include the header row: sku, qty, unit price'}
        </HelperMessage>
      </Stack>
      {doc === 'receipt' && (
        <Stack space="space.050">
          <Checkbox
            label="The retailer signed this receipt"
            isChecked={form.signed}
            onChange={(e) => set({ signed: e.target.checked })}
          />
          <HelperMessage>Only a signed receipt can settle a claim.</HelperMessage>
        </Stack>
      )}
      <Inline space="space.100">
        <LoadingButton
          appearance="primary"
          isLoading={busy}
          isDisabled={!form.ref.trim() || !form.text.trim()}
          onClick={() => onSubmit({ doc, ...form })}
        >
          Add proof
        </LoadingButton>
        {sample && (
          <Button
            isDisabled={busy}
            onClick={() => {
              setForm({ ref: sample.ref, signed: sample.signed, text: sample.text });
              setStart({ ref: sample.ref, text: sample.text, round: start.round + 1 });
            }}
          >
            Fill in the sample
          </Button>
        )}
        {onCancel && <Button appearance="subtle" isDisabled={busy} onClick={onCancel}>Cancel</Button>}
      </Inline>
    </Stack>
  );
};
