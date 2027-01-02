# Annual fees

For a fictional preview use `npm run local`. For a private preview, save the fee schedule as `private/Fees.csv` and run the following with a fresh Current export.

```sh
node preview-fees.mjs "/path/to/Current.csv"
```

Import the generated `private/Current.csv` using the local dashboard. The generator uses the Apps Script calculation locally and leaves the original CSV unchanged. Regenerate after editing the schedule. Both private files are ignored by Git.

## Sheet layout

The Fees tab stores static assumptions. The example below uses fictional names and rates.

```csv
Type,Provider or instrument ID,Annual rate,Minimum GBP,Maximum GBP,Profit share,Basis
Platform,Example Broker,0.20%,50,420,0%,Separate
Platform,Example Pension,0.41%,,,0.09%,All-in
Fund,EQ01,0.16%,,,,
```

Use one Platform row per exact provider name and one Fund row per instrument ID charged separately. Enter percentages with the percent sign. Use 0 for no minimum, leave an unlimited maximum blank and explicitly enter 0% for no offset. All-in replaces both charges. Missing or duplicate rates hide the total.

The sheet computes an effective platform rate per owner and provider across all invested holdings. The dashboard combines rows by platform and fund. It sums annual costs before rounding and divides by invested value for the weighted rate. The estimate assumes constant balances for a year and excludes trading costs, cash and pending relief. A discretionary offset affects estimated costs only.

## Later rollout

After syncing the backend with `npm run push`, run setupTracker to create the Fees tab. Paste the private schedule including the header into A1. Run recalculateTracker and verify columns S to V in Current. Then deploy the Cloudflare build, which reads Current!A:BP. Earlier exports still display balances without fee totals.
