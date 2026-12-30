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

Enable Google Sheets API in Google Cloud. Create a dedicated service account without project roles. Share only the tracker spreadsheet with its email as Viewer. This grants read access to the whole workbook. The Worker requests only Current!A:AL. Keep link sharing restricted.

Download a service account JSON key outside the repository. This is separate from the Google login OAuth client. Never paste keys into chat or bundle them into frontend code. Use the spreadsheet ID between /d/ and /edit in the sheet URL.

```sh
npx wrangler secret put SPREADSHEET_ID
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT < /private/path/key.json
```

Check the approved account against Current. In a separate private window verify that / and /api/portfolio both require login. To revoke a user, update both lists and revoke their Access session. Close open tabs on shared devices since already displayed information can remain visible until the next request.

Reload reads the saved sheet. Run price updates through Apps Script. Future frontend releases use `npm run deploy:cf`. Run `node --test worker/access.test.mjs` for simulated authentication tests. Local Wrangler requests without an Access token should return 403.

## Sheet updates

Run `installTrackerEditTrigger()` once as the workbook owner. Complete edits in Owners, Holdings, Balances and Fees recalculate Current using stored prices. Cash edits update columns W to AB independently. Run `refreshCash()` to rebuild that block manually. Reload reads the latest saved snapshot.

Use the exact owner display name in Cash column C. Blank or Family entries appear only in the combined view. Display order has no effect on ownership. Enter optional monthly expenses in Cash H2. The same Current CSV works locally, including older exports without cash columns.

For the optional House tab, define `houseOwners_()` in the ignored `src/PrivateHouse.gs` file to return two distinct owner display names. Sync with `npm run push` and run `setupHouse()` once. Enter total net equity in House A2. Current Y1:AB1 links the amount and equal owners for the dashboard and CSV. Clearing A2 hides House.

## Daily prices and freshness

In the linked Apps Script editor, select Schedule.gs and run `installPriceSchedule` as the spreadsheet owner. Approve the trigger permission. Use this only for feeds you can poll automatically. Mark an instrument's Refresh field as Stored to skip external requests for it. Check Triggers for existing manual timers first. Running the installer twice leaves a working pair in place. Use `removePriceSchedule` to stop only the two managed timers.

| UK time every day | Apps Script handler | What it updates |
| --- | --- | --- |
| 06:00–07:00 | scheduledFullRefresh | Runs refreshTracker for all configured feeds |
| 18:00–19:00 | scheduledEtfRefresh | Runs refreshEtfs for eligible exchange closes |

The installer does not fetch prices. Run `refreshTracker` once for an immediate update, or wait for the first timer. Check Apps Script → Executions for errors. The timers follow London time, including daylight saving changes. The schedule includes weekends, when the price date can legitimately remain unchanged.

Current row 1 stores successful full and ETF check times in F1 and H1, and schedule start in K1. A full check covers ETFs too. Recalculating saved prices preserves the times. Effective quote dates remain separate. The dashboard shows the most recent check on the loaded snapshot. It checks for missed updates at 07:15 and 19:15 UK time, independently, with a one-minute display interval. Reload the page to read a new snapshot. For local CSVs, export and import a fresh copy.

## Enable GitHub deployment when ready

1. Create a dedicated Cloudflare API token for Workers deployment scoped to the target account. Keep the existing Access and Google credentials in the Worker. The CI token can replace production code, so restrict who can push to main and review workflow changes.
2. In GitHub → Settings → Environments, create `production`. Restrict deployment branches to the branch `main`. Add environment **secret** `CLOUDFLARE_API_TOKEN` and environment **variable** `CLOUDFLARE_ACCOUNT_ID`.
3. Enable last. In Settings → Secrets and variables → Actions → Variables, add **repository variable** `CLOUDFLARE_DEPLOY_ENABLED` with value `true`. This must be available before the job enters the environment. Leave it absent or set it to `false` to disable deployments.
4. The next push to main runs the tests, builds and secret scan before deploying. Pull requests and manual workflow runs only validate. No Google credentials or Apps Script deployment are involved. Manual Cloudflare releases remain available through `npm run deploy:cf`.

The release checks the signed-out redirects for the homepage and portfolio API without following them. A failed post-deployment check fails the job after publication and does not roll back the Worker. Check the production route and Cloudflare Access policy immediately. If necessary, restore the prior version under Workers & Pages → wealth-tracker → Deployments.

### Optional Crypto tab

Define `cryptoConfig_()` in ignored `src/PrivateCrypto.gs`. Return an object with an existing display name in `owner`, symbols in `base` and `token`, and two ordered CoinGecko IDs in `ids`. Set `rpc`, `contract` and `selector` for a public EVM read returning base units per token scaled by 10^18. Never supply wallet keys. A CoinGecko Demo key can be stored as the Apps Script property `COINGECKO_DEMO_KEY`.

Run `setupCrypto()` once. A successful first refresh installs an hourly trigger. Enter both quantities in Crypto C2 and E2, using zero for an empty holding. A2 selects the owner. Current AC1:AL2 links these cells and the latest prices. Run `refreshCrypto()` for a manual price check. A failed request retains the previous quotes. The dashboard uses market prices for GBP and the contract rate only for the redemption illustration, before costs and subject to available liquidity.
