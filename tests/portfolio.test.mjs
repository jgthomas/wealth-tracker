import { cryptoForOwner } from "../dashboard/portfolio.ts";
import * as fc from "fast-check";
import test from "node:test";
import assert from "node:assert/strict";
import Papa from "papaparse";
import { appsScript } from "./apps-script.mjs";
import {
  cashTotal,
  houseEquity,
  cashForOwner,
  cashCoverage,
  parseSnapshot,
  parseCurrent,
  portfolio,
  accountSplit,
  groups,
  sum,
  unitTotal,
  percent,
} from "../dashboard/portfolio.ts";
import { annualFees } from "../dashboard/fees.ts";

const script = appsScript();
const today = "2024-02-29";
const prior = "2024-02-28";
const next = "2024-03-01";
const accounts = [
  ["p1", "a", "North", "ISA", "One", "u1", "ISA"],
  ["p2", "a", "North", "ISA", "Two", "u2", "ISA"],
  ["p3", "b", "South", "SIPP", "", "u1", "Pension"],
];
const owners = new Map([
  ["u1", ["u1", "Alex"]],
  ["u2", ["u2", "Robin"]],
]);
const metadata = { source: "Fixture", currency: "GBP" };
const funds = new Map([
  ["X", { ...metadata, denomination: "GBP", display: "World, Inc." }],
  ["Y", { ...metadata, denomination: "GBX", forward: true }],
]);
const price = (symbol, day, gbp, status = "MATCH") => [
  symbol,
  day,
  symbol === "Y" ? gbp * 100 : gbp,
  "GBP",
  funds.get(symbol).denomination,
  gbp,
  "Fixture",
  "",
  status,
];
function current({
  holdings = [
    ["p1", "X", today, 2.5],
    ["p2", "X", prior, 5],
    ["p3", "Y", prior, 3],
  ],
  prices = [price("X", today, 20), price("Y", prior, 50)],
  balances = [
    ["p3", prior, 10, 15],
    ["p1", today, 5, ""],
  ],
} = {}) {
  return structuredClone(script.valuationRows_(accounts, holdings, prices, today, balances, funds, owners));
}
const parse = (view) => parseCurrent(Papa.unparse(view));

test("Current survives both raw Sheets values and formatted CSV with fee columns", () => {
  const view = current();
  script.appendFees_(view, [
    ["Platform", "North", 0.001, 0, "", 0, "Separate"],
    ["Fund", "X", 0.002],
    ["Platform", "South", 0.004, "", "", 0.001, "All-in"],
  ]);
  assert.ok(view.every((row) => row.length === 22));
  assert.equal(view[0][1], 330);
  const raw = parse(view);
  for (const row of view.slice(2)) {
    row[5] = row[5].split("-").reverse().join("/");
    row[7] = "£" + row[7].toFixed(2);
    for (let i = 18; i < 22; i++) if (row[i] !== "") row[i] = (row[i] * 100).toFixed(6) + "%";
  }
  assert.deepEqual(parse(view), raw);
  assert.equal(raw[0].displayName, "World, Inc.");
  const fees = annualFees(raw);
  assert.ok(fees.complete);
  assert.equal(fees.invested, 300);
  assert.ok(Math.abs(fees.net - 0.9) < 1e-9);
  assert.equal(portfolio(raw).total, 330);
});

test("family and owner views reconcile across shared accounts, funds and platforms", () => {
  const rows = parse(current());
  const family = portfolio(rows);
  const alex = portfolio(rows, "Alex");
  const robin = portfolio(rows, "Robin");
  assert.equal(alex.total, 230);
  assert.equal(robin.total, 100);
  assert.equal(family.total, alex.total + robin.total);
  assert.equal(family.invested, 300);
  assert.equal(family.count, 2);
  assert.equal(sum(family.balances), 30);
  assert.equal(robin.balances.length, 0);
  assert.deepEqual(
    family.accounts.map((a) => [a.name, a.value]),
    [
      ["b", 175],
      ["a", 155],
    ],
  );
  assert.deepEqual(
    family.providers.map((a) => a.value),
    [175, 155],
  );
  const equity = groups("symbol", family.investments).find((g) => g.name === "X");
  assert.equal(unitTotal(equity.items), 7.5);
  assert.equal(percent(equity.value, family.invested), 50);
  assert.deepEqual(
    accountSplit(rows).map((p) => [p.label, p.value]),
    [
      ["Pension", 175],
      ["ISA", 155],
    ],
  );
  assert.equal(annualFees(rows).complete, false);
});

test("other wrappers stay in the denominator and empty totals give zero percent", () => {
  const parts = accountSplit([
    { type: "Workplace pension", value: 10 },
    { type: "Stocks & Shares ISA", value: 20 },
    { type: "General", value: 70 },
  ]);
  assert.deepEqual(
    parts.map((p) => p.value),
    [10, 70, 20],
  );
  assert.equal(percent(0, portfolio([]).total), 0);
});

test("latest eligible units and prices win regardless of row order, including zero units", () => {
  const view = current({
    holdings: [
      ["p1", "X", next, 99],
      ["p1", "X", today, 1.25],
      ["p1", "X", prior, 5],
      ["p2", "X", prior, 8],
      ["p2", "X", today, 0],
    ],
    prices: [price("X", today, 2.5), price("X", prior, 40)],
    balances: [],
  });
  assert.equal(view[0][1], 3.125);
  assert.equal(view[3][4], 0);
  assert.equal(view[3][7], 0);
});

test("cash and relief carry forward independently, zero clears and future entries wait", () => {
  const rows = parse(
    current({
      balances: [
        ["p3", next, 100, 200],
        ["p3", today, 0, ""],
        ["p3", prior, 30, 15],
      ],
    }),
  );
  assert.deepEqual(
    portfolio(rows).balances.map((b) => [b.name, b.value]),
    [["Pending tax relief", 15]],
  );
  assert.equal(portfolio(rows).total, 315);
});

test("reject duplicate, invalid and misattributed sheet entries", () => {
  const holding = ["p1", "X", today, 1];
  assert.throws(() => current({ holdings: [holding, holding] }), /Duplicate holding/);
  assert.throws(() => current({ holdings: [["p1", "X", today, -1]] }), /units/);
  assert.throws(() => current({ holdings: [["p1", "unknown", today, 2]] }), /IDs/);
  assert.throws(() => current({ balances: [["p1", today, "", 5]] }), /SIPP/);
  assert.throws(
    () =>
      current({
        balances: [
          ["p3", today, 2, ""],
          ["p3", today, 0, ""],
        ],
      }),
    /duplicates/,
  );
  assert.throws(() => current({ balances: [["p1", today, -1, ""]] }), /invalid/);
  assert.throws(() => current({ prices: [price("X", today, 0)] }), /Invalid price/);
});

test("missing quotes flag a partial value and cannot silently render as zero", () => {
  const view = current({ prices: [price("X", today, 20)] });
  assert.equal(view[0][0], "Partial value");
  assert.equal(view[0][1], 180);
  assert.equal(view[4][8], "Missing price");
  assert.throws(() => parse(view), /Incomplete holding/);
});

test("CSV parser accepts UK currency formatting and rejects corrupt dates and amounts", () => {
  const view = current().slice(1);
  view[1][4] = 1;
  view[1][6] = "£1,234.56";
  view[1][7] = "£1,234.56";
  assert.equal(parse(view)[0].value, 1234.56);
  view[1][7] = "£unknown";
  assert.throws(() => parse(view), /invalid units/);
  view[1][5] = "31/02/2024";
  assert.throws(() => parse(view), /Expected price dates/);
});

test("only explicitly forward-priced instruments can use a confirmed tomorrow bid", () => {
  const view = current({
    prices: [price("X", prior, 20), price("Y", today, 50), price("Y", next, 60, "FORWARD_DATED")],
  });
  assert.equal(view[2][8], "Earlier price — review");
  assert.equal(view[4][8], "Forward-dated bid");
  assert.equal(view[4][7], 180);
  const fallback = current({ prices: [price("Y", today, 50), price("Y", next, 60, "UNCONFIRMED_FORWARD")] });
  assert.equal(fallback[4][7], 150);
  for (const quote of [
    price("X", next, 50, "FORWARD_DATED"),
    price("Y", next, 50),
    price("Y", "2024-03-02", 50, "FORWARD_DATED"),
  ])
    assert.throws(() => current({ prices: [quote] }), /Invalid price/);
});

test("cash accounts stay separate from investment cash in a single Current export", () => {
  const header =
    "Provider,Account,Portfolio,Investment,Units,Price date,Unit price,Value,Status,Owner,Account ID";
  const residual = "Example,ISA,,Cash,,2026-12-01,,12,Manual balance,Alex,A";
  const legacy = parseSnapshot([header, residual].join("\n"));
  assert.deepEqual(legacy.cash, []);
  const combined = [
    header + ",Asset category",
    residual + ",Investment",
    ",Savings,,,,2026-12-01,,50,Manual balance,Alex,B,Cash",
    ",Savings,,,,02/12/2026,,150,Manual balance,,C,Cash",
  ];
  const { rows, cash } = parseSnapshot(combined.join("\n"));
  assert.deepEqual(rows, legacy.rows);
  assert.equal(sum(rows), 12);
  assert.equal(sum(cash), 200);
  assert.deepEqual(
    cash.map((r) => [r.accountId, r.owner, r.date]),
    [
      ["C", "Family", "2026-12-02"],
      ["B", "Alex", "2026-12-01"],
    ],
  );
  assert.throws(() => parseSnapshot([...combined, combined[2]].join("\n")), /duplicate cash/);
});

test("Current W:AB exports latest cash independently of investment rows", () => {
  const entries = [
    ["C1", "Bank", "", today, 0, ""],
    ["C1", "Bank", "", prior, 200, ""],
    ["C2", "Savings", "Alex", prior, 1250, "#12877e"],
    ["C2", "Savings", "Alex", next, 1500, ""],
    ["C3", "Other", "", "", "", ""],
  ];
  const cash = script.latestCash_(entries, today);
  assert.equal(cash.length, 2);
  const header = "Provider,Account,Portfolio,Investment,Units,Price date,Unit price,Value,Status".split(",");
  const wide = (left, right) => [...left, ...Array(22 - left.length).fill(""), ...right];
  const csv = Papa.unparse([
    wide(header, ["Cash ID", "Cash account", "Cash owner", "Effective date", "Balance GBP", "Cash colour"]),
    wide(["Example", "ISA", "", "EQ01", 2, today, 5, 10, "Current"], cash[0]),
    wide(
      [],
      cash[1].map((v) => (v === 1250 ? "£1,250.00" : v)),
    ),
  ]);
  const snapshot = parseSnapshot(csv);
  assert.equal(sum(snapshot.rows), 10);
  assert.deepEqual(
    snapshot.cash.map((r) => [r.owner, r.value]),
    [
      ["Alex", 1250],
      ["Family", 0],
    ],
  );
  assert.throws(() => script.latestCash_([...entries, entries[0]], today), /duplicates/);
  assert.throws(() => script.latestCash_([["C1", "Bank", "", today, -1, ""]], today), /non-negative/);
});

test("cash coverage uses complete months at each spending level and optional Current metadata", () => {
  const csv =
    "Provider,Account,Portfolio,Investment,Units,Price date,Unit price,Value,Status\nExample,ISA,,EQ,1,2026-01-01,5,5,Current";
  assert.equal(parseSnapshot(csv).monthlyExpenses, null);
  const summary = [...Array(22).fill(""), "Base expenses GBP/month", "£2,600.00"];
  const { monthlyExpenses } = parseSnapshot(Papa.unparse([summary]) + "\n" + csv);
  assert.equal(monthlyExpenses, 2600);
  assert.deepEqual(cashCoverage(45000, monthlyExpenses), { full: 17, half: 34 });
  assert.deepEqual(cashCoverage(3900, monthlyExpenses), { full: 1, half: 3 });
  assert.deepEqual(cashCoverage(0.3, 0.1), { full: 3, half: 6 });
  assert.deepEqual(cashCoverage(0, 100), { full: 0, half: 0 });
  for (const missing of [null, 0, -1, undefined]) assert.equal(cashCoverage(10, missing), null);
});

test("cash totals count each account once and distinguish untracked owners from zero", () => {
  const cash = [
    { owner: "Family", value: 40 },
    { owner: "Alex", value: 10 },
    { owner: "Sam", value: 0 },
  ];
  assert.equal(sum(cashForOwner(cash)), 50);
  assert.equal(sum(cashForOwner(cash, "Alex")), 10);
  assert.deepEqual(cashForOwner(cash, "Sam"), [cash[2]]);
  assert.deepEqual(cashForOwner(cash, "Robin"), []);
});

test("House keeps the full equity in Family and splits only between named owners", () => {
  const snapshot = (amount, second = "Robin") =>
    parseSnapshot(
      Papa.unparse([
        [...Array(22).fill(""), "Base expenses GBP/month", 100, "Home equity GBP", amount, "Alex", second],
        "Provider,Account,Portfolio,Investment,Units,Price date,Unit price,Value,Status".split(","),
        ["Example", "ISA", "", "EQ", 2, "2026-01-01", 5, 10, "Current"],
      ]),
    );
  const { house, rows, monthlyExpenses } = snapshot("£240,000.00");
  assert.equal(monthlyExpenses, 100);
  assert.equal(sum(rows), 10);
  assert.equal(house.date, null);
  assert.equal(houseEquity(house), 240000);
  assert.equal(houseEquity(house, "Alex"), 120000);
  assert.equal(houseEquity(house, "Robin"), 120000);
  assert.equal(houseEquity(house, "Sam"), null);
  assert.equal(houseEquity(snapshot(0).house), 0);
  assert.equal(houseEquity(snapshot("-£500.00").house, "Robin"), -250);
  assert.equal(snapshot("").house, null);
  assert.equal(snapshot(100, "Alex").house, null);
});

test("House uses one effective date alongside other Current sections", () => {
  const lines = current();
  lines[0].length = lines[1].length = 39;
  lines[0].splice(24, 4, "Home equity GBP", 100, "Alex", "Robin");
  lines[0][38] = "Home equity date";
  for (const date of ["2026-12-30", "30/12/2026", ""]) {
    lines[1][38] = date;
    const { house } = parseSnapshot(Papa.unparse(lines));
    assert.equal(house.date, date ? "2026-12-30" : null);
    assert.equal(houseEquity(house, "Alex"), 50);
    assert.equal(houseEquity(house, "Robin"), 50);
    assert.equal(houseEquity(house, "Sam"), null);
  }
});

test("emergency coverage is conservative and monotone at whole-month boundaries", () => {
  for (const pence of [1, 3, 99, 100, 12345, 300001]) {
    for (const months of [1, 2, 6, 12, 36]) {
      for (const delta of [-1, 0, 1, Math.ceil(pence / 2)]) {
        const amount = (months * pence + delta) / 100;
        const { full, half } = cashCoverage(amount, pence / 100);
        assert.equal(full, months + Math.floor(delta / pence));
        assert.ok(half === 2 * full || half === 2 * full + 1);
        const moreCash = cashCoverage(amount + 0.01, pence / 100);
        const higherCost = cashCoverage(amount, (pence + 1) / 100);
        assert.ok(moreCash.full >= full && moreCash.half >= half);
        assert.ok(higherCost.full <= full && higherCost.half <= half);
      }
    }
  }
  for (const expenses of [0, -1, NaN, Infinity, null]) assert.equal(cashCoverage(100, expenses), null);
});

test("stored prices reject corrupt conversions, identities, sources and statuses", () => {
  const good = price("Y", today, 10);
  for (const [index, invalid] of [
    [0, "unknown"],
    [2, 0],
    [2, Infinity],
    [2, 1001],
    [3, "USD"],
    [4, "GBP"],
    [5, 1000],
    [5, 0.1],
    [5, NaN],
    [6, "Other"],
    [8, "UNEXPECTED"],
  ]) {
    const bad = good.with(index, invalid);
    assert.throws(() => current({ prices: [bad] }), /Invalid price/);
  }
  assert.throws(() => current({ prices: [price("X", today, 10).with(5, 1000)] }), /conversion/);
  const rounded = price("Y", today, 1.23456789).with(2, 123.4567894);
  assert.doesNotThrow(() => current({ prices: [rounded] }));
  assert.throws(() => current({ prices: [rounded.with(5, 1.2345679)] }), /conversion/);
  assert.throws(() => current({ prices: [price("X", today, 1, "STORED")] }), /status/);
  assert.throws(() => current({ prices: [price("X", today, 1, "FORWARD_DATED")] }), /status/);
});

test("a bad holding cannot hide behind a matching summary or an offsetting error", () => {
  const view = current();
  view[2][7] += 1;
  view[3][7] -= 1;
  assert.throws(() => parse(view), /North .* X valuation does not reconcile/);
  const summary = current();
  summary[0][1] += 0.01;
  assert.throws(() => parse(summary), /Investment total/);
  const missing = current();
  missing[0][1] = "";
  assert.throws(() => parse(missing), /invalid units/);
  assert.throws(() => parseSnapshot(Papa.unparse(current().slice(1)), { raw: true }), /summary/);
  assert.doesNotThrow(() => parse(current().slice(1)));
});

test("formatted price and amount precision bounds are separate from raw Sheets validation", () => {
  const view = current({
    holdings: [["p1", "X", today, 20000]],
    prices: [price("X", today, 1.23456749)],
    balances: [],
  });
  const raw = () => parseSnapshot(Papa.unparse(view), { raw: true });
  assert.equal(raw().rows[0].price, 1.23456749);
  view[2][6] = "£1.234567";
  view[2][7] = "£24,691.35";
  view[0][1] = "£24,691.35";
  assert.equal(parse(view)[0].value, 24691.35);
  assert.throws(raw, /valuation does not reconcile/);
  view[2][7] = "£24,691.36";
  assert.throws(() => parse(view), /valuation does not reconcile/);
  const pennies = current({
    holdings: [
      ["p1", "X", today, 1],
      ["p2", "X", today, 1],
    ],
    prices: [price("X", today, 0.334)],
    balances: [],
  });
  pennies[2][7] = pennies[3][7] = "£0.33";
  pennies[0][1] = "£0.67";
  assert.doesNotThrow(() => parse(pennies));
  pennies[0][1] = "£0.68";
  assert.throws(() => parse(pennies), /Investment total/);
});

test("strict grouping and whole-penny cash prevent ambiguous financial inputs", () => {
  for (const bad of ["1,23", "1,,234", "1 23", "1,2345.67", "1£23", "1.00.01", "££10", "1,"]) {
    const view = current();
    view[2][7] = bad;
    assert.throws(() => parse(view), /invalid units/);
  }
  assert.equal(cashTotal([{ value: 0.1 }, { value: 0.2 }]), 0.3);
  assert.throws(() => current({ balances: [["p1", today, 1.001, ""]] }), /whole pence/);
  assert.throws(() => script.latestCash_([["C", "Bank", "", today, 0.009, ""]], today), /whole pence/);
  const view = current();
  view[5][7] = "0.001";
  assert.throws(() => parse(view), /whole pence/);
});

test("closed positions remain in Current without requiring a price or affecting active groups", () => {
  const view = current({
    holdings: [
      ["p3", "Y", prior, 5],
      ["p3", "Y", today, 0],
      ["p1", "X", today, 2],
    ],
    prices: [price("X", today, 3)],
    balances: [],
  });
  assert.equal(view[0][0], "Total value");
  assert.equal(view[2][8], "Closed");
  const result = portfolio(parse(view));
  assert.equal(result.total, 6);
  assert.equal(result.count, 1);
  for (const key of ["accounts", "providers", "investments", "funds", "rows"])
    assert.equal(result[key].length, 1);
  view[2][7] = 99;
  assert.throws(() => parse(view), /valuation does not reconcile/);
});

test("manual balances cannot conceal investment fields or sub-penny amounts", () => {
  const view = current();
  view[5][4] = 2;
  assert.throws(() => parse(view), /balance type/);
  assert.throws(() => script.cashPence_(1e-10, "Cash"), /whole pence/);
  assert.equal(script.cashPence_(0.1 + 0.2, "Cash"), 30);
  assert.equal(
    cashTotal(parse(current({ balances: [["p3", today, 0.1, 0.2]] })).filter((r) => r.manual)),
    0.3,
  );
});

test("a recalculation accepts a stored quote only for a configured stored instrument", () => {
  const stored = new Map([["X", { ...funds.get("X"), refresh: "Stored" }]]);
  const view = script.valuationRows_(
    accounts,
    [["p1", "X", today, 2]],
    [price("X", prior, 1, "STORED")],
    today,
    [],
    stored,
    owners,
  );
  assert.equal(view[0][1], 2);
});

test("generated holdings reconcile by provider and owner regardless of order or future edits", () => {
  const units = fc.integer({ min: 1, max: 100000 });
  return fc.assert(
    fc.property(units, units, units, (a, b, c) => {
      const holdings = [
        ["p1", "X", today, a],
        ["p2", "X", today, b],
        ["p3", "Y", today, c],
      ];
      const calculate = (rows) => parse(current({ holdings: rows, balances: [] }));
      const rows = calculate(holdings);
      const expected = 20 * (a + b) + 50 * c;
      assert.equal(portfolio(rows).total, expected);
      assert.equal(portfolio(rows, "Alex").total + portfolio(rows, "Robin").total, expected);
      assert.equal(sum(portfolio(rows).providers), expected);
      assert.equal(portfolio(calculate([...holdings, ["p1", "X", next, 0]].reverse())).total, expected);
      assert.equal(
        portfolio(calculate(holdings.map(([id, s, d, n]) => [id, s, d, 2 * n]))).total,
        expected * 2,
      );
    }),
    { seed: 7103, numRuns: 150 },
  );
});
test("generated cash coverage is monotonic and counts complete months", () => {
  const pence = fc.integer({ min: 1, max: 10000000 });
  return fc.assert(
    fc.property(pence, pence, pence, (cash, cost, extra) => {
      const coverage = (a, b) => cashCoverage(a / 100, b / 100);
      const result = coverage(cash, cost);
      for (const key of ["full", "half"]) {
        assert.ok(coverage(cash + extra, cost)[key] >= result[key]);
        assert.ok(coverage(cash, cost + extra)[key] <= result[key]);
      }
      assert.equal(result.full, Math.floor(cash / cost));
      assert.equal(result.half, Math.floor((2 * cash) / cost));
      assert.equal(coverage(cash, -cost), null);
    }),
    { seed: 7104, numRuns: 300 },
  );
});
test("generated crypto balances reconcile across owners", () => {
  const units = fc.integer({ min: 0, max: 100000 });
  return fc.assert(
    fc.property(units, units, (a, b) => {
      const asset = (owner, n) => ({
        owner,
        id: "test",
        symbol: "T",
        units: n / 1000,
        price: 37.51,
        status: "OK",
      });
      const records = [asset("Alex", a), asset("Robin", b)];
      const combined = cryptoForOwner(records);
      assert.ok(Math.abs(combined.value - ((a + b) * 37.51) / 1000) < 1e-8);
      assert.ok(
        Math.abs(
          combined.value - cryptoForOwner(records, "Alex").value - cryptoForOwner(records, "Robin").value,
        ) < 1e-8,
      );
    }),
    { seed: 7105, numRuns: 200 },
  );
});

test("stored prices enforce feed identity, units, status and conversion precision", () => {
  const validate = (changes = {}, config = {}) =>
    script.validatePrice_(Object.assign(price("Y", today, 1), changes), { ...funds.get("Y"), ...config });
  for (const [row, fund] of [
    [{ 3: "USD" }, { currency: "USD" }],
    [{}, { currency: "USD" }],
    [{ 4: "USD" }, { denomination: "USD" }],
    [{ 6: "" }, { source: "" }],
    [{ 6: "Other" }, {}],
  ])
    assert.throws(() => validate(row, fund), /source and denomination/);
  for (const col of [2, 5])
    for (const value of [0, -1, NaN, Infinity, "1"])
      assert.throws(() => validate({ [col]: value }), /expected positive/);
  assert.throws(() => validate({ 8: "STORED" }), /incompatible status/);
  validate({ 8: "STORED" }, { refresh: "Stored" });
  validate({ 5: 1.000000005 });
  assert.throws(() => validate({ 5: 1.000000006 }), /conversion mismatch/);
  assert.throws(() => validate({ 2: 0.000001, 5: 1.01e-8 }), /conversion mismatch/);
  assert.throws(
    () =>
      script.validatePrice_(
        price("X", today, 1).map((v, i) => (i === 5 ? 1.000000001 : v)),
        funds.get("X"),
      ),
    /conversion mismatch/,
  );
});

test("blank positions, incomplete holdings and overflowing valuations stay distinct", () => {
  const view = (holdings) => current({ holdings, balances: [] });
  assert.equal(view([["", "", "", ""]]).length, 2);
  const incomplete = view([["p1", "X", "", ""]]);
  assert.equal(incomplete[0][0], "Partial value");
  assert.equal(incomplete[2][8], "Enter date and units");
  for (const [date, units] of [
    [today, ""],
    ["", 1],
    [today, Infinity],
    [today, NaN],
    [today, -1],
    [today, "2"],
  ])
    assert.throws(() => view([["p1", "X", date, units]]), /date and units/);
  assert.throws(() => view([["p1", "X", today, Number.MAX_VALUE]]), /Invalid valuation/);
});

test("dashboard refuses damaged investment rows even when the summary still reconciles", () => {
  for (const [column, value] of [
    [0, ""],
    [1, ""],
    [3, ""],
    [5, ""],
    [5, "x29/02/2024"],
    [5, "2024-02-29x"],
    [8, "Closed"],
  ]) {
    const view = current();
    view[2][column] = value;
    assert.throws(() => parse(view), Error, "column " + column);
  }
});

test("cash account IDs are trimmed before deduplication and unsafe metadata cannot be published", () => {
  const base = ["C", "Bank", "", today, 10, ""];
  const read = (...changes) =>
    script.latestCash_(
      changes.map((change) => Object.assign([...base], change)),
      today,
    );
  for (const field of [0, 1, 2, 5]) assert.throws(() => read({ [field]: "  =example" }), /invalid account/);
  for (const field of [0, 1]) assert.throws(() => read({ [field]: "  " }), /invalid account/);
  assert.throws(() => read({}, { 0: " C " }), /duplicates/);
  assert.deepEqual(structuredClone(read({ 0: " C " }, { 3: prior, 4: 20 }, { 3: next, 4: 0 })), [
    ["C", "Bank", "Family", today, 10, ""],
  ]);
});
