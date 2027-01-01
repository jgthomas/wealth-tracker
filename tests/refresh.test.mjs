import { portfolioHeaders, checkHeaders, column } from "../shared/current.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { appsScript } from "./apps-script.mjs";
import { parseSnapshotRows, parseSnapshot, portfolio } from "../dashboard/portfolio.ts";
import { annualFees } from "../dashboard/fees.ts";

const factsheet = readFileSync(new URL("./fixtures/factsheet.html", import.meta.url), "utf8");
const monday = "2024-02-26";
const tuesday = "2024-02-27";
const wednesday = "2024-02-28";
const thursday = "2024-02-29";

// Only formatting calls are ignored. Reads return copies so a missing setValues
// cannot accidentally pass by mutating the simulated workbook in memory.
function sheet(rows) {
  return {
    getLastRow: () => rows.length,
    getLastColumn: () => Math.max(0, ...rows.map((row) => row.length)),
    getMaxRows: () => 100,
    getMaxColumns: () => 49,
    setColumnWidth() {},
    setColumnWidths() {},
    deleteRows(r, n) {
      rows.splice(r - 1, n);
    },
    getSheetId: () => 1,
    setFrozenRows() {},
    autoResizeColumns() {},
    getDataRange: () => ({ getValues: () => structuredClone(rows) }),
    getRange(r, c, height, width) {
      if (typeof r === "string")
        return {
          setNumberFormat() {},
          setNote() {},
          setNotes() {},
          setDataValidation() {},
          setBackground() {
            return this;
          },
          setFontColor() {
            return this;
          },
          setFontWeight() {
            return this;
          },
        };
      return {
        getValue: () => rows[r - 1]?.[c - 1],
        getValues: () =>
          Array.from({ length: height }, (_, i) =>
            Array.from({ length: width }, (_, j) => rows[r - 1 + i]?.[c - 1 + j] ?? ""),
          ),
        clearContent() {
          this.setValues(Array.from({ length: height }, () => Array(width).fill("")));
        },
        setValues(values) {
          assert.equal(values.length, height);
          values.forEach((row, i) => {
            assert.equal(row.length, width);
            const target = (rows[r - 1 + i] ??= []);
            row.forEach((value, j) => {
              target[c - 1 + j] = structuredClone(value);
            });
          });
          return this;
        },
        setBackground() {
          return this;
        },
        setFontColor() {
          return this;
        },
        setFontWeight() {
          return this;
        },
      };
    },
  };
}

function response(body, status = 200) {
  return {
    getResponseCode: () => status,
    getContentText: () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
}

function tracker() {
  const app = appsScript();
  const state = { day: monday, bids: new Map([[monday, "325.50p"]]), requests: [] };
  const headers = structuredClone(app.trackerHeaders_());
  const data = {
    Accounts: [
      headers.Accounts,
      ["p1", "a1", "North", "ISA", "", "u1", "ISA"],
      ["p2", "a2", "North", "SIPP", "", "u2", "Pension"],
      ["p3", "a3", "South", "Workplace pension", "", "u1", "Pension"],
    ],
    Owners: [headers.Owners, ["u1", "Alex", "blue", 1], ["u2", "Robin", "pink", 2]],
    Instruments: [
      headers.Instruments,
      ...["A", "B"].map((id) => [
        id,
        id,
        "",
        "",
        id,
        "LSE",
        "GBP",
        id === "A" ? "GBX" : "GBP",
        "London Stock Exchange",
        id + ".L",
        "Official close",
      ]),
      [
        "F",
        "Example",
        "TEST00000001",
        "FAKE001",
        "",
        "",
        "GBP",
        "GBP",
        "Fidelity UK",
        "TEST00000001",
        "Last buy/sell",
        "",
        "",
        "",
        "Daily",
        false,
        "",
        "example",
      ],
      [
        "P",
        "Example pension",
        "TEST00000002",
        "FAKE002",
        "",
        "",
        "GBP",
        "GBX",
        "Royal London",
        "FAKE002",
        "Bid",
        "",
        "",
        "",
        "Daily",
        true,
        "fictional-guid",
      ],
    ],
    Holdings: [
      headers.Holdings,
      ["p1", "A", monday, 100],
      ["p2", "B", monday, 20],
      ["p2", "F", monday, 12.5],
      ["p3", "P", monday, 1000],
    ],
    Balances: [
      ["Portfolio ID", "Effective date", "Cash GBP", "Pending SIPP relief GBP"],
      ["p1", monday, 125, ""],
      ["p2", monday, "", 75],
    ],
    Fees: [
      headers.Fees,
      ["Platform", "North", 0.002, 0, "", 0, "Separate"],
      ["Platform", "South", 0.004, "", "", 0.001, "All-in"],
      ...["A", "B", "F"].map((id) => ["Fund", id, 0.001]),
    ],
    Prices: [headers.Prices],
    Current: [],
    RefreshLog: [],
  };
  const book = { getUrl: () => "fixture", getSheetByName: (name) => sheet(data[name]) };
  app.trackerBook_ = () => book;
  app.SpreadsheetApp = { flush() {} };
  app.LockService = { getUserLock: () => ({ waitLock() {}, releaseLock() {} }) };
  app.Utilities.formatDate = () => state.day;
  app.PropertiesService = { getScriptProperties: () => ({ getProperty: () => "fixture" }) };
  app.UrlFetchApp = {
    fetch(url, options) {
      const { hostname, searchParams, pathname } = new URL(url);
      if (hostname === "apidata.londonstockexchange.com") {
        const ric = searchParams.get("ric");
        assert.ok(["A.L", "B.L"].includes(ric));
        const pence = ric === "A.L";
        return response({
          data: {
            RIC: "/" + ric,
            CURRENCY: pence ? "GBX" : "GBP",
            OFF_CLS_DT: "26 February 2024",
            OFF_CLOSE: pence ? "1234" : "50",
          },
        });
      }
      if (hostname === "www.fidelity.co.uk") {
        assert.ok(pathname.endsWith("/TEST00000001-example/price-and-performance"));
        return response(factsheet);
      }
      assert.equal(hostname, "investmentdesktop.fundslibrary.net");
      const { Filter } = JSON.parse(options.payload);
      const date = Filter.filters[0].fieldValue;
      state.requests.push([date, Filter.search.fieldValue]);
      const returned = state.returnToday ? state.day : date;
      const bidPrice = state.bids.get(returned);
      if (!bidPrice) return response({}, 503);
      const row = {
        name: "Example pension",
        sedol: "FAKE002",
        guid: "fictional-guid",
        priceDate: returned.split("-").reverse().join("/"),
        bidPrice,
        offerPrice: "350.00p",
      };
      return response({ layouts: [{ layout: { contents: [row] } }] });
    },
  };
  return { app, state, data };
}

function dashboard(rows, formatted) {
  const values = structuredClone(rows);
  if (formatted) {
    const gbp = (n) =>
      "£" + n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    values[0][1] = gbp(values[0][1]);
    for (const row of values.slice(2)) {
      if (row[6] !== "") row[6] = "£" + row[6].toFixed(6);
      row[7] = gbp(row[7]);
      for (let i = 18; i < 22; i++) if (row[i] !== "") row[i] = (row[i] * 100).toFixed(6) + "%";
    }
  }
  // Exercise native Sheets values and the separately formatted export.
  return (formatted ? parseSnapshot(Papa.unparse(values)) : parseSnapshotRows(values)).rows;
}

test("provider responses through persisted Prices and Current to both dashboard inputs", () => {
  const { app, state, data } = tracker();
  app.refreshTracker();
  assert.deepEqual(data.Current[1].slice(0, portfolioHeaders.length), [...portfolioHeaders]);
  assert.deepEqual(data.Current[0].slice(column.checks, column.end), [...checkHeaders]);
  assert.equal(data.Current[0][column.fullLabel], "Full refresh");
  assert.equal(data.Current[0][column.etfLabel], "ETF refresh");
  assert.deepEqual(state.requests, [
    [monday, "FAKE002"],
    [tuesday, "FAKE002"],
  ]);
  assert.deepEqual(
    data.Prices.slice(1).map((r) => r.slice(0, 7)),
    [
      ["A", monday, 1234, "GBP", "GBX", 12.34, "London Stock Exchange"],
      ["B", monday, 50, "GBP", "GBP", 50, "London Stock Exchange"],
      ["F", monday, 20, "GBP", "GBP", 20, "Fidelity UK"],
      ["P", monday, 325.5, "GBP", "GBX", 3.255, "Royal London"],
    ],
  );
  assert.equal(data.Current[0][1], 5939);
  for (const formatted of [false, true]) {
    const rows = dashboard(data.Current, formatted);
    assert.deepEqual(
      rows.map((r) => [r.symbol, r.value]),
      [
        ["A", 1234],
        ["B", 1000],
        ["F", 250],
        ["P", 3255],
        ["Cash", 125],
        ["Pending tax relief", 75],
      ],
    );
    const view = portfolio(rows);
    assert.equal(view.total, 5939);
    assert.equal(view.invested, 5739);
    assert.equal(portfolio(rows, "Alex").total, 4614);
    assert.equal(portfolio(rows, "Robin").total, 1325);
    assert.deepEqual(
      view.providers.map((p) => p.value),
      [3255, 2684],
    );
    const fees = annualFees(rows);
    assert.equal(fees.complete, true);
    assert.ok(Math.abs(fees.gross - 20.472) < 1e-9);
    assert.ok(Math.abs(fees.net - 17.217) < 1e-9);
  }
});

test("forward pension bid is withdrawn, excluded on recalculation, confirmed, then survives outage", () => {
  const { app, state, data } = tracker();
  const price = (day) => data.Prices.find((r) => r[0] === "P" && r[1] === day);
  const pension = () => data.Current.find((r) => r[3] === "P").slice(5, 9);
  state.bids.set(tuesday, "330.00p");
  app.refreshTracker();
  assert.equal(price(tuesday)[8], "FORWARD_DATED");
  assert.deepEqual(pension(), [tuesday, 3.3, 3300, "Forward-dated bid"]);

  // Tomorrow now returns today’s row with HTTP 200, not a valid forward quote.
  state.returnToday = true;
  state.bids.delete(tuesday);
  app.refreshTracker();
  assert.equal(price(tuesday)[8], "UNCONFIRMED_FORWARD");
  assert.deepEqual(pension(), [monday, 3.255, 3255, "Current"]);
  state.day = tuesday;
  app.recalculateTracker();
  assert.deepEqual(pension(), [monday, 3.255, 3255, "Earlier price — review"]);

  state.returnToday = false;
  state.bids.set(tuesday, "331.00p");
  app.refreshTracker();
  assert.equal(price(tuesday)[8], "MATCH");
  assert.equal(data.Prices.filter((r) => r[0] === "P" && r[1] === tuesday).length, 1);
  assert.deepEqual(pension(), [tuesday, 3.31, 3310, "Current"]);

  state.day = wednesday;
  state.bids.clear();
  const before = data.Current[0][5];
  app.refreshTracker();
  assert.equal(data.Current[0][5], before);
  assert.equal(data.RefreshLog.at(-1)[8], "Failed");
  assert.deepEqual(pension(), [tuesday, 3.31, 3310, "Earlier price — review"]);
  app.recalculateTracker();
  assert.deepEqual(pension(), [tuesday, 3.31, 3310, "Earlier price — review"]);

  state.day = thursday;
  state.bids.set(thursday, "332.00p");
  app.refreshTracker();
  assert.deepEqual(pension(), [thursday, 3.32, 3320, "Current"]);
});

test("a corrupted provider conversion is isolated and cannot replace a verified quote", () => {
  const { app, data } = tracker();
  app.refreshTracker();
  const previous = structuredClone({ Prices: data.Prices, Current: data.Current });
  const fetch = app.marketPrices_;
  app.marketPrices_ = (funds, mode) => {
    const quotes = fetch(funds, mode);
    quotes[0].priceGBP = quotes[0].price;
    return quotes;
  };
  app.refreshTracker();
  assert.deepEqual(data.Prices[1], previous.Prices[1]);
  assert.deepEqual(data.Current[2], previous.Current[2]);
  assert.equal(data.RefreshLog.at(-4)[9], "GBP conversion mismatch");
  const checked = structuredClone(data.Current);
  data.Prices[1][5] = 1234;
  assert.throws(() => app.recalculateTracker(), /GBP conversion mismatch/);
  assert.deepEqual(data.Current, checked);
});

test("one failed market request preserves its old quote without blocking the other ETF or pension", () => {
  const { app, data, state } = tracker();
  app.refreshTracker();
  const old = structuredClone(data.Prices[1]);
  const firstCheck = JSON.parse(data.Current[1][39]).find((item) => item.id === "A");
  const original = app.UrlFetchApp.fetch;
  app.UrlFetchApp.fetch = (url, opts) => {
    if (url.includes("ric=A.L")) return response({}, 503);
    if (url.includes("ric=B.L"))
      return response({
        data: { RIC: "/B.L", CURRENCY: "GBP", OFF_CLS_DT: "27 February 2024", OFF_CLOSE: "55" },
      });
    return original(url, opts);
  };
  state.day = tuesday;
  state.bids.set(tuesday, "329.00p");
  app.refreshTracker();
  assert.deepEqual(data.Prices[1], old);
  assert.equal(data.Current[3][7], 1100);
  assert.equal(data.Current[5][7], 3290);
  assert.equal(data.RefreshLog.length, 9);
  const { quality } = parseSnapshot(Papa.unparse(data.Current));
  assert.equal(quality.investments.get("A").success, firstCheck.success);
  assert.equal(quality.investments.get("A").reason, "HTTP 503");
  assert.equal(quality.investments.get("B").result, "Large move");
  assert.equal(quality.investments.get("P").result, "Updated");
  app.refreshEtfs();
  assert.equal(JSON.parse(data.Current[1][39]).find((e) => e.id === "B").result, "Large move");
  assert.equal(data.RefreshLog.length, 11);
  assert.equal(state.requests.length, 4);
});

test("a first failed quote withholds the affected total while other owners remain available", () => {
  const { app, data } = tracker();
  const fetch = app.UrlFetchApp.fetch;
  app.UrlFetchApp.fetch = (url, options) =>
    url.includes("fidelity") ? response({}, 429) : fetch(url, options);
  app.refreshTracker();
  const snapshot = parseSnapshotRows(data.Current);
  assert.equal(portfolio(snapshot.rows).total, null);
  assert.equal(portfolio(snapshot.rows, "Alex").total, 4614);
  assert.equal(portfolio(snapshot.rows, "Robin").total, null);
  assert.equal(data.Prices.length, 4);
  app.UrlFetchApp.fetch = fetch;
  app.refreshTracker();
  assert.equal(portfolio(dashboard(data.Current, false)).total, 5939);
});

test("quarantine never enters Prices, an ordinary recovery clears it and an older quote cannot roll back", () => {
  const { app, data, state } = tracker();
  app.refreshTracker();
  state.day = tuesday;
  state.bids.set(tuesday, "200.00p");
  app.refreshTracker();
  assert.equal(data.RefreshLog.at(-1)[8], "Quarantined");
  assert.equal(data.Current[5][7], 3255);
  assert.equal(data.Prices.filter((row) => row[0] === "P").length, 1);
  state.bids.set(tuesday, "330.00p");
  app.refreshTracker();
  assert.equal(data.Current[5][7], 3300);
  const get = app.investmentQuote_;
  app.investmentQuote_ = (fund, mode) =>
    fund.id === "P" ? { ...get(fund, mode), priceDate: monday, price: 320, priceGBP: 3.2 } : get(fund, mode);
  app.refreshTracker();
  assert.equal(data.RefreshLog.at(-1)[8], "Older quote");
  assert.equal(data.Current[5][7], 3300);
});

test("audit expiry leaves Prices untouched and log failures cannot block refresh", () => {
  const { app, data, state } = tracker();
  app.refreshTracker();
  const prices = structuredClone(data.Prices);
  data.RefreshLog[1][0] = "2023-01-01T00:00:00.000Z";
  app.appendAudit_(app.trackerBook_(), [{ id: "X", attempt: new Date().toISOString() }]);
  assert.equal(data.RefreshLog.length, 5);
  assert.deepEqual(data.Prices, prices);
  data.RefreshLog[0][0] = "other data";
  state.bids.set(monday, "330.00p");
  app.refreshTracker();
  assert.equal(data.Current[5][7], 3300);
  assert.equal(data.RefreshLog.length, 5);
});

test("pending edits retain the snapshot while good prices are saved and applied after completion", () => {
  const { app, data, state } = tracker();
  app.refreshTracker();
  const book = app.trackerBook_();
  app.pendingEdit_(book, "Holdings", "Complete row 3");
  state.bids.set(monday, "330.00p");
  app.refreshTracker();
  assert.equal(data.Current[5][7], 3255);
  assert.equal(data.Prices.find((row) => row[0] === "P")[5], 3.3);
  assert.equal(parseSnapshot(Papa.unparse(data.Current)).quality.pending[0].name, "Holdings");
  app.pendingEdit_(book, "Holdings", "");
  app.recalculateTracker();
  assert.equal(data.Current[5][7], 3300);
  assert.equal(parseSnapshot(Papa.unparse(data.Current)).quality.pending.length, 0);
});

test("a failed daily fund advances only the successful ETF refresh timestamp", () => {
  const { app, data } = tracker();
  app.refreshTracker();
  const old = "2024-02-25T12:00:00.000Z";
  data.Current[0][5] = data.Current[0][7] = old;
  const original = app.investmentQuote_;
  app.investmentQuote_ = (fund, mode) => {
    if (fund.id === "F") throw Error("Daily quote unavailable");
    return original(fund, mode);
  };
  app.refreshTracker();
  assert.equal(data.Current[0][5], old);
  assert.ok(Date.parse(data.Current[0][7]) > Date.parse(old));
});

test("wrong, malformed or future ETF quotes cannot replace Prices or advance either timestamp", () => {
  const { app, data } = tracker();
  app.refreshTracker();
  const old = "2024-02-25T12:00:00.000Z";
  data.Current[0][5] = data.Current[0][7] = old;
  const original = app.investmentQuote_;
  const stored = structuredClone(data.Prices[1]);
  for (const change of [
    { symbol: "B" },
    { priceDate: "2024-02-30" },
    { priceDate: tuesday, status: "FORWARD_DATED" },
  ]) {
    app.investmentQuote_ = (fund, mode) => {
      const quote = original(fund, mode);
      return fund.id === "A" ? { ...quote, ...change } : quote;
    };
    app.refreshTracker();
    assert.deepEqual(data.Prices[1], stored);
    assert.equal(data.Current[0][5], old);
    assert.equal(data.Current[0][7], old);
    assert.equal(JSON.parse(data.Current[1][39]).find((e) => e.id === "A").result, "Failed");
  }
});

test("removing a holding clears obsolete investments without erasing adjacent cash data", () => {
  const { app, data } = tracker();
  app.refreshTracker();
  const last = data.Current.findLastIndex((row) => row[3]);
  data.Current[last][22] = "cash account";
  data.Holdings.pop();
  app.recalculateTracker();
  assert.deepEqual(data.Current[last].slice(0, 22), Array(22).fill(""));
  assert.equal(data.Current[last][22], "cash account");
});

test("workbook setup extends old headers, preserves balances and refuses conflicting columns", () => {
  const app = appsScript();
  const headers = structuredClone(app.trackerHeaders_());
  const data = { Accounts: [headers.Accounts.slice(0, 6), ["P", "A", "North", "ISA", "", "owner"]] };
  const book = {
    getUrl: () => "fixture",
    getSheetByName: (name) => data[name] && sheet(data[name]),
    insertSheet(name) {
      assert.equal(data[name], undefined);
      data[name] = [];
      return sheet(data[name]);
    },
  };
  const properties = new Map([["trackerSpreadsheetId", "fixture"]]);
  app.PropertiesService = { getUserProperties: () => ({ getProperty: (key) => properties.get(key) }) };
  let releases = 0;
  app.LockService = {
    getUserLock: () => ({
      waitLock() {},
      releaseLock() {
        releases++;
      },
    }),
  };
  app.SpreadsheetApp = {
    openById(id) {
      assert.equal(id, "fixture");
      return book;
    },
    flush() {},
    newDataValidation: () => ({
      requireValueInRange() {
        return this;
      },
      setAllowInvalid(value) {
        assert.equal(value, false);
        return this;
      },
      build() {
        return {};
      },
    }),
  };
  app.setupTracker();
  for (const [name, row] of Object.entries(headers)) assert.deepEqual(data[name][0], row);
  assert.deepEqual(data.Balances[1], ["P", "", "", ""]);
  data.Balances[1] = ["P", monday, 12, 0];
  const snapshot = structuredClone(data);
  app.setupTracker();
  assert.deepEqual(data, snapshot);
  data.Accounts[0][1] = "Wrong";
  assert.throws(() => app.setupTracker(), /Unexpected column order in Accounts/);
  data.Accounts[0][1] = "";
  assert.throws(() => app.setupTracker(), /unnamed columns in Accounts/);
  data.Accounts[0] = headers.Accounts;
  data.Balances[0][2] = "Wrong";
  assert.throws(() => app.setupTracker(), /Balances column headings/);
  assert.deepEqual(data.Balances[1], snapshot.Balances[1]);
  assert.equal(releases, 5);
});

test("instrument configuration requires unique IDs and explicit boolean forward permission", () => {
  const app = appsScript();
  const rows = [["ID"], ["", ""], ["X", "Example"]];
  const book = { getSheetByName: () => sheet(rows) };
  for (const input of ["TRUE", 1, false, true]) {
    rows[2][15] = input;
    assert.equal(app.instruments_(book).get("X").forward, input === true);
  }
  rows.push(["X", "Other"]);
  assert.throws(() => app.instruments_(book), /duplicate ID/);
  rows[3] = ["", "Other"];
  assert.throws(() => app.instruments_(book), /Missing or duplicate ID/);
});

test("duplicate and invalid stored dates abort before a request or write", () => {
  const { app, data, state } = tracker();
  app.refreshTracker();
  const before = structuredClone(data.Current);
  state.requests.length = 0;
  const row = data.Prices[1].slice();
  data.Prices.push(row);
  assert.throws(() => app.refreshTracker(), /Duplicate price/);
  row[1] = "2024-02-30";
  assert.throws(() => app.refreshTracker(), /Invalid tracker date/);
  assert.deepEqual(state.requests, []);
  assert.deepEqual(data.Current, before);
});

test("pension retrieval rejects non-success status even with an otherwise usable response", () => {
  const { app } = tracker();
  const fetch = app.UrlFetchApp.fetch;
  app.UrlFetchApp.fetch = (url, options) => ({ ...fetch(url, options), getResponseCode: () => 503 });
  assert.throws(() => app.getRoyalLondonPrice(monday), /FundsLibrary HTTP 503/);
});

test("audit writes preserve zeros, escape formula text and trim only expired batches", () => {
  const { app } = tracker();
  const cutoff = "2025-01-01T00:00:00.000Z";
  const rows = [["header"], ...Array.from({ length: 501 }, () => ["2024-12-31"]), [cutoff]];
  const log = sheet(rows);
  const growth = [];
  log.getMaxRows = () => 503;
  log.insertRowsAfter = (start, count) => growth.push([start, count]);
  app.auditSheet_ = () => log;
  app.appendAudit_(
    {},
    [
      {
        attempt: "2026-01-01",
        id: "=X",
        group: "Crypto",
        source: "Fixture",
        previous: 0,
        candidate: 0,
        movement: 0,
        result: "Failed",
        reason: "=Y",
        ms: 5,
      },
    ],
    new Date("2026-01-01T00:00:00Z"),
  );
  assert.deepEqual(growth, [[503, 500]]);
  assert.deepEqual(rows, [
    ["header"],
    [cutoff],
    ["2026-01-01", "Crypto", "'=X", "Fixture", "", 0, 0, 0, "Failed", "'=Y", 5, ""],
  ]);
});
