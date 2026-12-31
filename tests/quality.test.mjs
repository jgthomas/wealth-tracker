import test from "node:test";
import assert from "node:assert/strict";
import { appsScript } from "./apps-script.mjs";
import { qualityReport, staleMarketDate, readQuality } from "../dashboard/quality.ts";

test("both directions warn at 10% and quarantine at 25% against the last accepted price", () => {
  const app = appsScript();
  for (const [candidate, result] of [
    [99, "Updated"],
    [109.99, "Updated"],
    [90.01, "Updated"],
    [110, "Large move"],
    [90, "Large move"],
    [124.99, "Large move"],
    [75.01, "Large move"],
    [125, "Quarantined"],
    [75, "Quarantined"],
    [10000, "Quarantined"],
    [1, "Quarantined"],
  ]) {
    const event = { group: "Investments", candidate, previous: 100 };
    assert.equal(
      app.assessQuote_(event, null, () => false),
      result !== "Quarantined",
    );
    assert.equal(event.result, result);
  }
});

test("one reviewed move permits only a fresh matching quote and expires after one use", () => {
  const app = appsScript();
  const properties = new Map();
  app.PropertiesService = {
    getUserProperties: () => ({
      setProperty: (k, v) => properties.set(k, v),
      getProperty: (k) => properties.get(k),
      deleteProperty: (k) => properties.delete(k),
    }),
  };
  const row = [new Date().toISOString(), "Investments", "X", "Fixture", "", 100, 140, 0.4, "Quarantined"];
  app.auditSheet_ = () => ({ getRange: () => ({ getValues: () => [row] }) });
  const approve = () =>
    app.approveQuote_({ value: "APPROVE", range: { getColumn: () => 12, getRow: () => 2, setValue() {} } });
  const event = { group: "Investments", id: "X", source: "Fixture", previous: 100, candidate: 140 };
  approve();
  assert.equal(app.assessQuote_({ ...event, candidate: 150 }), false);
  approve();
  assert.equal(app.assessQuote_(event), true);
  assert.equal(event.result, "Approved");
  assert.equal(app.assessQuote_({ ...event }), false);
  row[0] = "2020-01-01";
  assert.throws(approve, /24 hours/);
});

test("market staleness counts London weekdays across weekends and summer midnight", () => {
  assert.equal(staleMarketDate("2026-06-05", new Date("2026-06-09T22:59:00Z")), false);
  assert.equal(staleMarketDate("2026-06-05", new Date("2026-06-09T23:00:00Z")), true);
  assert.equal(staleMarketDate("2026-06-11", new Date("2026-06-09T23:00:00Z")), false);
});

test("quality is filtered by section and holdings, and falls back for old exports", () => {
  const app = appsScript();
  const summary = [...Array(39).fill(""), ...app.qualityHeaders_()];
  const cells = [
    ...Array(39).fill(""),
    JSON.stringify([
      { id: "A", result: "Updated" },
      { id: "B", result: "Failed" },
    ]),
    JSON.stringify([{ id: "coin", result: "Updated" }]),
    "",
    "",
    "",
    "",
    "",
    "",
    "Complete row 5",
  ];
  const quality = readQuality(summary, cells);
  const now = new Date("2026-01-01T12:00:00Z");
  const snapshot = {
    quality,
    rows: ["A", "B"].map((symbol) => ({ owner: symbol, symbol, date: "2026-01-01", units: 1 })),
    crypto: [{ owner: "A", id: "coin", stamp: "2026-01-01T10:30:00Z" }],
  };
  const report = (section, owner) => qualityReport(snapshot, section, owner, now);
  assert.equal(report("Investments", "A").items[0].warning, false);
  assert.equal(report("Investments", "").items.filter((i) => i.warning).length, 1);
  assert.equal(report("Investments", "").pending.length, 0);
  assert.equal(report("Cash", "").pending.length, 1);
  assert.equal(report("Crypto", "B").items.length, 0);
  assert.equal(report("Crypto", "A").items[0].warning, false);
  now.setSeconds(1);
  assert.equal(report("Crypto", "A").items[0].warning, true);
  assert.equal(readQuality([], []), null);
});

test("crypto accepts large market and redemption changes without movement alerts", () => {
  const app = appsScript();
  const cache = new Map([["x", ["Alex", "X", 5, "x", 100, 500, "2026-01-01", "OK", "Z", 2]]]);
  const checks = new Map(),
    events = [];
  const run = (price, rate) =>
    app
      .checkCrypto_(
        ["x"],
        { ids: ["z", "x"] },
        new Map([["x", { price, stamp: "2026-01-02", rate }]]),
        cache,
        checks,
        events,
        Date.now(),
      )
      .get("x");
  for (const [price, rate] of [
    [75, 1.5],
    [110, 3],
    [250, 0.5],
  ]) {
    const result = run(price, rate);
    assert.equal(result.price, price);
    assert.equal(result.rate, rate);
    assert.equal(result.status, "OK");
    assert.equal(checks.get("x").result, "Updated");
    assert.equal(checks.get("x:rate").result, "Updated");
  }
  assert.equal(cache.get("x")[2], 5);
  assert.equal(events.length, 6);
});

test("a transport failure for the contract preserves successful market prices", () => {
  const app = appsScript();
  app.PropertiesService = { getScriptProperties: () => ({ getProperty: () => null }) };
  app.UrlFetchApp = {
    fetch(url) {
      if (url === "rpc") throw Error("unavailable");
      return {
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({ x: { gbp: 12, last_updated_at: Math.floor(Date.now() / 1000) } }),
      };
    },
  };
  const quote = app.fetchCrypto_(["x"], { ids: ["z", "x"], rpc: "rpc" }).get("x");
  assert.equal(quote.price, 12);
  assert.equal(quote.status, "Redemption unavailable");
});

test("seeded portfolio balance rows are optional and an incomplete dated change is pending", () => {
  const app = appsScript();
  assert.equal(app.incompleteEdit_("Balances", ["P", "", "", ""]), false);
  assert.equal(app.incompleteEdit_("Balances", ["P", "2026-01-01", "", ""]), true);
  assert.equal(app.incompleteEdit_("Balances", ["P", "2026-01-01", 0, ""]), false);
});

test("quality setup preserves existing data, reruns safely and refuses unexpected cells", () => {
  const app = appsScript();
  let width = 39;
  const block = [Array(10).fill(""), Array(10).fill("")];
  const output = {
    getMaxColumns: () => width,
    insertColumnsAfter: (at, count) => {
      assert.equal(at, 39);
      width += count;
    },
    getRange: (r, c, h, w) => ({
      getValues: () => structuredClone(block),
      setValues: ([titles]) => {
        assert.deepEqual([r, c, h, w], [1, 40, 1, 10]);
        block[0] = structuredClone(titles);
      },
    }),
  };
  app.qualityBlock_(output);
  block[1][0] = "[]";
  assert.equal(app.qualityBlock_(output)[0], "[]");
  assert.equal(width, 49);
  block[0][5] = "Existing field";
  assert.throws(() => app.qualityBlock_(output), /other data/);
  assert.equal(block[0][5], "Existing field");
});

test("an unchanged week and a missed scheduled check are separate from an old effective date", () => {
  const check = {
    result: "Unchanged",
    attempt: "2026-06-12T06:00:00Z",
    fullAttempt: "2026-06-12T06:00:00Z",
    changed: "2026-06-01T12:00:00Z",
    etf: true,
  };
  const snapshot = {
    quality: { investments: new Map([["A", check]]), pending: [] },
    refresh: { since: "2026-05-01T00:00:00Z" },
    rows: [{ symbol: "A", date: "2026-06-12", units: 1 }],
  };
  const message = (time) => qualityReport(snapshot, "Investments", "", new Date(time)).items[0].message;
  assert.match(message("2026-06-12T15:00:00Z"), /Unchanged/);
  assert.match(message("2026-06-12T19:00:00Z"), /overdue/);
  assert.match(message("2026-06-17T19:00:00Z"), /Stale price/);
});

test("approval cannot be used against a different baseline, source or expired review", () => {
  const app = appsScript();
  const review = { source: "Feed", previous: 100, candidate: 130, expires: Date.now() + 10000 };
  app.PropertiesService = {
    getUserProperties: () => ({ getProperty: () => JSON.stringify(review), deleteProperty() {} }),
  };
  const event = { source: "Feed", previous: 100, candidate: 130 };
  assert.equal(app.consumeReview_({ ...event, previous: 101 }), false);
  assert.equal(app.consumeReview_({ ...event, source: "Other" }), false);
  review.expires = 1;
  assert.equal(app.consumeReview_(event), false);
});

test("manual sections and empty owner views have no price checks even with pending edits", () => {
  const snapshot = {
    quality: {
      pending: [{ name: "Owners", message: "Complete row 2" }],
      investments: new Map(),
      crypto: new Map(),
    },
    rows: [
      { owner: "A", manual: true },
      { owner: "A", units: 0 },
      { owner: "B", units: 1 },
    ],
    crypto: [
      { owner: "A", units: 0 },
      { owner: "B", units: 1 },
    ],
  };
  for (const section of ["Cash", "House", "Investments", "Crypto"]) {
    const report = qualityReport(snapshot, section, "A");
    assert.equal(report.items.length, 0);
    assert.equal(report.pending.length, 1);
  }
});

test("approval requires the exact workbook edit and a valid recent quarantine", () => {
  const app = appsScript();
  const now = Date.parse("2026-01-03T12:00Z");
  app.Date = class extends Date {
    static now() {
      return now;
    }
  };
  const entry = [new Date(now).toISOString(), "Investments", "X", "Feed", "", 100, 140, 0.4, "Quarantined"];
  let values = entry;
  let saved;
  app.auditSheet_ = () => ({
    getRange: (r, c, h, w) => {
      assert.deepEqual([r, c, h, w], [3, 1, 1, 12]);
      return { getValues: () => [values] };
    },
  });
  app.PropertiesService = {
    getUserProperties: () => ({
      setProperty: (key, json) => {
        saved = [key, JSON.parse(json)];
      },
    }),
  };
  const edit = (value = "APPROVE", column = 12, row = 3) =>
    app.approveQuote_({ value, range: { getColumn: () => column, getRow: () => row, setValue() {} } });
  edit("approve");
  edit("APPROVE", 11);
  edit("APPROVE", 12, 1);
  assert.equal(saved, undefined);
  for (const [index, bad] of [
    [1, "Crypto"],
    [8, "Updated"],
    [5, 0],
    [6, 0],
    [0, new Date(now - 86400000).toISOString()],
    [0, "invalid"],
  ]) {
    values = [...entry];
    values[index] = bad;
    assert.throws(() => edit(), /quarantined/);
    assert.equal(saved, undefined);
  }
  values = entry;
  edit();
  assert.deepEqual(saved, [
    "review:Investments:X",
    { previous: 100, candidate: 140, source: "Feed", expires: now + 86400000 },
  ]);
});

test("one-time approvals bind the source, baseline, expiry and both edges of the 1% tolerance", () => {
  const app = appsScript();
  const now = Date.now();
  app.Date = class extends Date {
    static now() {
      return now;
    }
  };
  const event = { group: "Investments", id: "X", source: "Feed", previous: 100, candidate: 200 };
  for (const [change, expires, expected] of [
    [{ source: "Other" }, now + 1, false],
    [{ previous: 99 }, now + 1, false],
    [{}, now - 1, false],
    [{ candidate: 198 }, now, true],
    [{ candidate: 202 }, now, true],
    [{ candidate: 197.99 }, now, false],
    [{ candidate: 202.01 }, now, false],
  ]) {
    const entries = new Map([
      ["review:Investments:X", JSON.stringify({ source: "Feed", previous: 100, candidate: 200, expires })],
    ]);
    app.PropertiesService = {
      getUserProperties: () => ({
        getProperty: (key) => entries.get(key),
        deleteProperty: (key) => entries.delete(key),
      }),
    };
    assert.equal(app.consumeReview_({ ...event, ...change }), expected);
    assert.equal(entries.size, 0);
  }
  assert.equal(
    app.assessQuote_(event, null, () => {
      throw Error("offline");
    }),
    false,
  );
  assert.equal(event.result, "Quarantined");
});

test("a repeated same-date warning persists until a new quote and failures keep the last success", () => {
  const app = appsScript();
  const state = new Map(),
    events = [];
  const first = {
    group: "Investments",
    id: "X",
    date: "2026-01-01",
    previous: 100,
    candidate: 112,
    result: "Large move",
    movement: 0.12,
    full: true,
  };
  const record = (change, accept = true) => {
    app.recordCheck_(
      state,
      events,
      { ...first, full: false, previous: 112, result: "Unchanged", movement: 0, ...change },
      accept,
      Date.now(),
    );
    return state.get("X");
  };
  const initial = record(first);
  const repeated = record({});
  assert.equal(repeated.result, "Large move");
  assert.equal(repeated.movement, 0.12);
  assert.equal(repeated.changed, initial.changed);
  assert.equal(repeated.fullAttempt, initial.attempt);
  assert.equal(events.at(-1).result, "Unchanged");
  const next = record({ date: "2026-01-02" });
  assert.equal(next.result, "Unchanged");
  assert.equal(next.movement, 0);
  const failed = record({ result: "Failed", candidate: undefined, date: "", reason: "HTTP 503" }, false);
  assert.equal(failed.success, next.success);
  assert.equal(failed.date, next.date);
  assert.equal(failed.changed, initial.changed);
  assert.equal(failed.reason, "HTTP 503");
});
