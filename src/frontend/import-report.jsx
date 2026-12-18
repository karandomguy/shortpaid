import React, { useState } from 'react';
import {
  Button, DynamicTable, FilePicker, HelperMessage, Inline, Label, LoadingButton, Lozenge, Modal, ModalBody, ModalFooter,
  ModalHeader, ModalTitle, SectionMessage, Stack, Text, TextArea,
} from '@forge/react';
import { call } from './shared';

const STATUS = { new: ['New', 'success'], exists: ['Already here', 'default'], problem: ['Problem', 'removed'] };
const COLUMNS = 'retailer, claim number, invoice number, sku, qty, amount';

/** Reads a file from the picker as text, whatever form the picker hands it over in. */
const fileText = (file) => {
  const data = String(file?.data ?? '');
  const base64 = data.includes('base64,') ? data.split('base64,')[1] : data;
  try {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return data; // Already plain text.
  }
};

/** Adds many claims at once from a deduction report, after showing what will happen to each one. */
export const ImportReport = ({ spaceKey, onImport, onClose }) => {
  const [text, setText] = useState('');
  const [round, setRound] = useState(0); // New boxes when the text is replaced, because the boxes own their text.
  const [plan, setPlan] = useState();
  const [busy, setBusy] = useState();
  const [error, setError] = useState();

  const replace = (value) => { setText(value); setPlan(undefined); setRound((r) => r + 1); };
  const run = async (name, work) => {
    setBusy(name);
    setError(undefined);
    try {
      await work();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <Modal onClose={onClose} width="x-large">
      <ModalHeader><ModalTitle>Import a deduction report</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <Text>Add many claims at once from the report your retailer's portal or your system exports. Nothing is added until you check it.</Text>
          <FilePicker
            label="Upload a CSV file"
            description="Or paste the rows below."
            onChange={(files) => { if (files?.length) replace(fileText(files[0])); }}
          />
          <Stack space="space.050">
            <Label labelFor="report-text">Report rows</Label>
            <TextArea
              key={round}
              id="report-text"
              minimumRows={8}
              defaultValue={text}
              placeholder={`${COLUMNS}\nQuillmart,QM-7401,INV-2003,DENIM-SLIM,8,440.00`}
              onChange={(e) => { setText(e.target.value); setPlan(undefined); }}
            />
            <HelperMessage>
              {`One row per product. Needed columns: ${COLUMNS}. Optional: reason, claimed price, date, dispute by, invoice qty, invoice price.`}
            </HelperMessage>
          </Stack>
          <Inline space="space.100">
            <LoadingButton
              isLoading={busy === 'sample'}
              isDisabled={Boolean(busy)}
              onClick={() => run('sample', async () => replace((await call('sampleReport')).text))}
            >
              Fill in a sample report
            </LoadingButton>
            <LoadingButton
              appearance={plan ? 'default' : 'primary'}
              isLoading={busy === 'check'}
              isDisabled={Boolean(busy) || !text.trim()}
              onClick={() => run('check', async () => setPlan(await call('previewImport', { spaceKey, text })))}
            >
              Check report
            </LoadingButton>
          </Inline>
          {plan?.problems.length > 0 && (
            <SectionMessage appearance="error"><Text>{plan.problems.join(' ')}</Text></SectionMessage>
          )}
          {plan?.items.length > 0 && (
            <DynamicTable
              head={{ cells: ['Claim', 'Retailer', 'Held back', 'Deadline', 'What happens', ''].map((c, i) => ({ key: String(i), content: c })) }}
              rows={plan.items.map((item, i) => ({
                key: String(i),
                cells: [
                  item.claimNo, item.retailer, item.heldBack, item.deadline,
                  <Lozenge appearance={STATUS[item.status][1]}>{STATUS[item.status][0]}</Lozenge>,
                  item.note,
                ].map((content, j) => ({ key: `${i}-${j}`, content })),
              }))}
            />
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        {error && <Text color="color.text.danger">{error}</Text>}
        <Button appearance="subtle" isDisabled={Boolean(busy)} onClick={onClose}>Cancel</Button>
        <LoadingButton
          appearance="primary"
          isLoading={busy === 'import'}
          isDisabled={Boolean(busy) || !plan?.newCount}
          onClick={() => run('import', () => onImport(text))}
        >
          {plan?.newCount ? `Add ${plan.newCount} ${plan.newCount === 1 ? 'claim' : 'claims'}` : 'Add claims'}
        </LoadingButton>
      </ModalFooter>
    </Modal>
  );
};
