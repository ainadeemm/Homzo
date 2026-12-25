# Homzo

Real estate verification for Bhubaneswar. This repository holds the data agents. The first one is the RERA agent.

## RERA agent

Give it project names or ORERA registration numbers. It opens the public ORERA site in a real browser, reads each project, and writes one Excel sheet:

- **Results**: one row per field, with the agent's value, a link to the source, a note, and a "Your check" column.
- **Summary**: one row per project, with accuracy worked out from your checks.

If a name matches more than one project, the agent does not guess. The Summary tab lists the registration numbers to choose from.

### Run it on GitHub (nothing to install)

1. Once: open **Settings > Secrets and variables > Actions > New repository secret**. Name it `ANTHROPIC_API_KEY` and paste the key there. Create the key at https://platform.claude.com/settings/keys.
2. Open **Actions > RERA agent > Run workflow**, type the projects, and press **Run workflow**.
3. When the run finishes, open it and download **RERA results** at the bottom of the page.

Anyone can see the runs and results of a public repository. Make the repository private to keep them to yourself.

### Run it on a computer

Needs Node.js 22 or newer.

```bash
npm install
npx playwright install chromium
cp .env.example .env        # then paste your Anthropic API key into .env
npm run rera -- "HN REGALIA, RP/19/2022/00841"
```

Without names, it reads `projects.txt`. Results go to the `output` folder, with the certificates it read.

Without a key the agent still runs, but fields that need a scanned certificate say "Not read yet".

### Rules it follows

- It checks the registration number of the page it opened before keeping anything.
- After an extension, ORERA's page keeps the old date. The agent uses the extension certificate, and never falls back to the old date if it could not read it.
- It looks for an occupancy certificate before calling a project late or expired.
- It counts a document only if ORERA's public page shows it.
- Bookings and progress come from the promoter, and the notes say so.
- It does not store phone numbers, emails or bank details in the Excel sheet. Downloaded certificates can contain them, so keep the `output` folder private.

### Code

| File | What it does |
|---|---|
| `src/portal.ts` | Opens ORERA, finds the project, collects its pages and PDFs |
| `src/parse.ts` | Decodes ORERA's answers |
| `src/certificates.ts` | Reads certificates with Claude Opus 5.6 (needs an account with standard 30-day data retention) |
| `src/fields.ts` | Works out each Homzo field, with status and delay rules |
| `src/excel.ts` | Writes the sheet |

`npm test` runs the tests and `npm run typecheck` checks the types. GitHub runs both on every push.
