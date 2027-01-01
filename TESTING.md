# Local checks

Use Node.js 26 and npm. Local version managers and CI can read `.node-version`. Run `npm ci` for a clean installation, then `npm test`.
For a single suite use e.g. `node --test tests/portfolio.test.mjs`.

The tests run offline with fictional data. No Google login, Cloudflare credentials,
live price requests or spreadsheet exports are required. The Apps Script harness
loads only named source files. The default test date is 29 February 2024.
Use `node --test --test-isolation=none` to see individual assertions when Node reports only file totals.
Fidelity calendar validation rejects impossible dates before they can roll into the next month.

- `tests/portfolio.test.mjs` follows values from dated holdings, prices and balances through Current and CSV to the dashboard totals.
- `tests/net-worth.test.mjs` checks owner totals, allocations, missing quotes, update times and generated portfolio reconciliation. Use `npm run mutate -- dashboard/net-worth.ts` for a focused local mutation run.
- `tests/schedule.test.mjs` checks trigger installation, stored timestamps, UK clock changes and overdue warnings.
- `tests/prices.test.mjs` checks exchange, Fidelity and pension quotes, units and date selection.
- `tests/refresh.test.mjs` simulates provider HTTP responses and spreadsheet writes, then checks the £5,939 fictional portfolio through raw and formatted Current inputs. A second scenario advances the date across pension publication, withdrawal, confirmation, outage and recovery. Individual failures retain verified prices and leave unrelated quotes available. Missing first prices suppress affected totals. The tests also cover audit failures and expiry.
- `tests/quality.test.mjs` checks quarantine, approvals, freshness, owner filtering, crypto transport failures and safe setup.
- `tests/crypto.test.mjs` covers migration, quote freshness, redemption and multi-owner aggregation.
- `fees.test.mjs` checks annual charges, minimums, caps, offsets and weighting.
- `worker/access.test.mjs` uses temporary keys and simulated network responses to check access and the Sheets range.

## Snapshot and visual baselines

`shared/current.ts` defines the Current sheet layout and the Worker read range.
The contract tests exercise the native Apps Script writers through the VM.
The cash and house test inspects formulas and supplies example evaluated values.
Run `npm run typecheck` to check the dashboard, Worker and shared contracts.
Keep the Apps Script files native and deploy them separately with clasp.

`tests/characterisation.test.mjs` compares both input paths to the pre-migration
results in `tests/fixtures/reference.json`. Only use the public sample for fixtures.

The local Linux Chromium run includes eight full-page screenshot comparisons.
Screenshots use the fictional sample, fixed time, light desktop and dark mobile.
CI runs functional checks only because font and browser builds affect rendering.
Inspect differences under `test-results/` before updating references. For an
intentional design change, build both targets and run
`npx playwright test visual --project=chromium --update-snapshots`.
Review the resulting images before committing them.

## Development loop

Run `npm test` during implementation. The fast-check properties use fixed seeds
and 950 generated examples per run. On failure, keep the seed and shrink path
from the output to reproduce the example. Add a focused regression test when
fixing a defect.

Run `npm run check` before pushing. It checks types, lints source, checks formatting, runs
the Node suite with coverage, builds both dashboards and exercises them in Chromium.
Secret scanning remains separate. No Google or Cloudflare access is needed.

- `npm run lint` checks the dashboard, Worker, public Apps Script and Node files.
  `npm run lint:fix` applies available fixes, so review its diff. Two existing
  findings are recorded in `eslint-suppressions.json` by file and rule. Remove
  entries as they are resolved. Avoid regenerating the baseline for new changes.
- `npm run format` applies Prettier to TypeScript, tests, tooling, configuration and the
  workflow. `npm run format:check` verifies these without writing files.
  Native Apps Script files and provider fixtures are outside the formatting scope.
- `npm run coverage` measures loaded dashboard calculation modules, the Worker
  and public Apps Script files. Each script has its own VM filename and shares
  a context with the others. Initial aggregate floors are 87% lines, 88% branches
  and 93% functions. The browser UI is tested separately.
- `npm run test:browser` tests the existing builds. Rebuild both after changes
  or use `npm run check`. Playwright starts two temporary loopback previews on
  ports 4281 and 4282. The Cloudflare build receives simulated API responses.
  Outside CI, local Chromium at `/usr/bin/chromium` is detected automatically.
  Set `CHROMIUM_PATH` for another executable or install the bundled browser with
  `npx playwright install chromium --only-shell`. Optional local engines can be
  installed with `npx playwright install firefox webkit` and run with
  `npx playwright test --project=firefox --project=webkit`.

## Local mutation testing

Run the full suite by default, or specify a module or line range for a focused check.

```sh
npm run mutate
npm run mutate -- src/CurrentFunds.gs:29-29
npm run mutate -- dashboard/fees.ts
```

Check line numbers after edits. Mutation testing is disabled in CI and runs independently of routine checks. Stryker copies allowlisted calculations and tests to a temporary directory,
using a JavaScript suffix for the Apps Script copies. Single targets use the Node test runner for each mutation.

The default run (also `npm run mutate -- all`) covers all allowlisted calculation modules. A local adapter
records coverage per test and reruns the relevant cases for each mutation.
It registers plain `test(name, callback)` cases in the temporary copies.
Keep callbacks independent of Node test hooks and context, and return or await
asynchronous assertions. Use a single target to cross-check results with Node.

Open `reports/mutation.html` or inspect `reports/mutation.json` after a run.
Inspect survivors for equivalent behaviour or missing assertions, improve tests
and repeat. The next run replaces the report.

## GitHub Actions

Pushes, pull requests and manual runs start three parallel jobs for secret
scanning, type checking/lint/format/Node coverage, and dashboard builds with Chromium tests.
They use read-only repository permissions. The existing production job waits
for all three and only publishes on enabled pushes to main.
See the [activation guide](CLOUDFLARE.md#enable-github-deployment-when-ready).

## Secret scanning

The separate Secret scan job downloads Gitleaks 8.30.1 for Linux x64,
checks its SHA-256 digest and scans the fetched Git history with redaction.
It requires no API credentials. CI runs after a push, so check sensitive
changes locally before committing. With Gitleaks installed, use:

```sh
gitleaks git --redact --pre-commit --staged .
gitleaks git --redact --log-opts="--all" .
```

Keep private exports and credential files outside the repository. Ignore
patterns are a backstop for common filenames. Secret scanning cannot reliably
identify personal data, portfolio details or every credential.

## Financial validation

- Prices are checked on retrieval and when selected for valuation. Original and converted values must be positive. Source, currency and denomination must agree with Instruments. Automated statuses are MATCH, EARLIER_DATE_REVIEW_REQUIRED and FORWARD_DATED (opted-in instruments only). UNCONFIRMED_FORWARD is excluded. STORED is reserved for instruments configured with Stored refresh.
- GBP must match the original price. GBX is divided by 100 and checked within half the last place of the eight-decimal conversion, capped at 0.1% for very small prices. Comparisons also allow floating-point noise.
- Preserve unit and price precision through valuation. Sum fees before displaying pounds to two decimal places. Cash, pending relief and monthly expenses use whole pence. Fractional pennies in manual balances are rejected.
- The dashboard checks each holding against units multiplied by unit price. Raw Sheets values allow floating-point noise only. Current CSV exports can round each monetary value by half a penny and unit prices by half a millionth of a pound per unit (the sheet exports up to six decimal places).
- Current B1 covers investments and account balances, including pending relief. External cash, crypto and house are separate. The CSV reconciliation allowance is half a penny per rounded investment plus half a penny for the rounded summary. Legacy CSVs without a summary still get row checks. The Cloudflare path requires a complete summary.
- A failed validation leaves the last successfully loaded dashboard visible with an error. Zero-unit positions stay in the sheet and owner navigation but are excluded from active portfolio groups and counts.
