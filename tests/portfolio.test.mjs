import test from "node:test";
import assert from "node:assert/strict";
import Papa from "papaparse";
import { appsScript } from "./apps-script.mjs";
import { parseCurrent, portfolio, accountSplit, groups, sum, unitTotal, percent } from "../dashboard/portfolio.mjs";
import { annualFees } from "../dashboard/fees.mjs";

const script = appsScript();
const today = "2024-02-29";
const prior = "2024-02-28";
const next = "2024-03-01";
const accounts = [
  ["p1", "a", "North", "ISA", "One", "u1", "ISA"],
  ["p2", "a", "North", "ISA", "Two", "u2", "ISA"],
  ["p3", "b", "South", "SIPP", "", "u1", "Pension"],
];
const owners = new Map([["u1", ["u1", "Alex"]], ["u2", ["u2", "Robin"]]]);
const funds = new Map([["X", { display: "World, Inc." }], ["Y", { forward: true }]]);
const price = (symbol, day, gbp, status = "MATCH") =>
  [symbol, day, "", "", "", gbp, "", "", status];
function current({
  holdings = [["p1", "X", today, 2.5], ["p2", "X", prior, 5], ["p3", "Y", prior, 3]],
  prices = [price("X", today, 20), price("Y", prior, 50)],
  balances = [["p3", prior, 10, 15], ["p1", today, 5, ""]],
} = {}) {
  return structuredClone(script.valuationRows_(accounts, holdings, prices, today, balances, funds, owners));
}
const parse = view => parseCurrent(Papa.unparse(view));

test("Current survives both raw Sheets values and formatted CSV with fee columns", () => {
  const view = current();
  script.appendFees_(view, [
    ["Platform", "North", 0.001, 0, "", 0, "Separate"],
    ["Fund", "X", 0.002],
    ["Platform", "South", 0.004, "", "", 0.001, "All-in"],
  ]);
  assert.ok(view.every(row => row.length === 22));
  assert.equal(view[0][1], 330);
  const raw = parse(view);
  for (const row of view.slice(2)) {
    row[5] = row[5].split("-").reverse().join("/");
    row[7] = "£" + row[7].toFixed(2);
    for (let i = 18; i < 22; i++)
      if (row[i] !== "") row[i] = (row[i] * 100).toFixed(6) + "%";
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
  assert.deepEqual(family.accounts.map(a => [a.name, a.value]), [["b", 175], ["a", 155]]);
  assert.deepEqual(family.providers.map(a => a.value), [175, 155]);
  const equity = groups("symbol", family.investments).find(g => g.name === "X");
  assert.equal(unitTotal(equity.items), 7.5);
  assert.equal(percent(equity.value, family.invested), 50);
  assert.deepEqual(accountSplit(rows).map(p => [p.label, p.value]), [["Pension", 175], ["ISA", 155]]);
  assert.equal(annualFees(rows).complete, false);
});

test("other wrappers stay in the denominator and empty totals give zero percent", () => {
  const parts = accountSplit([{type: "Workplace pension", value: 10},
    {type: "Stocks & Shares ISA", value: 20}, {type: "General", value: 70}]);
  assert.deepEqual(parts.map(p => p.value), [10, 70, 20]);
  assert.equal(percent(0, portfolio([]).total), 0);
});

test("latest eligible units and prices win regardless of row order, including zero units", () => {
  const view = current({
    holdings: [["p1","X",next,99], ["p1","X",today,1.25], ["p1","X",prior,5],
      ["p2","X",prior,8], ["p2","X",today,0]],
    prices: [price("X",today,2.5), price("X",prior,40)], balances: [],
  });
  assert.equal(view[0][1], 3.125);
  assert.equal(view[3][4], 0);
  assert.equal(view[3][7], 0);
});

test("cash and relief carry forward independently, zero clears and future entries wait", () => {
  const rows = parse(current({balances: [
    ["p3",next,100,200], ["p3",today,0,""], ["p3",prior,30,15],
  ]}));
  assert.deepEqual(portfolio(rows).balances.map(b => [b.name,b.value]), [["Pending tax relief",15]]);
  assert.equal(portfolio(rows).total,315);
});

test("reject duplicate, invalid and misattributed sheet entries", () => {
  const holding = ["p1","X",today,1];
  assert.throws(() => current({holdings:[holding,holding]}), /Duplicate holding/);
  assert.throws(() => current({holdings:[["p1","X",today,-1]]}), /units/);
  assert.throws(() => current({holdings:[["p1","unknown",today,2]]}), /IDs/);
  assert.throws(() => current({balances:[["p1",today,"",5]]}), /SIPP/);
  assert.throws(() => current({balances:[["p3",today,2,""],["p3",today,0,""]]}), /duplicates/);
  assert.throws(() => current({balances:[["p1",today,-1,""]]}), /invalid/);
  assert.throws(() => current({prices:[price("X",today,0)]}), /Invalid price/);
});

test("missing quotes flag a partial value and cannot silently render as zero", () => {
  const view = current({prices:[price("X",today,20)]});
  assert.equal(view[0][0],"Partial value");
  assert.equal(view[0][1],180);
  assert.equal(view[4][8],"Missing price");
  assert.throws(() => parse(view), /Incomplete holding/);
});

test("CSV parser accepts UK currency formatting and rejects corrupt dates and amounts", () => {
  const view = current().slice(1);
  view[1][7] = "£1,234.56";
  assert.equal(parse(view)[0].value,1234.56);
  view[1][7] = "£unknown";
  assert.throws(() => parse(view), /invalid units/);
  view[1][5] = "31/02/2024";
  assert.throws(() => parse(view), /Expected price dates/);
});

test("only explicitly forward-priced instruments can use a confirmed tomorrow bid", () => {
  const view = current({prices:[price("X",prior,20), price("Y",today,50), price("Y",next,60,"FORWARD_DATED")]});
  assert.equal(view[2][8],"Earlier price — review");
  assert.equal(view[4][8],"Forward-dated bid");
  assert.equal(view[4][7],180);
  const fallback = current({prices:[price("Y",today,50), price("Y",next,60,"UNCONFIRMED_FORWARD")]});
  assert.equal(fallback[4][7],150);
  for (const quote of [price("X",next,50,"FORWARD_DATED"),price("Y",next,50),
    price("Y","2024-03-02",50,"FORWARD_DATED")])
    assert.throws(() => current({prices:[quote]}), /Invalid price/);
});
