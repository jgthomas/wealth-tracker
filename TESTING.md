# Local checks

Use Node.js 26 and npm. Local version managers and CI can read `.node-version`. Run `npm ci` for a clean installation, then `npm test`.
For a single suite use e.g. `node --test tests/portfolio.test.mjs`.

The tests run offline with fictional data. No Google login, Cloudflare credentials,
live price requests or spreadsheet exports are required. The Apps Script harness
loads only named source files. The default test date is 29 February 2024.
Use `node --test --test-isolation=none` to see individual assertions when Node reports only file totals.
The Fidelity invalid-calendar-date case is an executable TODO. Node reports the known
assertion failure without blocking CI until strict date validation is implemented.

- `tests/portfolio.test.mjs` follows values from dated holdings, prices and balances through Current and CSV to the dashboard totals.
- `tests/schedule.test.mjs` checks trigger installation, stored timestamps, UK clock changes and overdue warnings.
- `tests/prices.test.mjs` checks exchange, Fidelity and pension quotes, units and date selection.
- `tests/refresh.test.mjs` simulates provider HTTP responses and spreadsheet writes, then checks the £5,939 fictional portfolio through raw and formatted Current inputs. A second scenario advances the date across pension publication, withdrawal, confirmation, outage and recovery. A full outage currently aborts the refresh. The stale label appears after a stored-price recalculation.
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
