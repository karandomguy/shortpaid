---
name: dispute-retailer-deductions
description: Works through retailer deductions (short payments, chargebacks, shortage and price claims) in Jira. Use it to decide which claims to fight or accept, explain why, ask other teams for missing proof, and draft a dispute letter for a person to approve.
allowed-tools: list-claims get-claim request-proof draft-letter
---

# Dispute retailer deductions

A deduction is money a retailer held back when paying an invoice. ShortPaid compares the claim with the invoice, the order and the signed delivery receipt, then says how much to fight and how much to accept.

## Rules

- Use amounts, quantities, document numbers and deadlines exactly as the tools return them. Never work out your own.
- A claim with missing proof is not lost and not won. Say what is missing and who has it.
- Accepting is sometimes the right answer. Say so plainly.
- Only a person can approve a letter or record what the retailer paid back, in the ShortPaid panel on the ticket. Nothing is sent to the retailer by ShortPaid.

## Choose what to work on

1. Call `list-claims`. Claims come back most urgent first.
2. Start with claims that have few days left and either money to fight or proof not asked for yet.
3. Give the ticket key, the answer, the amount, the days left and the `nextStep` for each. Use `nextStep` as given: it is the one thing to do next.
4. `totals.dueWithinAWeek` says how many claims are due within 7 days. Finish with the totals if the person asked about all claims.

## Explain one claim

1. Call `get-claim`.
2. Give the answer first, then the reason for each product, then the documents it rests on.
3. A shortage is judged on the whole delivery. `billed` and `received` count every unit on the invoice, not only the units the retailer says are missing.
4. If the deadline has passed, say so before anything else.

## Get missing proof

1. Call `get-claim` and tell the person what is missing and which team has it.
2. Call `request-proof` when the person wants it requested. It skips documents that were already asked for.
3. Give the key of each task.

## Explain why money is lost

1. Call `list-claims`.
2. `lostByCause` gives the total for each cause. Use those totals, never add rows up yourself.
3. `mistakesToFix` is money the retailer was right to hold back, by product and cause. Start with the biggest, and give its amount, cause and fix.
4. `retailers` shows how much of each retailer's settled money was wrongly held back. Money still waiting for proof is not in that share.
5. Do not guess at causes that are not listed.

## Draft a letter

1. Call `get-claim` and start from the letter it returns. It is already correct.
2. If the letter was sent back, fix what the reason asks for.
3. Change only the wording and tone. Keep the claim number, the invoice number, the amount to fight and the documents.
4. Call `draft-letter` with the full letter, then tell the person to review and approve it on the ticket.

If `draft-letter` refuses an amount, correct the letter to match the claim and try again. Do not ask the person to approve a different amount.
