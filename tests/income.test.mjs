import test from "node:test";
import assert from "node:assert/strict";
import { annuityEquivalent, dcEquivalent, incomeEstimate, rvfValuation } from "../dashboard/income.ts";
import { appsScript } from "./apps-script.mjs";
import { incomeHeaders, scenarioHeaders, annuityHeaders } from "../shared/current.ts";

const income = ["Alex", "Robin", "100", "", "200", "", "300", "3", "0.5", "4"];
const rows = [
  { owner: "Alex", wrapper: "ISA", units: 1, value: 10000 },
  { owner: "Robin", wrapper: "ISA", units: 1, value: 30000 },
];
test("DC only uses the configured owner and selects 4% or the base when unavailable", () => {
  const data = incomeEstimate({ income, rows });
  assert.equal(data.totals.annual, 1000);
  assert.equal(data.forecast1, null);
  assert.equal(data.forecast2, null);
  assert.deepEqual(
    data.isaIncome.rates.map((r) => r.rate),
    [3, 3.5, 4, 4.5],
  );
  assert.equal(incomeEstimate({ income: income.with(9, "2"), rows }).totals.annual, 900);
  assert.equal(incomeEstimate({ income: income.with(2, "0"), rows }).totals.annual, 900);
  assert.equal(incomeEstimate({ income: income.with(3, "50000"), rows }).totals.annual, 1000);
});
test("invalid, missing or partial data never fabricates pension totals", () => {
  assert.equal(incomeEstimate({ rows }), null);
  assert.equal(incomeEstimate({ rows, income: income.with(1, "Alex") }), null);
  for (const [i, v] of [
    [0, "Unknown"],
    [2, ""],
    [4, "#REF!"],
    [6, "-1"],
    [7, "0"],
    [8, "0"],
    [9, "1.2"],
    [9, "101"],
    [7, "100"],
  ]) {
    assert.equal(incomeEstimate({ rows, income: income.with(i, v) }).totals, null);
  }
  assert.equal(incomeEstimate({ income, rows: [{ ...rows[0], missing: true }] }).totals, null);
});
test("Income setup writes a live CSV extension and preserves existing inputs on rerun", () => {
  const ctx = appsScript();
  const chain = new Proxy({}, { get: () => () => chain });
  const values = new Map();
  const sheet = {
    getLastRow: () => (values.size ? 6 : 0),
    setColumnWidths() {},
    setFrozenRows() {},
    getRangeList: () => chain,
    getRange: (ref, c) => ({
      isBlank: () => !values.has(ref === "A11:B12" ? "A11:B11" : "A8:D8"),
      getValue: () =>
        values.get(ref === 11 ? "A11:B11" : ref === 1 ? "A1:D1" : ref === 8 ? "A8:D8" : "A5:C5")[0][c - 1],
      setValues: (v) => values.set(ref, structuredClone(v)),
      setNote: () => chain,
      setNumberFormat: () => chain,
      setBackground: () => chain,
      setDataValidation: () => chain,
    }),
  };
  const blocks = {};
  const output = {
    getMaxColumns: () => 49,
    insertColumnsAfter: (at, n) => assert.deepEqual([at, n], [49, 16]),
    getRange: (ref) =>
      ["AX1:BG2", "BH1:BK2", "BL1:BM2"].includes(ref)
        ? {
            isBlank: () => !blocks[ref],
            getCell: (_, c) => ({ getValue: () => blocks[ref][0][c - 1] }),
            setValues: (v) => (blocks[ref] = structuredClone(v)),
          }
        : chain,
  };
  ctx.trackerBook_ = () => ({ getSheetByName: (name) => (name === "Current" ? output : sheet) });
  ctx.LockService = { getUserLock: () => chain };
  ctx.SpreadsheetApp = chain;
  ctx.houseOwners_ = () => ["Alex", "Robin"];
  ctx.tableRows_ = () => [
    [1, "Alex"],
    [2, "Robin"],
  ];
  ctx.setupIncome();
  assert.deepEqual(values.get("A12:B12"), [[0.05, 0.015]]);
  assert.deepEqual(blocks["BL1:BM2"][0], annuityHeaders);
  assert.deepEqual(
    blocks["BL1:BM2"][1],
    ["A12", "B12"].map((cell) => `=IF(ISNUMBER(Income!${cell}),Income!${cell}*100,"")`),
  );
  values.set("A12:B12", [[0.06, 0.01]]);
  const block = blocks["AX1:BG2"];
  const extra = blocks["BH1:BK2"];
  assert.deepEqual(extra[0], scenarioHeaders);
  assert.deepEqual(values.get("A9:D9"), [[23, 0.016, 0.3, 0.04]]);
  assert.deepEqual(
    extra[1].map((v) => v.match(/Income!(\w+)(?:\*100)?,""\)$/)?.[0]),
    ['Income!A9,"")', 'Income!B9*100,"")', 'Income!C9*100,"")', 'Income!D9*100,"")'],
  );
  values.set("A9:D9", [[15, 0, 0.2, 0.05]]);
  assert.deepEqual(block[0], incomeHeaders);
  assert.deepEqual(values.get("A6:C6"), [[0.03, 0.005, 4]]);
  assert.deepEqual(
    block[1].map((v) => v.match(/Income!(\w+)/)[1]),
    ["A2", "A3", "B2", "C2", "B3", "C3", "D3", "A6", "B6", "C6"],
  );
  assert.match(block[1][7], /A6\*100/);
  values.set("A6:C6", [[0.02, 0.01, 5]]);
  ctx.setupIncome();
  assert.deepEqual(values.get("A6:C6"), [[0.02, 0.01, 5]]);
  assert.deepEqual(values.get("A9:D9"), [[15, 0, 0.2, 0.05]]);
  assert.deepEqual(values.get("A12:B12"), [[0.06, 0.01]]);
  blocks["BL1:BM2"][0][0] = "Other";
  assert.throws(() => ctx.setupIncome(), /BL1:BM2 contains other data/);
  blocks["BL1:BM2"][0][0] = annuityHeaders[0];
  blocks["AX1:BG2"][0][0] = "Other";
  assert.throws(() => ctx.setupIncome(), /contains other data/);
});

test("income stages add only eligible wrappers and accrued benefits once", () => {
  const holdings = [
    ...rows,
    ...["SIPP", "Workplace pension", "Pension", "Other"].map((wrapper) => ({
      ...rows[0],
      wrapper,
      value: 1000,
    })),
  ];
  const result = incomeEstimate({ income, rows: holdings });
  assert.equal(result.isa, 400);
  assert.equal(result.pension, 120);
  assert.equal(result.combined, 520);
  assert.equal(result.totals.annual, 1120);
  assert.equal(result.totals.first, 620);
  assert.equal(result.totals.second, 500);
  const missing = incomeEstimate({ income, rows: [...rows, { ...holdings[2], missing: true }] });
  assert.equal(missing.isa, 400);
  assert.equal(missing.combined, null);
  assert.equal(missing.totals, null);
  const partial = incomeEstimate({ income: income.with(6, ""), rows: holdings });
  assert.equal(partial.combined, 520);
  assert.equal(partial.totals, null);
});

test("DC equivalent matches the first annual payment after real growth and a retirement crash", () => {
  const settings = ["23", "1.6", "30", "4"];
  const estimate = dcEquivalent(5000, settings);
  for (const invalid of [
    [],
    settings.with(0, "1.5"),
    settings.with(1, "-100"),
    settings.with(2, "100"),
    settings.with(3, "0"),
    settings.with(2, ""),
  ])
    assert.equal(dcEquivalent(5000, invalid), null);
  assert.equal(dcEquivalent(5000, ["0", "0", "20", "5"]).today.toFixed(2), "125000.00");
  assert.equal(estimate.today.toFixed(2), "123952.90");
  assert.equal(estimate.multiple.toFixed(1), "24.8");
  assert.equal(dcEquivalent(0, settings).today, 0);
  assert.equal(dcEquivalent(null, settings).today, null);
});

test("RVF uses accrued annual income without adding a lump sum", () => {
  assert.equal(rvfValuation(4321.25), 86425);
  assert.equal(rvfValuation(0), 0);
  assert.equal(rvfValuation(null), null);
});

test("DC scenario supports negative real growth and independent changes to all four inputs", () => {
  const result = dcEquivalent(4321.25, ["12", "-1.25", "25", "3.5"]);
  const firstWithdrawal = result.today * 0.9875 ** 12 * 0.75 * 0.035;
  assert.equal(firstWithdrawal.toFixed(2), "4321.25");
});

test("annuity discounts the purchase cost in real terms using only the shared pension and years", () => {
  const settings = ["23", "5", "1.5"];
  const estimate = annuityEquivalent(5000, settings);
  assert.equal(estimate.purchase, 100000);
  assert.equal(estimate.today.toFixed(2), "71003.71");
  assert.equal(estimate.multiple.toFixed(1), "14.2");
  assert.equal(annuityEquivalent(0, settings).today, 0);
  assert.equal(annuityEquivalent(null, settings).today, null);
  assert.equal(annuityEquivalent(100, ["0", "4", "2"]).today, 2500);
  assert.equal(annuityEquivalent(100, ["1", "5", "-20"]).today.toFixed(2), "2500.00");
  for (const invalid of [
    [],
    ["1", "0", "0"],
    ["1", "5", "-100"],
    ["", "5", "1"],
    ["0.5", "5", "1"],
    ["1", "5", "#REF!"],
    ["1", "101", "0"],
    ["1", "5", "101"],
  ])
    assert.equal(annuityEquivalent(100, invalid), null);
  const fields = [...income, "1", "", "", "", "5", "2"];
  const data = incomeEstimate({ income: fields, rows });
  assert.equal(data.dc, null);
  assert.equal(data.annuity.today.toFixed(2), "5882.35");
  assert.equal(incomeEstimate({ income: fields.with(10, "0"), rows }).annuity.today, 6000);
  assert.equal(data.totals.annual, 1000);
});

test("ISA and private withdrawals use independent balances and reconcile after rounding", () => {
  const isa = { ...rows[0], value: 1000.13 };
  const pension = { ...isa, wrapper: "SIPP", value: 2000.13 };
  const data = incomeEstimate({ income, rows: [isa, pension, rows[1]] });
  assert.equal(data.isaIncome.pot, 1000.13);
  assert.equal(data.privateIncome.pot, 2000.13);
  assert.deepEqual(
    data.isaIncome.rates.map((r) => r.annual),
    [30, 35, 40.01, 45.01],
  );
  assert.deepEqual(
    data.privateIncome.rates.map((r) => r.annual),
    [60, 70, 80.01, 90.01],
  );
  assert.equal(data.combined, 120.02);
  assert.equal(data.totals.annual, 720.02);
  const incomplete = incomeEstimate({ income, rows: [{ ...isa, missing: true }, pension] });
  assert.equal(incomplete.pension, 80.01);
  assert.equal(incomplete.isa, null);
  assert.equal(incomplete.totals, null);
});
