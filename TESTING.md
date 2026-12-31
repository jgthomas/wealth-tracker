# Local checks

Use Node.js 26 and npm. Local version managers and CI can read `.node-version`. Run `npm ci` for a clean installation, then `npm test`.
For a single suite use e.g. `node --test tests/portfolio.test.mjs`.

The tests run offline with fictional data. No Google login, Cloudflare credentials,
live price requests or spreadsheet exports are required. The Apps Script harness
loads only named source files. The default test date is 29 February 2024.
Use `node --test --test-isolation=none` to see individual assertions when Node reports only file totals.
Fidelity calendar validation rejects impossible dates before they can roll into the next month.

- `tests/portfolio.test.mjs` follows values from dated holdings, prices and balances through Current and CSV to the dashboard totals.
- `tests/schedule.test.mjs` checks trigger installation, stored timestamps, UK clock changes and overdue warnings.
- `tests/prices.test.mjs` checks exchange, Fidelity and pension quotes, units and date selection.
- `tests/refresh.test.mjs` simulates provider HTTP responses and spreadsheet writes, then checks the £5,939 fictional portfolio through raw and formatted Current inputs. A second scenario advances the date across pension publication, withdrawal, confirmation, outage and recovery. Individual failures retain verified prices and leave unrelated quotes available. Missing first prices suppress affected totals. The tests also cover audit failures and expiry.
- `tests/quality.test.mjs` checks quarantine, approvals, freshness, owner filtering, crypto transport failures and safe setup.
- `tests/crypto.test.mjs` covers migration, quote freshness, redemption and multi-owner aggregation.
- `fees.test.mjs` checks annual charges, minimums, caps, offsets and weighting.
- `worker/access.test.mjs` uses temporary keys and simulated network responses to check access and the Sheets range.

GitHub Actions runs the same command on pushes, pull requests and manual runs.
It then runs `npm run build` and `npm run build:cf`.
These compile local assets only. The checks have read-only repository permissions and use simulated services. A separate job can publish Cloudflare on a push to main only after both checks pass and deployment is enabled. See [the activation guide](CLOUDFLARE.md#enable-github-deployment-when-ready).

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
