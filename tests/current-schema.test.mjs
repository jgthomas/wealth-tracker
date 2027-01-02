import test from "node:test";
import assert from "node:assert/strict";
import { appsScript } from "./apps-script.mjs";
import {
  column,
  currentRange,
  incomeHeaders,
  houseRangeHeaders,
  annuityHeaders,
  scenarioHeaders,
  cashHeaders,
  portfolioHeaders,
} from "../shared/current.ts";
import { parseSnapshotRows } from "../dashboard/portfolio.ts";

test("Current blocks fit the exact read-only Worker range", () => {
  assert.equal(currentRange, "Current!A:BP");
  assert.equal(column.end, 26 + 23);
  assert.equal(
    column.end +
      incomeHeaders.length +
      scenarioHeaders.length +
      annuityHeaders.length +
      houseRangeHeaders.length,
    2 * 26 + 16,
  );
  assert.equal(column.expensesLabel, portfolioHeaders.length);
  assert.equal(column.owners + 2, column.crypto);
});

// Capture the real writers' destinations and values. Do not simulate formula evaluation.
function workbook() {
  const ctx = appsScript();
  const chain = new Proxy({}, { get: () => () => chain });
  const writes = new Map();
  function range(ref) {
    return {
      isBlank: () => true,
      getValues: () => [Array(6).fill("")],
      setValues(values) {
        writes.set(ref, structuredClone(values));
        return chain;
      },
    };
  }
  const output = {
    getMaxColumns: () => 68,
    getLastRow: () => 2,
    setColumnWidths() {},
    setColumnWidth() {},
    getRange(ref, c, h, w) {
      if (typeof ref === "number") return range([ref, c, h, w].join(","));
      if (["AX4:AY5", "W1:X1", "Y1:AB1", "AM1:AM2", "BN1:BP5"].includes(ref)) return range(ref);
      return chain;
    },
  };
  const house = {
    getLastRow: () => 0,
    setColumnWidths() {},
    setFrozenRows() {},
    getRange(ref) {
      return ["B2:C2", "D1:D2", "A5:C9", "E1:E2", "A6:A9"].includes(ref) ? range(ref) : chain;
    },
  };
  const cash = {
    getLastRow: () => 2,
    getRange: () => ({
      isBlank: () => false,
      getValues: () => [
        ["Current spending GBP/month", "Cut back GBP/month", "Bills only GBP/month"],
        [125, 90.75, 50],
      ],
    }),
    getDataRange: () => ({
      getValues: () => [[...cashHeaders], ["c1", "Bank", "Alex", "2024-02-29", 375, "#abcdef"]],
    }),
  };
  ctx.LockService = { getUserLock: () => chain };
  ctx.SpreadsheetApp = chain;
  ctx.trackerBook_ = () => ({
    getSheetByName: (name) => ({ Current: output, Cash: cash, House: house })[name],
  });
  ctx.houseOwners_ = () => ["Alex", "Robin"];
  ctx.tableRows_ = () => [
    [1, "Alex"],
    [2, "Robin"],
  ];
  return { ctx, writes, output, house, cash };
}

test("cash and house writers use the expected Current slots without overlapping", () => {
  const { ctx, writes } = workbook();
  ctx.setupHouse();
  ctx.refreshCash();
  const summary = Array(column.end).fill("");
  summary.splice(0, 4, "Total value", 0, "As of", "2024-02-29");
  summary.splice(column.expensesLabel, 2, ...writes.get("W1:X1")[0]);
  const equity = writes.get("Y1:AB1")[0];
  assert.deepEqual(equity.slice(2), ["=House!B2", "=House!C2"]);
  assert.match(equity[1], /House!A2/);
  assert.match(equity[1], /INDEX\(BO2:BO5,BP2\)/);
  const block = writes.get("BN1:BP5");
  assert.deepEqual(block[0], houseRangeHeaders);
  assert.match(block[1][2], /MATCH\(House!E2/);
  assert.deepEqual(
    block.slice(1).map((row) => row[1]),
    [6, 7, 8, 9].map((i) => "=IF(ISNUMBER(House!C" + i + "),House!C" + i + ',"")'),
  );
  summary.splice(column.houseLabel, 4, equity[0], 200, ...writes.get("B2:C2")[0]);
  const dates = writes.get("AM1:AM2");
  assert.match(dates[1][0], /House!D2/);
  summary[column.houseDate] = dates[0][0];
  const [headers, balance] = writes.get([2, column.expensesLabel + 1, 2, cashHeaders.length].join(","));
  assert.deepEqual(headers, [...cashHeaders]);
  const columns = [...portfolioHeaders, ...headers];
  columns[column.houseDate] = "2024-02-29";
  const result = parseSnapshotRows([
    summary,
    columns,
    [...Array(portfolioHeaders.length).fill(""), ...balance],
    ...writes.get("AX4:AY5").map((row) => [...Array(column.end).fill(""), ...row]),
  ]);
  assert.equal(result.monthlyExpenses, 125);
  assert.equal(result.cutBackExpenses, 90.75);
  assert.equal(result.billsOnlyExpenses, 50);
  assert.equal(result.cash[0].value, 375);
  assert.deepEqual(result.house, { equity: 200, owners: ["Alex", "Robin"], date: "2024-02-29" });
});

test("writers reject reserved ranges containing unrelated values before overwriting them", () => {
  for (const [ref, pattern, writer] of [
    ["AX4:AY5", /AX4:AY5/, "refreshCash"],
    ["W1:X1", /W1:X1/, "refreshCash"],
    ["Y1:AB1", /Y1:AB1/, "setupHouse"],
    ["AM1:AM2", /AM1:AM2/, "setupHouse"],
    [2, /W:AB/, "refreshCash"],
  ]) {
    const { ctx, output, writes } = workbook();
    const getRange = output.getRange;
    output.getRange = (name, ...args) =>
      name === ref
        ? {
            isBlank: () => false,
            getValues: () => [["unrelated"]],
            getCell: () => ({ getValue: () => "unrelated" }),
          }
        : getRange(name, ...args);
    assert.throws(() => ctx[writer](), pattern);
    assert.equal(writes.size, 0);
  }
});
test("house setup rejects unknown or duplicate owners and incompatible existing columns", () => {
  const { ctx, house, writes } = workbook();
  for (const owners of [[], ["Alex", "Alex"], ["Alex", "Unknown"], ["", "Robin"]]) {
    ctx.houseOwners_ = () => owners;
    assert.throws(() => ctx.setupHouse(), /two distinct/);
  }
  ctx.houseOwners_ = () => ["Alex", "Robin"];
  house.getLastRow = () => 1;
  house.getRange = () => ({ getValue: () => "unrelated" });
  assert.throws(() => ctx.setupHouse(), /House already/);
  house.getLastRow = () => 0;
  house.getRange = () => ({ isBlank: () => false, getValue: () => "unrelated" });
  assert.throws(() => ctx.setupHouse(), /D1:D2/);
  assert.equal(writes.size, 0);
});

test("cash checks headers and incomplete edits preserve the previous snapshot", () => {
  const { ctx, cash, writes } = workbook();
  const getRange = cash.getRange;
  cash.getRange = () => ({ isBlank: () => false, getValues: () => [["other"], [1]] });
  assert.throws(() => ctx.refreshCash(), /H1:H2/);
  cash.getRange = getRange;
  cash.getDataRange = () => ({ getValues: () => [["other"]] });
  assert.throws(() => ctx.refreshCash(), /Cash headers/);
  const notices = [];
  const book = ctx.trackerBook_();
  ctx.trackerBook_ = () => ({ ...book, toast: (m) => notices.push(m) });
  ctx.pendingEdit_ = (_, name, message) => notices.push([name, message]);
  cash.getDataRange = () => ({ getValues: () => [cashHeaders, ["c1", "Bank", "Alex", "2024-02-29", ""]] });
  assert.equal(ctx.updateCash_(true), false);
  assert.deepEqual(notices, [["Cash", "Complete row 2"], "Complete Cash row 2 to update Current."]);
  assert.equal(writes.size, 0);
});
test("missing Current cannot be silently replaced by either writer", () => {
  const { ctx } = workbook();
  ctx.trackerBook_ = () => ({ getSheetByName: () => null });
  assert.throws(() => ctx.setupHouse(), /Create Current/);
  assert.throws(() => ctx.refreshCash(), /Create Current/);
});

test("cash rollover clears obsolete rows and preserves the one-penny expense boundary", () => {
  const { ctx, writes, output, cash } = workbook();
  const inserts = [];
  output.getMaxColumns = () => 25;
  output.insertColumnsAfter = (col, n) => inserts.push([col, n]);
  output.getLastRow = () => 5;
  const get = output.getRange;
  output.getRange = (r, c, h, w) => {
    const result = get(r, c, h, w);
    if (r === 2 && c === 23)
      result.getValues = () => [
        cashHeaders,
        ...Array.from({ length: h - 1 }, () => ["obsolete", "", "", "", "", ""]),
      ];
    return result;
  };
  const label = "Base expenses GBP/month";
  cash.setColumnWidths = () => {};
  const chain = new Proxy({}, { get: () => () => chain });
  cash.getRange = (ref) =>
    ref === "H1:J2"
      ? {
          getValues: () => [
            [label, "", ""],
            [0.01, "", ""],
          ],
        }
      : ref === "H1:J1"
        ? {
            setValues(values) {
              writes.set(ref, structuredClone(values));
              return chain;
            },
          }
        : chain;
  ctx.refreshCash();
  assert.deepEqual(inserts, [[25, 26]]);
  assert.deepEqual(writes.get("W1:X1"), [[label, 0.01]]);
  const rows = writes.get("2,23,4,6");
  assert.deepEqual(rows.slice(2), [Array(6).fill(""), Array(6).fill("")]);
  assert.equal(rows[1][4], 375);
});

test("house setup upgrades only compatible legacy headers and leaves existing owners alone", () => {
  const { ctx, house, writes, output } = workbook();
  const get = house.getRange;
  const headers = ["Home equity GBP", "Owner 1 (50%)", "Foreign column"];
  house.getLastRow = () => 2;
  house.getRange = (r, c) =>
    r === 1 ? { getValue: () => headers[c - 1] } : r === "B2:C2" ? { isBlank: () => false } : get(r);
  assert.throws(() => ctx.setupHouse(), /House already/);
  assert.equal(writes.size, 0);
  headers[2] = "Owner 2 (50%)";
  output.getMaxColumns = () => 38;
  const inserts = [];
  output.insertColumnsAfter = (col, n) => inserts.push([col, n]);
  ctx.setupHouse();
  assert.deepEqual(inserts, [[38, 30]]);
  assert.equal(writes.has("B2:C2"), false);
  assert.equal(writes.get("AM1:AM2")[0][0], "Home equity date");
});

test("Current rejects empty headers and unsafe cash precision and ignores unlabelled metadata", () => {
  const summary = Array(column.end).fill("");
  summary.splice(0, 4, "Total value", 0, "As of", "2024-02-29");
  const columns = [...portfolioHeaders, ...cashHeaders];
  const row = [...Array(portfolioHeaders.length).fill(""), "C", "Bank", "Alex", "2024-02-29", 1, ""];
  assert.throws(() => parseSnapshotRows([summary, columns]), /Current sheet/);
  for (const value of [1e-12, 90071992547410]) {
    row[portfolioHeaders.length + 4] = value;
    assert.throws(() => parseSnapshotRows([summary, columns, row]), /whole pence/);
  }
  row[portfolioHeaders.length + 4] = 1;
  summary[column.expenses] = 125;
  summary[column.full] = "2024-02-29";
  summary[column.etfs] = "2024-02-29";
  summary[column.since] = "2024-02-29";
  summary.splice(column.houseLabel, 4, "Other", 500, "Alex", "Robin");
  const read = () => parseSnapshotRows([summary, columns, row]);
  assert.equal(read().monthlyExpenses, null);
  assert.equal(read().house, null);
  assert.deepEqual(read().refresh, { since: "", full: "", etfs: "" });
  summary[column.houseLabel] = "Home equity GBP";
  for (const names of [
    ["Alex", " Alex "],
    ["", "Robin"],
  ]) {
    summary.splice(column.owners, 2, ...names);
    assert.equal(read().house, null);
  }
  summary[0] = "Unexpected";
  assert.throws(read, /Unrecognised Current summary/);
});

test("House selection reconciles with the summary even with negative or zero equity", () => {
  const summary = Array(68).fill("");
  summary.splice(0, 2, "Total value", 0);
  summary.splice(column.houseLabel, 4, "Home equity GBP", -100, "Alex", "Robin");
  summary.splice(65, 3, ...houseRangeHeaders);
  const rows = [[...portfolioHeaders], [], [], []];
  rows.forEach((row, i) => {
    row[65] = (i + 1) * 100;
    row[66] = i * 100 - 100;
  });
  rows[0][67] = 1;
  const read = () => parseSnapshotRows([summary, ...rows]).house;
  assert.equal(read().scenarios[0].equity, -100);
  rows[0][67] = 2;
  assert.throws(read, /does not match/);
  summary[column.equity] = 0;
  assert.equal(read().scenarios[1].selected, true);
  rows[1][66] = "";
  assert.throws(read, /does not match/);
  rows[0][67] = "";
  assert.equal(read().scenarios, undefined);
  for (const invalid of [5, "2.01", "0.00", "2e0"]) {
    rows[0][67] = invalid;
    assert.throws(read, /selected sale/);
  }
});

test("Local sales select latest unique standard terraces and semis on the exact street", () => {
  const ctx = appsScript();
  const sale = (id, date, type = "T", street = "HIGH ROAD", town = "TEST TOWN", category = "A") => [
    id,
    "250000",
    date,
    "",
    type,
    "",
    "",
    "",
    "",
    street,
    "",
    town,
    "",
    "",
    category,
  ];
  const rows = [
    sale("1", "2024-01-01"),
    sale("2", "2025-01-01", "S"),
    sale("2", "2025-01-01", "S"),
    sale("3", "2026-01-01"),
    sale("4", "2026-02-01", "D"),
    sale("5", "2026-03-01", "T", "HIGH ROAD EAST"),
    sale("6", "2026-04-01", "T", "HIGH ROAD", "OTHER"),
    sale("7", "2026-05-01", "T", "HIGH ROAD", "TEST TOWN", "B"),
  ];
  const read = (limit) =>
    Array.from(ctx.localSales_(rows, "HIGH ROAD", "TEST TOWN", limit), (row) => Array.from(row));
  assert.deepEqual(read(2), [
    ["2026-01-01", "Terraced", 250000],
    ["2025-01-01", "Semi-detached", 250000],
  ]);
  assert.equal(read(10).length, 3);
  let result;
  ctx.trackerBook_ = () => ({
    getSheetByName: () => ({
      getRange: () => ({
        getDisplayValues: () => [["High Road", "Test Town", "2"]],
        setValues: (data) => {
          result = data;
        },
      }),
    }),
  });
  ctx.Utilities.parseCsv = () => rows;
  let code = 503;
  ctx.UrlFetchApp = {
    fetch: (url) => {
      assert.match(url, /street=HIGH%20ROAD&town=TEST%20TOWN&limit=all/);
      return { getResponseCode: () => code, getContentText: () => "" };
    },
  };
  assert.throws(() => ctx.refreshLocalSales(), /503/);
  code = 200;
  ctx.refreshLocalSales();
  assert.equal(result.length, 12);
  assert.equal(result[2][0], "2026-01-01");
  assert.equal(result[4][0], "");
  const saved = result;
  rows.length = 0;
  assert.throws(() => ctx.refreshLocalSales(), /No matching/);
  assert.equal(result, saved);
});

test("Local sales accept Sheets day serials in CSV and raw Worker rows", () => {
  const summary = Array(68).fill("");
  summary.splice(0, 2, "Total value", 0);
  summary.splice(column.houseLabel, 4, "Home equity GBP", 100, "Alex", "Robin");
  for (const checked of [46389, "46389", "2027-01-02", "02/01/2027"]) {
    const rows = [summary, [...portfolioHeaders], [], [], []];
    rows[2][65] = "Local sales checked";
    rows[2][66] = checked;
    rows[3][65] = "Sale date";
    rows[4][65] = 46388;
    rows[4][66] = "Terraced";
    rows[4][67] = 200000;
    const local = parseSnapshotRows(rows).house.local;
    assert.equal(local.checked, "2027-01-02");
    assert.equal(local.sales[0].date, "2027-01-01");
  }
});
