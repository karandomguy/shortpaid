import React, { useState } from 'react';
import {
  Button, DatePicker, HelperMessage, Inline, Label, LoadingButton, Modal, ModalBody, ModalFooter, ModalHeader,
  ModalTitle, RadioGroup, Stack, Text, TextArea, Textfield,
} from '@forge/react';

const TYPES = [
  { value: 'shortage', name: 'type', label: 'Cases are missing' },
  { value: 'price', name: 'type', label: 'The price is wrong' },
];
const localDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};
const blank = () => ({
  type: 'shortage', retailer: '', claimNo: '', invoiceNo: '', heldBack: '', takenOn: localDay(), disputeBy: '',
  claimRows: '', invoiceRows: '',
});

// Invented details, so anyone can try the form. New numbers each time, because a claim can only be added once.
const example = (type) => {
  const n = 2000 + Math.floor(Math.random() * 7000);
  const shared = { type, claimNo: `NL-${n}`, invoiceNo: `INV-${n}`, retailer: 'Northlane Stores', takenOn: localDay(-3), disputeBy: localDay(10) };
  return type === 'shortage'
    ? { ...shared, heldBack: '250', claimRows: 'sku,qty\nHAT-WOOL,10', invoiceRows: 'sku,qty,unit price\nHAT-WOOL,200,25.00' }
    : { ...shared, heldBack: '300', claimRows: 'sku,qty,unit price\nHAT-WOOL,100,22.00', invoiceRows: 'sku,qty,unit price\nHAT-WOOL,100,25.00' };
};

const Field = ({ id, label, help, children }) => (
  <Stack space="space.050">
    <Label labelFor={id}>{label}</Label>
    {children}
    {help && <HelperMessage>{help}</HelperMessage>}
  </Stack>
);

/** Adds a claim of your own. */
export const NewClaim = ({ onSubmit, onClose }) => {
  const [form, setForm] = useState(blank);
  // The boxes own their text, because redrawing them while someone types fast loses letters.
  // The example swaps in new boxes instead.
  const [start, setStart] = useState({ values: form, round: 0 });
  const [error, setError] = useState();
  const [busy, setBusy] = useState(false);

  const set = (change) => setForm((old) => ({ ...old, ...change }));
  const box = (name) => ({
    id: name, defaultValue: start.values[name], onChange: (e) => set({ [name]: e.target.value }),
  });
  const day = (name) => ({
    id: name, defaultValue: start.values[name], onChange: (value) => set({ [name]: value ?? '' }),
  });
  const shortage = form.type === 'shortage';

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit(form); // On success the dashboard closes this form.
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} width="large">
      <ModalHeader><ModalTitle>New claim</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack key={start.round} space="space.200">
          <Inline>
            <Button
              isDisabled={busy}
              onClick={() => {
                const values = example(form.type);
                setForm(values);
                setError(undefined);
                setStart({ values, round: start.round + 1 });
              }}
            >
              Fill in an example
            </Button>
          </Inline>
          <Field id="type" label="What does the retailer say?">
            <RadioGroup name="type" options={TYPES} defaultValue={start.values.type} onChange={(e) => set({ type: e.target.value })} />
          </Field>
          <Field id="retailer" label="Retailer"><Textfield {...box('retailer')} /></Field>
          <Field id="claimNo" label="Retailer's claim number"><Textfield {...box('claimNo')} /></Field>
          <Field id="invoiceNo" label="Your invoice number"><Textfield {...box('invoiceNo')} /></Field>
          <Field id="heldBack" label="Amount held back, in dollars"><Textfield {...box('heldBack')} placeholder="800.00" /></Field>
          <Field id="takenOn" label="Day the money was held back"><DatePicker {...day('takenOn')} /></Field>
          <Field id="disputeBy" label="Last day to dispute" help="If you leave this empty, ShortPaid uses the retailer's dispute window, if you have set one. It never guesses.">
            <DatePicker {...day('disputeBy')} />
          </Field>
          <Field
            id="claimRows"
            label="What the retailer claims"
            help={shortage
              ? 'Paste rows with a header: sku, qty. The quantity is the cases they say never arrived.'
              : 'Paste rows with a header: sku, qty, unit price. The price is the one they say you agreed.'}
          >
            <TextArea {...box('claimRows')} placeholder={shortage ? 'sku,qty\nHAT-WOOL,10' : 'sku,qty,unit price\nHAT-WOOL,100,22.00'} />
          </Field>
          <Field
            id="invoiceRows"
            label="Your invoice (optional)"
            help="Paste rows with a header: sku, qty, unit price. If you leave this empty, ShortPaid asks finance for it."
          >
            <TextArea {...box('invoiceRows')} placeholder={'sku,qty,unit price\nHAT-WOOL,200,25.00'} />
          </Field>
        </Stack>
      </ModalBody>
      <ModalFooter>
        {/* Beside the button, because the form scrolls and an error inside it can be out of sight. */}
        {error && <Text color="color.text.danger">{error}</Text>}
        <Button appearance="subtle" isDisabled={busy} onClick={onClose}>Cancel</Button>
        <LoadingButton appearance="primary" isLoading={busy} onClick={submit}>Add claim</LoadingButton>
      </ModalFooter>
    </Modal>
  );
};
