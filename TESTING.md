# Local checks

Use Node.js 26 and npm. Local version managers and CI can read `.node-version`. Run `npm ci` for a clean installation, then `npm test`.
For a single suite use e.g. `node --test tests/portfolio.test.mjs`.

The tests run offline with fictional data. No Google login, Cloudflare credentials,
live price requests or spreadsheet exports are required. The Apps Script harness
loads only named source files and fixes the simulated current day to 29 February 2024.

- `tests/portfolio.test.mjs` follows values from dated holdings, prices and balances through Current and CSV to the dashboard totals.
- `tests/schedule.test.mjs` checks trigger installation, stored timestamps, UK clock changes and overdue warnings.
- `tests/prices.test.mjs` checks exchange and pension quotes, units and date selection.
- `fees.test.mjs` checks annual charges, minimums, caps, offsets and weighting.
- `worker/access.test.mjs` uses temporary keys and simulated network responses to check access and the Sheets range.

GitHub Actions runs the same command on pushes, pull requests and manual runs.
It then runs `npm run build`, `npm run build:cf` and `npm run build:gas`.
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
