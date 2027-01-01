# Private dashboard on workers.dev

[View the architecture diagram and configuration guide](./architecture.html) (open locally in a browser). [Page 3](./architecture.html#settings) maps each setting to its admin console.

All approved viewers can see all dashboard data. Tabs only filter the display. Start with your own Google address. Cloudflare is the only production frontend. Apps Script runs the Sheets backend without a web app deployment. Use `npm run push` to sync backend changes to the linked project after checking for remote edits.

## Set up the gate first

1. [Create a Cloudflare account](https://dash.cloudflare.com/sign-up), select Workers Free and register a workers.dev subdomain in Workers & Pages. Set up Zero Trust Free and choose a team name.
2. From the project root run `npx wrangler login` and approve in your browser. Run `npm run deploy:cf`. The initial Worker denies requests without Access configuration. The address will be `https://wealth-tracker.<subdomain>.workers.dev`.
3. In Workers & Pages open wealth-tracker → Domains. Under the production URL, [enable Cloudflare Access](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/). Choose All traffic and the personal policy described below. Create that policy first if needed.
4. [Add Google as a Zero Trust identity provider](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/google/). Create a Google OAuth web client with origin `https://<team>.cloudflareaccess.com` and redirect URI `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback`. If the consent screen is in testing, add each approved Google account as a test user. Enter the client ID and secret in Cloudflare's Google provider settings and test the login.
5. Edit the generated application in Zero Trust → Access → Applications. Select only Google as the login method. Disable one-time PIN for this application. Replace default policies with one [Allow policy](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/) using **Include → Emails** for exact addresses and **Require → Login Methods → Google**. Remove bypass rules and other grants. Choose a short session duration on shared devices. Copy the application's audience (AUD) tag.

The policy enforces Google login. The Worker checks the signed Access token, issuer, audience, expiry and email on every request. Store each value privately using the prompts below.

```sh
npx wrangler secret put ACCESS_TEAM_DOMAIN
npx wrangler secret put ACCESS_AUD
npx wrangler secret put ALLOWED_EMAILS
```

Use the team hostname without https or a trailing slash, then the AUD tag, then comma-separated email addresses matching the policy. Test in a private window before connecting Sheets. Signed-out visitors should see Access, an unlisted Google account should be refused, and an approved login should load the dashboard with a data error until Sheets is configured.

## Connect the private spreadsheet

Enable Google Sheets API in Google Cloud. Create a dedicated service account without project roles. Share only the tracker spreadsheet with its email as Viewer. This grants read access to the whole workbook. The Worker requests only Current!A:BM. Keep link sharing restricted.

Before enabling Income, sync Apps Script and run `setupIncome()` in `Income.gs` once. Check the settings in Income A9:D9 and A12:B12 and the mirrored values in Current BH2:BM2. The full Income block occupies AX1:BM2. Keep these columns reserved for the dashboard. Update the years remaining manually as time passes.

Download a service account JSON key outside the repository. This is separate from the Google login OAuth client. Never paste keys into chat or bundle them into frontend code. Use the spreadsheet ID between /d/ and /edit in the sheet URL.

```sh
npx wrangler secret put SPREADSHEET_ID
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT < /private/path/key.json
```

Check the approved account against Current. In a separate private window verify that / and /api/portfolio both require login. To revoke a user, update both lists and revoke their Access session. Close open tabs on shared devices since already displayed information can remain visible until the next request.

Reload reads the saved sheet. Run price updates through Apps Script. Future frontend releases use `npm run deploy:cf`. Run `node --test worker/access.test.mjs` for simulated authentication tests. Local Wrangler requests without an Access token should return 403.

## Sheet updates

Run `installTrackerEditTrigger()` in `Edits.gs` once as the workbook owner. Complete edits in Accounts, Instruments, Owners, Holdings, Balances and Fees recalculate Current using stored prices. Cash edits update columns W to AB independently. The scheduled morning job also refreshes cash so future entries become active even if an investment feed fails. Run `refreshCash()` in `Cash.gs` to rebuild that block manually. Reload reads the latest saved snapshot.

Use the exact owner display name in Cash column C. Blank or Family entries appear only in the combined view. Display order has no effect on ownership. Enter optional monthly expenses in Cash H2. The same Current CSV works locally, including older exports without cash columns.

For the optional House tab, define `houseOwners_()` in the ignored `src/PrivateHouse.gs` file to return two distinct owner display names. Sync with `npm run push` and run `setupHouse()` once. Enter total net equity in House A2 and its effective date in D2. Current AM1:AM2 links the shared date. Rerun `setupHouse()` to add the date field to an existing sheet. Current Y1:AB1 links the amount and equal owners for the dashboard and CSV. Clearing A2 hides House.

## Daily prices and freshness

In the linked Apps Script editor, select Schedule.gs and run `installPriceSchedule` as the spreadsheet owner. Approve the trigger permission. Use this only for feeds you can poll automatically. Mark an instrument's Refresh field as Stored to skip external requests for it. Check Triggers for existing manual timers first. Running the installer twice leaves a working pair in place. Use `removePriceSchedule` to stop only the two managed timers.

| UK time every day | Apps Script handler | What it updates |
| --- | --- | --- |
| 06:00–07:00 | scheduledFullRefresh | Runs refreshTracker for all configured feeds |
| 18:00–19:00 | scheduledEtfRefresh | Runs refreshEtfs for eligible exchange closes |

The installer does not fetch prices. Run `refreshTracker()` in `Valuation.gs` once for an immediate update, or wait for the first timer. Check Apps Script → Executions for errors. The timers follow London time, including daylight saving changes. The schedule includes weekends, when the price date can legitimately remain unchanged.

Current row 1 stores successful full and ETF check times in F1 and H1, and schedule start in K1. A full check covers ETFs too. Recalculating saved prices preserves the times. Effective quote dates remain separate. The dashboard shows the most recent check on the loaded snapshot. It checks for missed updates at 07:15 and 19:15 UK time, independently, with a one-minute display interval. Reload the page to read a new snapshot. For local CSVs, export and import a fresh copy.

## Enable GitHub deployment when ready

1. Create a dedicated Cloudflare API token for Workers deployment scoped to the target account. Keep the existing Access and Google credentials in the Worker. The CI token can replace production code, so restrict who can push to main and review workflow changes.
2. In GitHub → Settings → Environments, create `production`. Restrict deployment branches to the branch `main`. Add environment **secret** `CLOUDFLARE_API_TOKEN` and environment **variable** `CLOUDFLARE_ACCOUNT_ID`.
3. Enable last. In Settings → Secrets and variables → Actions → Variables, add **repository variable** `CLOUDFLARE_DEPLOY_ENABLED` with value `true`. This must be available before the job enters the environment. Leave it absent or set it to `false` to disable deployments.
4. The next push to main runs the tests, builds and secret scan before deploying. Pull requests and manual workflow runs only validate. No Google credentials or Apps Script deployment are involved. Manual Cloudflare releases remain available through `npm run deploy:cf`.

The release checks the signed-out redirects for the homepage and portfolio API without following them. A failed post-deployment check fails the job after publication and does not roll back the Worker. Check the production route and Cloudflare Access policy immediately. If necessary, restore the prior version under Workers & Pages → wealth-tracker → Deployments.

## Price checks and audit history

1. Sync Apps Script before deploying the expanded Worker. Run `setupReliability()` in `Quality.gs` once. It checks and prepares Current AN:AW and RefreshLog without rewriting Prices or any holdings. The normal refreshes also initialise these areas when needed.
2. Run `refreshTracker()` in `Valuation.gs` and `refreshCrypto()` in `Crypto.gs` if configured. Inspect RefreshLog and test a Current CSV locally. The existing edit trigger and scheduled jobs are reused.
3. Deploy the Worker after the new columns exist. Reload still reads Current only. Older exports remain readable without detailed check metadata.

**RefreshLog** records one result per instrument per check, including unchanged quotes and failures. Market amounts are GBP. Redemption rows use base units per token. The log is appended in time order and automatically trims entries older than twelve months. Keep it in chronological order and use filter views for investigation. The Worker never requests this tab. A logging failure is recorded in the Apps Script execution log and does not discard good prices.

**Investment price movements** are compared with the last verified price for that instrument in either direction. A first valid price establishes the baseline. From 10% to below 25% the new value is used and flagged. At 25% or above it is quarantined. A later normal quote clears the quarantine. Cash, house, crypto market prices and redemption rates are exempt from movement warnings and quarantine. Crypto still checks for invalid, missing or stale quotes.

**Reviewing a genuine move** requires independent verification. In RefreshLog enter `APPROVE` in column L of the relevant quarantined row from the last 24 hours. The installed edit trigger in `Edits.gs` changes it to `Review queued`. The next qualifying large quote must come from the same source for the same instrument and baseline, within 1% of the reviewed candidate. Approval is single use and expires after 24 hours. Refresh normally or wait for the next scheduled run. Check the new log entry for `Approved`. Editing the log never directly writes a price.

**Current** carries the latest checks in AN:AO and pending edit messages in AP:AW. The dashboard flags prices older than two London weekdays (excluding weekends only), unchanged prices after seven weekdays and crypto older than 90 minutes. It distinguishes effective dates from last attempts, successes and changes. Manual cash and house valuations have no stale threshold. Feed warnings follow the selected owner. Pending edits apply to the affected section because incomplete rows can lack an owner. Correct the source row to clear its warning.

## Optional Crypto tab

Run `setupCrypto()` in `Crypto.gs` once after syncing Apps Script. It creates a hidden backup before converting the original two-asset sheet. It also installs an hourly refresh if missing. The existing tracker edit trigger handles Crypto edits. For a new workbook install it with `installTrackerEditTrigger()`.

Enter one row per owner and asset in Crypto. Fill A to D with the Owners display name, symbol, units and CoinGecko ID (the slug after `/coins/` in the coin URL). Use the same symbol and ID for an asset across owners. Leave E to J to the script. Clear A to D together to remove a holding. Complete edits reuse stored prices or fetch prices for new assets. Run `refreshCrypto()` to force an update. Current AC:AL supplies the single dashboard export. Check column H for missing quotes or stale data.

Set the Apps Script property `COINGECKO_DEMO_KEY` for authenticated quotes. The optional redemption card uses `cryptoConfig_()` in ignored `src/PrivateCrypto.gs`. Return `base` and `token` symbols, their ordered CoinGecko `ids`, and `rpc`, `contract`, `selector` for a public EVM read returning base units per token scaled by 10^18. This configuration is also needed to migrate the old pair. No wallet keys are used. Only market prices count towards GBP. Redemption illustrates a single pair before costs and subject to liquidity.
