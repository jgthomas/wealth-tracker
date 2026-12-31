import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Papa from "papaparse";
import {
  parseSnapshot,
  parseSnapshotRows,
  portfolio,
  cashTotal,
  cashForOwner,
  cashCoverage,
  houseEquity,
  cryptoForOwner,
} from "../dashboard/portfolio.mjs";
import { annualFees, feeSavings } from "../dashboard/fees.mjs";
import { qualityReport } from "../dashboard/quality.mjs";

const sample = readFileSync(new URL("../dashboard/public/sample.csv", import.meta.url), "utf8");
const data = Papa.parse(sample, { skipEmptyLines: true }).data;
function profile(snapshot, owner) {
  const view = portfolio(snapshot.rows, owner);
  const cash = cashTotal(cashForOwner(snapshot.cash, owner));
  const crypto = cryptoForOwner(snapshot.crypto, owner);
  const groups = (items) => items.map(({ name, value }) => [name, value]);
  const fees = annualFees(view.rows);
  const warnings = (section) =>
    qualityReport(snapshot, section, owner, new Date("2026-12-29T12:00:00Z")).items.map((i) => [
      i.name,
      i.message,
    ]);
  return {
    owner,
    total: view.total,
    accounts: groups(view.accounts),
    providers: groups(view.providers),
    funds: groups(view.funds),
    fees: [fees.net, fees.gross, fees.offset],
    savings: feeSavings(view.rows, snapshot.rows),
    cash,
    coverage: cashCoverage(cash, snapshot.monthlyExpenses),
    house: houseEquity(snapshot.house, owner),
    crypto: crypto ? [crypto.value, crypto.redeemed, crypto.equivalent] : null,
    checks: [warnings("Investments"), warnings("Crypto")],
  };
}
test("fictional Current valuations and checks stay consistent across sources", () => {
  const expected = JSON.parse(readFileSync(new URL("./fixtures/reference.json", import.meta.url), "utf8"));
  for (const snapshot of [parseSnapshot(sample), parseSnapshotRows(data)]) {
    const actual = ["", "Alex", "Robin", "Sam"].map((owner) => profile(snapshot, owner));
    assert.deepEqual(actual, expected);
  }
});
test("incomplete quotes only withhold affected totals and invalid totals fail", () => {
  const rows = structuredClone(data);
  rows[0][1] = "1";
  assert.throws(() => parseSnapshot(Papa.unparse(rows)), /does not reconcile/);
  rows[0].splice(0, 2, "Partial value", "43842.00");
  for (const row of rows.filter((r) => r[3] === "EQ02")) row.splice(5, 4, "", "", "", "Missing price");
  const snapshot = parseSnapshot(Papa.unparse(rows));
  assert.deepEqual(
    ["", "Alex", "Robin", "Sam"].map((owner) => portfolio(snapshot.rows, owner).total),
    [null, null, null, 3672],
  );
});

test("native Sheets values preserve zero, booleans, precision and quoted text", () => {
  const rows = data.map((row) => row.map((v) => (/^\d+(\.\d+)?$/.test(v) ? Number(v) : v)));
  rows[2][14] = false;
  rows[2][15] = 'Example, "fund"\nname';
  rows[2][18] = 0;
  const snapshot = parseSnapshotRows(rows);
  assert.equal(snapshot.rows[0].showPortfolio, false);
  assert.equal(snapshot.rows[0].displayName, rows[2][15]);
  assert.equal(snapshot.rows[0].fees.platform, 0);
  assert.equal(portfolio(snapshot.rows).total, 51874.5);
  assert.throws(() => parseSnapshotRows([{}]), /Invalid row/);
  assert.throws(() => parseSnapshotRows([[{}]]), /Invalid cell/);
});
