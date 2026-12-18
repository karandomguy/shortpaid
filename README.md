<img src="static/icons/shortpaid.svg" width="72" alt="">

# ShortPaid

**ShortPaid tells a supplier whether to fight a retailer's short payment, and proves why.** It is a Jira app built on Atlassian Forge.

Big retailers often pay a supplier less than the invoice and give a reason, such as "20 cases never arrived". This is called a deduction. Many are valid and some are not, and the supplier has to prove which before a deadline. The proof usually sits with other teams.

ShortPaid compares each claim with the invoice, the order and the signed delivery receipt, line by line. It then says how much to fight, how much to accept and what is still missing.

![A claim where the answer is to fight 12 cases and accept 8](docs/claim.png)

## What it does

- **Imports a deduction report.** Paste or upload the report from a retailer's portal. ShortPaid previews every claim, skips the ones already in Jira and adds up to 50 at once. Missing deadlines come from each retailer's dispute window, which the user sets.
- **Answers each claim line by line**, with the reason and the documents it rests on.
- **Says what to do next** on every claim, and puts claims due within a week at the top.
- **Chases missing proof.** It creates a linked task for the team that has the document. The answer updates when the document arrives.
- **Drafts the dispute letter.** A person edits it, approves it or sends it back. An amount that is not in the claim is refused.
- **Tracks the result.** Once the retailer replies, a person records what was paid back. The dashboard shows the total won back and how long each letter has waited.
- **Shows why you lose money.** With charts, it groups the claims the retailer was right about by product and cause, with what to fix. It also shows how often each retailer is wrong.
- **Watches the deadlines.** Once a day, it comments on claims within 3 days of their deadline that still need work.
- **Ranks every claim** by days left, then by money.
- **Works in chat.** A Rovo agent lists and explains claims, asks for proof and drafts letters. Other AI apps can use the same four actions through Atlassian MCP, once a site admin allows it.

![The dashboard: claims due this week, where the money is, and the next step on every claim](docs/dashboard.png)

![Importing a deduction report: every claim is checked before anything is added](docs/import.png)

![Why you lose money: the mistakes to fix and how often each retailer is wrong](docs/patterns.png)

## Rules it never breaks

- **AI never decides the money.** Plain code does all the maths. AI only explains and drafts.
- **Every cent is accounted for** as fight, accept or waiting for proof.
- **A person approves every letter and records every result.** The agent cannot do either, and nothing is sent to the retailer.
- **An approval lapses if the answer changes**, for example when new proof arrives.
- **It acts as the person using it**, so it can only see and change what Jira already allows them to.

## How it is built

```mermaid
flowchart LR
  P[Claim panel] --> S
  D[Dashboard] --> S
  R[Rovo agent] --> S
  T[Daily check] --> S
  M[MCP tools] --> S
  S[Claim service] --> E[Decision engine]
  S --> J[(Jira tickets)]
```

| Folder | What is in it |
| --- | --- |
| `src/engine` | The rules: fight, accept or ask for proof. Pure TypeScript with no Forge, network or AI |
| `src/service` | Claims, letters, results, loss patterns, report import, the daily check, document reading and every call to Jira |
| `src/agent` | The four actions for the Rovo agent and MCP |
| `src/resolvers` | Connects the screens to the service |
| `src/frontend` | The claim panel, dashboard and forms, in Forge UI Kit |
| `skills` | The guide that teaches an AI agent how to handle deductions |

Claims are stored on their own Jira tickets. There is no separate server or database.

## Run it yourself

You need Node.js, the [Forge CLI](https://developer.atlassian.com/platform/forge/set-up-forge/) and a Jira Cloud site where you are an admin.

```sh
npm install
npm test                # no Atlassian account needed
npm run typecheck

forge register          # makes your own copy of the app
forge deploy
forge install
```

Then open Jira, go to **Apps > ShortPaid**, pick a space and click **Load sample data**. Use a software or business space, because service management spaces are not supported.

To try a claim of your own, click **New claim**, then **Fill in an example**.

## Limits

- It handles shortages, wrong prices and repeat claims. Other deduction types are not covered.
- Reports and documents are CSV files or rows pasted from a spreadsheet. It does not read PDFs or scans.
- Amounts are in US dollars.

## About

Built by [Karan Kumar Bhagat](https://github.com/karandomguy) for Atlassian's Codegeist 2026 hackathon. Every company, product and number in the sample data is invented.

[Privacy policy](https://karandomguy.github.io/shortpaid/privacy.html) · [Terms of service](https://karandomguy.github.io/shortpaid/terms.html)
