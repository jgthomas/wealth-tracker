import { cryptoHeaders, column } from "../shared/current.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { appsScript } from "./apps-script.mjs";
import { cryptoForOwner, parseSnapshot } from "../dashboard/portfolio.ts";

const csv = readFileSync(new URL("../dashboard/public/sample.csv", import.meta.url), "utf8");
const pair = { base: "LUM", token: "sLUM", ids: ["lumen", "staked-lumen"] };
const stamp = "2026-12-29T12:00:00.000Z";
const legacy = ["Alex", "LUM", 1.25, "sLUM", 2.5, 1800, 2050, 1.16, stamp, "OK"];
const titles =
  "Crypto owner|Base|Base units|Token|Token units|Base GBP|Token GBP|Redemption rate|Oldest quote UTC|Feed status".split(
    "|",
  );

test("family combines assets across owners without adding unrelated assets to redemption", () => {
  const { crypto } = parseSnapshot(csv);
  const alex = cryptoForOwner(crypto, "Alex");
  assert.deepEqual(
    alex.assets.map((a) => a.units),
    [1.25, 2.5],
  );
  assert.equal(alex.value, 7375);
  assert.equal(alex.equivalent, 4.15);
  assert.equal(cryptoForOwner(crypto, "Robin").equivalent, null);
  assert.equal(cryptoForOwner(crypto, "Sam"), null);
  assert.equal(cryptoForOwner(crypto).value, 7975);
  const family = cryptoForOwner([...crypto, { ...crypto[0], owner: "Robin", units: 1 }]);
  assert.equal(family.assets.length, 3);
  assert.equal(family.value, 9775);
  assert.equal(family.equivalent, 5.15);
  assert.ok(cryptoForOwner([...crypto, crypto[0]]).error);
});

test("legacy, sparse and tiny unformatted quantities survive the Current boundary", () => {
  const lines = Papa.parse(csv.trim()).data.map((row) => row.slice(0, 28));
  assert.equal(parseSnapshot(Papa.unparse(lines)).crypto, null);
  lines[0].push(...titles);
  lines[1].push(...legacy);
  const view = cryptoForOwner(parseSnapshot(Papa.unparse(lines)).crypto);
  assert.equal(view.value, 7375);
  assert.equal(view.equivalent, 4.15);
  const extra = [...Array(28).fill(""), "Robin", "XYZ", 1e-8, "example", 1e-7, 1e-15, stamp, "OK", "", ""];
  const records = parseSnapshot(csv.trim() + "\n" + Papa.unparse([extra])).crypto;
  assert.equal(records.at(-1).units, 1e-8);
});

test("migration keeps both quantities and rejects duplicate or conflicting identities", () => {
  const ctx = appsScript();
  const rows = ctx.migrateCrypto_(legacy, pair);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [
    ["Alex", "LUM", 1.25, "lumen"],
    ["Alex", "sLUM", 2.5, "staked-lumen"],
  ]);
  assert.throws(() => ctx.migrateCrypto_([...legacy.slice(0, 4), ""], pair));
  const check = (row) => ctx.cryptoInputs_([...rows, row], ["Alex", "Robin"], pair);
  assert.throws(() => check(rows[0]));
  assert.throws(() => check(["Robin", "LUM", 1, "other"]));
  assert.throws(() => check(["Robin", "OTHER", 1, "lumen"]));
  assert.throws(() => check(["Unknown", "XYZ", 1, "xyz"]));
  assert.throws(() => check(["Robin", "XYZ", -1, "xyz"]));
  assert.equal(check(["Robin", "LUM", 0, "lumen"]).length, 3);
});

test("a bad quote or failed redemption does not replace other market prices", () => {
  const ctx = appsScript();
  const prices = { a: { gbp: 10, last_updated_at: 1000 }, b: { gbp: 11, last_updated_at: 1100 } };
  const rpc = [
    { id: 2, result: { timestamp: "0x44c" } },
    { id: 1, result: "0x" + 1200000000000000000n.toString(16).padStart(64, "0") },
  ];
  const quote = () => ctx.cryptoQuotes_(["a", "b"], prices, rpc, 1200000, "b");
  assert.equal(quote().get("b").rate, 1.2);
  prices.a.last_updated_at = 1;
  assert.equal(quote().has("a"), false);
  rpc.pop();
  assert.equal(quote().get("b").status, "Redemption unavailable");
  assert.equal(quote().get("b").price, 11);
  delete prices.b;
  assert.equal(quote().size, 0);
});

test("setup backs up the pair once, edits reuse prices, and deleted holdings leave Current", () => {
  const ctx = appsScript();
  const state = { source: [titles, legacy], current: [titles, legacy], backups: 0, requests: [] };
  const chain = new Proxy({}, { get: () => () => chain });
  const sheet = {
    getDataRange: () => ({ getValues: () => state.source }),
    getLastRow: () => state.source.length,
    getMaxRows: () => 100,
    setFrozenRows() {},
    setColumnWidths() {},
    setColumnWidth() {},
    copyTo() {
      state.backups++;
      return chain;
    },
    getRange(ref, col) {
      const range = Object.create(null);
      range.setValues = (values) => {
        if (ref === "A1:J3") state.source = values.map((r) => [...r]);
        else if (ref === "A1:J1") state.source[0] = values[0];
        else {
          assert.equal(col, 5);
          values.forEach((r, i) => (state.source[i + 1] = [...state.source[i + 1].slice(0, 4), ...r]));
        }
        return chain;
      };
      return new Proxy(range, { get: (obj, k) => obj[k] || (() => chain) });
    },
  };
  const output = {
    getMaxRows: () => 100,
    getMaxColumns: () => 38,
    getLastRow: () => state.current.length,
    getRange: (r, c) =>
      r === 1 && c === column.crypto + 1
        ? {
            getValues: () => state.current,
            setValues: (v) => {
              state.current = v;
            },
          }
        : chain,
  };
  const checks = new Map();
  ctx.qualityState_ = () => checks;
  ctx.saveQuality_ = () => {};
  ctx.trackerBook_ = () => ({ getSheetByName: (name) => (name === "Current" ? output : sheet) });
  ctx.cryptoConfig_ = () => pair;
  ctx.tableRows_ = () => [
    [1, "Alex"],
    [2, "Robin"],
  ];
  ctx.LockService = { getUserLock: () => chain };
  ctx.SpreadsheetApp = chain;
  ctx.fetchCrypto_ = (ids) => {
    state.requests.push([...ids]);
    return new Map(
      ids.map((id) => [id, { price: id === "lumen" ? 1800 : 2050, stamp, status: "OK", rate: 1.16 }]),
    );
  };
  ctx.updateCrypto_("setup");
  ctx.updateCrypto_("setup");
  assert.deepEqual([...state.current[0]], [...cryptoHeaders]);
  assert.equal(state.backups, 1);
  assert.equal(state.current[1][5], 2250);
  assert.equal(state.current[2][5], 5125);
  state.source[1][2] = 2;
  state.source.push(["Robin", "LUM", 3, "lumen", "", "", "", "", "", ""]);
  ctx.updateCrypto_("edit");
  assert.equal(state.requests.length, 2);
  assert.equal(state.current[1][5], 3600);
  assert.equal(state.current[3][5], 5400);
  state.source.push(["Robin", "ORB", 1, "orbit", "", "", "", "", "", ""]);
  ctx.updateCrypto_("edit");
  assert.deepEqual(state.requests.at(-1), ["lumen", "staked-lumen", "orbit"]);
  state.source[4].fill("", 0, 4);
  ctx.updateCrypto_("edit");
  assert.ok(state.current[4].every((v) => v === ""));
  ctx.fetchCrypto_ = () => new Map();
  ctx.refreshCrypto();
  assert.equal(checks.get("lumen").result, "Failed");
  assert.equal(state.current[1][5], 3600);
  assert.equal(state.current[1][7], "Refresh failed");
  assert.equal(state.source[1][2], 2);
});

test("market and redemption timestamps accept the exact freshness limits independently", () => {
  const ctx = appsScript();
  const raw = "0x" + 1250000000000000000n.toString(16).padStart(64, "0");
  for (const [seconds, valid] of [
    [1099, false],
    [1100, true],
    [2060, true],
    [2061, false],
  ]) {
    const prices = { a: { gbp: 10, last_updated_at: seconds }, b: { gbp: 12, last_updated_at: 2000 } };
    const rpc = [
      { id: 1, result: raw },
      { id: 2, result: { timestamp: "0x" + seconds.toString(16) } },
    ];
    for (const responses of [rpc, [...rpc].reverse()]) {
      const quotes = ctx.cryptoQuotes_(["a", "b"], prices, responses, 2000000, "b");
      assert.equal(quotes.has("a"), valid);
      assert.equal(quotes.get("b").price, 12);
      assert.equal(quotes.get("b").rate, valid ? 1.25 : 0);
      assert.equal(quotes.get("b").status, valid ? "OK" : "Redemption unavailable");
    }
  }
});

test("malformed contract replies cannot inflate market value or invent a redemption rate", () => {
  const ctx = appsScript();
  for (const result of ["0x1", "0x" + "0".repeat(64), "0x" + "z".repeat(64), null]) {
    const rpc = [
      { id: 1, result },
      { id: 2, result: { timestamp: "0x7d0" } },
    ];
    const quotes = ctx.cryptoQuotes_(["b"], { b: { gbp: 12, last_updated_at: 2000 } }, rpc, 2000000, "b");
    assert.equal(quotes.get("b").price, 12);
    assert.equal(quotes.get("b").status, "Redemption unavailable");
    assert.equal(quotes.get("b").rate, 0);
  }
});
