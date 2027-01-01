import * as fc from "fast-check";
import test from "node:test";
import assert from "node:assert/strict";
import { appsScript } from "./tests/apps-script.mjs";
import { annualFees, feeRates, feeSavings } from "./dashboard/fees.ts";

const append = appsScript().appendFees_;
const rules = [
  ["Platform", "A", "0.20%", 50, 420, "0%", "Separate"],
  ["Platform", "B", 0, "", "", "0%", "All-in"],
  ["Platform", "C", 0.0041, "", "", 0.0009, "All-in"],
  ["Fund", "X", "0.16%"],
];
function row(value, owner = "One", provider = "A", symbol = "X", manual = false) {
  const r = Array(18).fill("");
  Object.assign(r, { 0: provider, 3: symbol, 7: value, 8: manual ? "Manual balance" : "Current", 9: owner });
  return r;
}
function calculate(rows, config = rules) {
  const view = append([row(0), row(0), ...rows], config);
  return annualFees(
    rows.map((r) => ({
      manual: r[8] === "Manual balance",
      value: r[7],
      provider: r[0],
      symbol: r[3],
      fees: feeRates((name) => String(r[view[1].indexOf(name)])),
    })),
  );
}
function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-8);
}
test("minimum, proportional charge and cap apply per investor across wrappers", () => {
  const combined = calculate([row(15000), row(25000), row(10000, "Two"), row(300000, "Three")]);
  assert.equal(combined.items.length, 1);
  close(combined.items[0].platform, 80 + 50 + 420);
  close(combined.gross, 80 + 50 + 420 + 350000 * 0.0016);
  close(calculate([row(25000)]).items[0].platform, 50);
  close(calculate([row(0)]).gross, 0);
});
test("all-in replaces fund rate, zero is valid and manual balances never dilute weighting", () => {
  const totals = calculate([
    row(10000, "One", "C"),
    row(10000, "One", "B"),
    row(5000, "One", "C", "Cash", true),
  ]);
  assert.ok(totals.complete);
  close(totals.invested, 20000);
  close(totals.gross, 41);
  close(totals.offset, 9);
  close(totals.net, 32);
  close(totals.net / totals.invested, 0.0016);
});
test("missing, duplicate or invalid rates suppress headline totals", () => {
  for (const config of [
    [],
    rules.slice(0, 3),
    [...rules, rules[3]],
    [...rules.slice(0, 3), ["Fund", "X", "bad"]],
  ])
    assert.equal(calculate([row(1234)], config).complete, false);
});
test("orders by net percentage even when annual costs rank differently", () => {
  const totals = calculate([row(100000, "One", "C"), row(40000), row(100, "One", "B")]);
  assert.deepEqual(
    totals.items.map((item) => item.provider),
    ["A", "C", "B"],
  );
  close(totals.net, 464);
  close(totals.invested, 140100);
});

test("each holding targets only the cheapest fund on its own platform, largest saving first", () => {
  const fund = (symbol, rate, provider = "A") => ({
    provider,
    symbol,
    displayName: symbol,
    value: 10000,
    fees: { platform: 0.001, fund: rate, bundled: 0, share: 0, allIn: false },
  });
  const high = fund("X", 0.005),
    mid = fund("Y", 0.004);
  const catalogue = [high, mid, fund("Z", 0.003), fund("W", 0, "B")];
  const result = feeSavings([mid, high], catalogue);
  assert.deepEqual(
    result.map((r) => r.saving),
    [20, 10],
  );
  assert.deepEqual(
    result.map((r) => [r.from, r.to]),
    [
      ["X", "Z"],
      ["Y", "Z"],
    ],
  );
  assert.deepEqual(
    feeSavings([high], catalogue).map((r) => r.to),
    ["Z"],
  );
  assert.deepEqual(feeSavings([catalogue[2]], catalogue), []);
});

test("switch projections independently use the whole invested balance and net fees", () => {
  const fund = (symbol, rate) => ({
    symbol,
    displayName: symbol,
    provider: "A",
    value: 10000,
    fees: { platform: 0.001, fund: rate, bundled: 0, share: 0, allIn: false },
  });
  const held = fund("X", 0.003);
  const catalogue = [held, fund("Y", 0.002), fund("Z", 0.001)];
  const pension = {
    ...fund("P", 0),
    provider: "B",
    fees: { platform: 0, fund: 0, bundled: 0.003, share: 0.001, allIn: true },
  };
  const rows = [held, catalogue[1], pension, { manual: true, value: 5000 }];
  const [first, second] = feeSavings(rows, catalogue);
  close(first.currentRate, 0.003);
  close(second.currentRate, 0.003);
  close(first.projectedRate, 70 / 30000);
  close(second.projectedRate, 80 / 30000);
  close(feeSavings([held], catalogue)[0].projectedRate, 0.002);
});

test("fund fee savings include exactly 0.10 percentage points and exclude smaller cuts", () => {
  const fund = (symbol, rate) => ({
    provider: "Example",
    symbol,
    displayName: symbol,
    value: 12345.67,
    fees: { platform: 0.001, fund: rate, bundled: 0, share: 0, allIn: false },
  });
  const held = fund("A", 0.0045);
  const below = fund("B", 0.003501);
  const exact = fund("C", 0.0035);
  assert.deepEqual(feeSavings([held], [held, below]), []);
  assert.deepEqual(
    feeSavings([held], [held, below, exact]).map((r) => r.to),
    ["C"],
  );
});

test("platform minimum and cap switch at the exact thresholds before penny rounding", () => {
  for (const [value, charge] of [
    [24999.99, 50],
    [25000, 50],
    [25000.01, 50.00002],
    [209999.99, 419.99998],
    [210000, 420],
    [210000.01, 420],
  ])
    close(calculate([row(value)]).items[0].platform, charge);
});

test("all-in offset can cancel the gross charge but cannot exceed it", () => {
  const estimate = (share) => calculate([row(500)], [["Platform", "A", 0.004, "", "", share, "All-in"]]);
  assert.equal(estimate(0.004).complete, true);
  close(estimate(0.004).net, 0);
  assert.equal(estimate(0.0041).complete, false);
  assert.equal(calculate([row(1)], [...rules, rules[0]]).complete, false);
});

test("generated fees reconcile across owners, floors and caps", () => {
  const amount = fc.integer({ min: 1, max: 500000 });
  return fc.assert(
    fc.property(amount, amount, amount, (a, b, c) => {
      const result = calculate([row(a), row(b), row(c, "Two")]);
      const platform = (value) => Math.min(420, Math.max(50, 0.002 * value));
      const expected = platform(a + b) + platform(c) + 0.0016 * (a + b + c);
      assert.ok(result.complete);
      close(result.net, expected);
      close(result.net / result.invested, expected / (a + b + c));
    }),
    { seed: 7101, numRuns: 200 },
  );
});

test("Current fee columns require one complete pricing model and a valid offset", () => {
  const read = (platform, fund, bundle, share) =>
    feeRates(
      (name) =>
        ({
          "Platform rate": platform,
          "Fund rate": fund,
          "All-in rate": bundle,
          "Profit share": share,
        })[name],
    );
  const bundled = read("", "", "0.4%", "0.1%");
  const separate = read("0.1%", "0.1%", "", "0.2%");
  assert.deepEqual(bundled, { platform: 0, fund: 0, bundled: 0.004, share: 0.001, allIn: true });
  assert.deepEqual(separate, { platform: 0.001, fund: 0.001, bundled: 0, share: 0.002, allIn: false });
  for (const input of [
    ["0%", "", "1%", "0%"],
    ["", "0%", "1%", "0%"],
    ["", "", "1%", "1.01%"],
    ["", "", "1%", ""],
    ["1%", "1%", "", "2.1%"],
    ["1%", "1%", "invalid", "0%"],
    ["", "1%", "", "0%"],
    ["1%", "", "", "0%"],
    ["1%extra", "0%", "", "0%"],
    ["-1%", "1%", "", "0%"],
    ["0%", "0%", "", "0% "],
  ])
    assert.equal(read(...input), null, input.join("|"));
  const holding = { value: 100, provider: "A", symbol: "X" };
  const mixed = annualFees([
    { ...holding, fees: separate },
    { ...holding, fees: bundled },
  ]);
  assert.equal(mixed.complete, false);
  assert.equal(mixed.items[0].missing, true);
});

test("fee sorting prioritises higher rates over larger balances and puts missing rates last", () => {
  const item = (provider, value, rate) => ({
    provider,
    symbol: "X",
    value,
    fees: rate === null ? null : { platform: rate, fund: 0, bundled: 0, share: 0, allIn: false },
  });
  const result = annualFees([item("Missing", 100, null), item("Low", 50000, 0.001), item("High", 100, 0.01)]);
  assert.deepEqual(
    result.items.map((i) => i.provider),
    ["High", "Low", "Missing"],
  );
});

test("spreadsheet fee inputs distinguish decimal fractions, percentages and pound limits", () => {
  const app = appsScript();
  for (const [v, rate, expected] of [
    ["12.35%", true, 0.1235],
    ["0.150%", true, 0.0015],
    ["1", true, 1],
    ["100%", true, 1],
    ["100.1%", true, null],
    [0, true, 0],
    [-0.2, true, null],
    [Infinity, false, null],
    ["50.75", false, 50.75],
    ["5%", false, null],
    ["-1%", true, null],
    ["2%x", true, null],
    ["", false, null],
    ["0.12x", true, null],
    ["GBP12", false, null],
  ])
    assert.equal(app.feeNumber_(v, rate), expected, String(v));
  const table = (overrides = {}, value = 1000, fund = 0.002) => {
    const base = ["Platform", "A", 0.003, 0, 50, 0, "Separate"];
    Object.assign(base, overrides);
    return append([row(0), row(0), row(value)], [base, ["Fund", "X", fund]])[2].slice(-4);
  };
  for (const change of [{ 2: -1 }, { 3: -1 }, { 4: "x" }, { 3: 51 }, { 5: "" }, { 5: 0.006 }, { 6: "Other" }])
    assert.deepEqual(Array.from(table(change)), ["", "", "", ""]);
  assert.deepEqual(Array.from(table({ 3: 50, 4: 50 })), [0.05, 0.002, "", 0]);
  assert.deepEqual(Array.from(table({ 5: 0.005 })), [0.003, 0.002, "", 0.005]);
  assert.deepEqual(Array.from(table({}, 0)), ["", "", "", ""]);
  assert.deepEqual(Array.from(table({}, 1000, "")), ["", "", "", ""]);
  const values = append([row(0), row(0), row(100), row(""), row(1, "One", "A", "X", true)], rules);
  for (const r of values.slice(2)) assert.deepEqual(r.slice(-4), ["", "", "", ""]);
});

test("savings rank by annual pounds across platforms and exclude ineligible cheaper options", () => {
  const asset = (provider, symbol, value, fund) => ({
    provider,
    symbol,
    displayName: symbol,
    value,
    fees: { fund, platform: 0, bundled: 0, share: 0, allIn: false },
  });
  const rows = [asset("A", "Small", 1000, 0.005), asset("B", "Large", 10000, 0.003)];
  const options = feeSavings(rows, [
    ...rows,
    asset("A", "Target A", 1, 0.001),
    asset("B", "Target B", 1, 0.002),
    asset("A", "Closed", 0, 0),
    { ...asset("B", "Cash", 1, 0), manual: true },
    asset("A", "Equal rate", 1, 0.001),
  ]);
  assert.deepEqual(
    options.map(({ from, to, saving }) => [from, to, saving]),
    [
      ["Large", "Target B", 10],
      ["Small", "Target A", 4],
    ],
  );
  close(options[0].projectedRate, 25 / 11000);
  close(options[1].projectedRate, 31 / 11000);
  const incomplete = [rows[0], { ...rows[1], fees: null }];
  assert.equal(annualFees(incomplete).complete, false);
  assert.deepEqual(feeSavings(incomplete, rows), []);
  assert.equal(annualFees([]).complete, false);
});

test("savings need complete fees and an eligible target on the same platform", () => {
  const high = {
    provider: "A",
    symbol: "H",
    displayName: "High",
    value: 1000,
    fees: { platform: 0, fund: 0.004, share: 0, bundled: 0, allIn: false },
  };
  const low = { ...high, symbol: "L", displayName: "Low", fees: { ...high.fees, fund: 0.001 } };
  assert.deepEqual(feeSavings([high, { ...low, fees: null }], [low]), []);
  assert.deepEqual(feeSavings([high], [{ ...low, provider: "B" }]), []);
  assert.deepEqual(feeSavings([high], [{ ...low, fees: { ...low.fees, fund: 0.003001 } }]), []);
  assert.equal(feeSavings([high], [low])[0].saving, 3);
});

test("manual cash cannot dilute the effective minimum fee or inherit a fund charge", () => {
  const cash = row(90000, "One", "A", "X", true);
  const fund = row(10000);
  const view = append([row(0), row(0), fund, cash], rules);
  assert.deepEqual(Array.from(view[3].slice(-4)), ["", "", "", ""]);
  close(calculate([fund, cash]).gross, 66);
  const ordered = calculate([row(2000), row(100000, "One", "C")]);
  assert.deepEqual(
    ordered.items.map((i) => i.provider),
    ["A", "C"],
  );
});
