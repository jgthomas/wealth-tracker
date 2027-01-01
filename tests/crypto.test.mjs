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
  const fetch = ctx.fetchCrypto_;
  ctx.fetchCrypto_ = () => new Map([["lumen", { price: 1, stamp }]]);
  assert.throws(() => ctx.updateCrypto_("setup"), /Original Crypto sheet unchanged/);
  assert.deepEqual(state.source, [titles, legacy]);
  assert.equal(state.backups, 0);
  ctx.fetchCrypto_ = fetch;
  ctx.updateCrypto_("setup");
  ctx.updateCrypto_("setup");
  assert.deepEqual([...state.current[0]], [...cryptoHeaders]);
  assert.equal(state.backups, 1);
  assert.equal(state.current[1][5], 2250);
  assert.equal(state.current[2][5], 5125);
  assert.deepEqual([...state.current[2].slice(8)], ["LUM", 1.16]);
  assert.equal(state.current[1][8], "");
  const saved = structuredClone(state.current);
  state.source.push(["Alex", "ORB", "", "orbit"]);
  const notices = [];
  ctx.pendingEdit_ = (_, name, reason) => notices.push([name, reason]);
  assert.equal(ctx.updateCrypto_("refresh"), false);
  assert.deepEqual(notices, [["Crypto", "Complete columns A to D"]]);
  assert.deepEqual(structuredClone(state.current), saved);
  state.source.pop();
  state.current[0] = [...cryptoHeaders];
  state.current[0][3] = "Unrelated";
  assert.throws(() => ctx.updateCrypto_("edit"), /AC:AL/);
  state.current[0] = [...cryptoHeaders];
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

test("asset identities are reserved across owners even before either paired asset is held", () => {
  const app = appsScript();
  const read = (...rows) => app.cryptoInputs_(rows, ["Alex", "Robin"], pair);
  const first = ["Alex", "X.2", 1, "asset-2"];
  for (const [symbol, id] of [
    ["LUM", "other"],
    ["sLUM", "other"],
    ["X", "lumen"],
    ["X", "staked-lumen"],
    ["X.2", "other"],
    ["OTHER", "asset-2"],
    [" X", "other"],
    ["X/", "other"],
    ["X", "!other"],
    ["X", "other?"],
    ["", "other"],
    ["X", ""],
  ]) {
    assert.throws(() => read(first, ["Robin", symbol, 1, id]), /Crypto row 3/);
  }
  assert.deepEqual(structuredClone(read(first, ["", "", "", ""], ["Robin", "X.2", 0, "asset-2"])), [
    first,
    null,
    ["Robin", "X.2", 0, "asset-2"],
  ]);
});

test("market and redemption requests keep credentials, timestamps and failures separate", () => {
  const app = appsScript();
  app.Date = class extends Date {
    static now() {
      return 2000000;
    }
  };
  app.PropertiesService = {
    getScriptProperties: () => ({
      getProperty: (name) => (name === "COINGECKO_DEMO_KEY" ? "fixture" : null),
    }),
  };
  const config = { ...pair, rpc: "https://example.invalid/rpc", contract: "example", selector: "selector" };
  const market = {
    lumen: { gbp: 10, last_updated_at: 1900 },
    "staked-lumen": { gbp: 12, last_updated_at: 1950 },
  };
  const rpc = [
    { id: 1, result: "0x" + 1250000000000000000n.toString(16).padStart(64, "0") },
    { id: 2, result: { timestamp: "0x7d0" } },
  ];
  const calls = [];
  let marketCode = 200,
    rpcCode = 200;
  app.UrlFetchApp = {
    fetch: (url, options) => {
      calls.push([url, structuredClone(options)]);
      const contract = url === config.rpc;
      return {
        getResponseCode: () => (contract ? rpcCode : marketCode),
        getContentText: () => JSON.stringify(contract ? rpc : market),
      };
    },
  };
  const fetch = () => app.fetchCrypto_(pair.ids, config);
  const quotes = fetch();
  assert.equal(calls.length, 2);
  assert.equal(
    calls[0][0],
    "https://api.coingecko.com/api/v3/simple/price?ids=lumen,staked-lumen&vs_currencies=gbp&include_last_updated_at=true",
  );
  assert.deepEqual(calls[0][1].headers, { "x-cg-demo-api-key": "fixture" });
  const [url, options] = calls[1];
  assert.equal(url, config.rpc);
  assert.equal(options.headers, undefined);
  assert.equal(options.method, "post");
  assert.equal(options.contentType, "application/json");
  assert.deepEqual(JSON.parse(options.payload), [
    {
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to: config.contract, data: config.selector }, "latest"],
    },
    { jsonrpc: "2.0", id: 2, method: "eth_getBlockByNumber", params: ["latest", false] },
  ]);
  assert.equal(quotes.get("lumen").stamp, new Date(1900000).toISOString());
  assert.equal(quotes.get("lumen").rateStamp, "");
  const token = "staked-lumen";
  assert.equal(quotes.get(token).stamp, new Date(1950000).toISOString());
  assert.equal(quotes.get(token).rateStamp, new Date(2000000).toISOString());
  marketCode = 429;
  const rateOnly = fetch();
  assert.equal(rateOnly.problem, "HTTP 429");
  assert.equal(rateOnly.has("lumen"), false);
  assert.deepEqual(structuredClone(rateOnly.get(token)), {
    rate: 1.25,
    rateStamp: new Date(2000000).toISOString(),
  });
  marketCode = 200;
  rpcCode = 503;
  const marketOnly = fetch();
  assert.equal(marketOnly.rateProblem, "HTTP 503");
  assert.equal(marketOnly.get(token).price, 12);
  assert.equal(marketOnly.get(token).rateStamp, "");
  calls.length = 0;
  app.fetchCrypto_(["lumen"], config);
  app.fetchCrypto_(["lumen"], null);
  assert.equal(calls.length, 2);
});

test("a zero price and partial RPC replies never create usable quotes", () => {
  const app = appsScript();
  const market = { a: { gbp: 0, last_updated_at: 2000 }, b: { gbp: 10, last_updated_at: 2000 } };
  const raw = "0x" + "1".repeat(64);
  for (const [result, time] of [
    [raw + "1", "0x7d0"],
    [raw, "0x7d0!"],
    [raw, undefined],
  ]) {
    const rpc = [
      { id: 1, result },
      { id: 2, result: time ? { timestamp: time } : undefined },
    ];
    const quotes = app.cryptoQuotes_(["a", "b"], market, rpc, 2000000, "b");
    assert.equal(quotes.has("a"), false);
    assert.equal(quotes.get("b").rate, 0);
    assert.equal(quotes.get("b").price, 10);
  }
});

test("crypto ownership never mixes conflicting market identities, prices or unrelated redemption assets", () => {
  const [base, token, other] = parseSnapshot(csv).crypto;
  for (const patch of [{ price: base.price + 1 }, { symbol: "OTHER" }]) {
    const records = [base, { ...base, owner: "Robin", ...patch }];
    assert.equal(cryptoForOwner(records).error, true);
    assert.equal(cryptoForOwner(records, "Alex").value, 2250);
  }
  assert.equal(cryptoForOwner([other, token]).equivalent, 2.9);
  assert.equal(cryptoForOwner([other, token, base]).equivalent, 4.15);
  assert.equal(cryptoForOwner([{ ...token, units: 0 }, base]).equivalent, null);
  const lines = Papa.parse(csv.trim()).data;
  for (const [offset, bad] of [
    [0, ""],
    [1, ""],
    [3, ""],
    [4, "0"],
    [4, "not a price"],
    [6, "invalid"],
  ]) {
    const damaged = structuredClone(lines);
    damaged[1][column.crypto + offset] = bad;
    const records = parseSnapshot(Papa.unparse(damaged)).crypto;
    assert.equal(cryptoForOwner(records).error, true);
    assert.equal(cryptoForOwner(records, "Robin").value, 600);
  }
});

test("migration refuses changed token pairs and invalid quantities before replacing holdings", () => {
  const app = appsScript();
  for (const [index, value] of [
    [1, "OTHER"],
    [3, "OTHER"],
    [2, -1],
    [4, Infinity],
  ]) {
    const row = legacy.slice();
    row[index] = value;
    assert.throws(() => app.migrateCrypto_(row, pair), /before migration/);
  }
  assert.throws(() => app.migrateCrypto_(legacy, null), /before migration/);
  assert.equal(app.migrateCrypto_(["Alex", "LUM", 0, "sLUM", 0], pair)[1][2], 0);
});
