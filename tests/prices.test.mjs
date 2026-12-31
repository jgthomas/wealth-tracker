import * as fc from "fast-check";
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { appsScript } from "./apps-script.mjs";

function exchange(denomination, overrides = {}) {
  const script = appsScript();
  const fund = {
    id: "EXAMPLE",
    ticker: "EXAMPLE",
    basis: "Official close",
    source: "London Stock Exchange",
    currency: "GBP",
    denomination,
  };
  script.readPricePage_ = () =>
    JSON.stringify({
      data: {
        RIC: "/EXAMPLE.L",
        CURRENCY: denomination,
        OFF_CLS_DT: "29 February 2024",
        OFF_CLOSE: "123.45",
        HST_CLOSE: "101",
        HSTCLSDATE: "28 February 2024",
        ...overrides,
      },
    });
  return script.marketPrices_(new Map([[fund.id, fund]]), "etfs")[0];
}

test("GBP is unchanged and GBX converts once to pounds", () => {
  assert.equal(exchange("GBP").priceGBP, 123.45);
  assert.equal(exchange("GBX").priceGBP, 1.2345);
  assert.equal(exchange("GBX").status, "MATCH");
});

test("an incomplete close uses both historical fields together", () => {
  for (const fields of [{ OFF_CLS_DT: "-" }, { OFF_CLOSE: null }, { OFF_CLS_DT: "" }, { OFF_CLOSE: "" }]) {
    const quote = exchange("GBP", fields);
    assert.equal(quote.priceDate, "2024-02-28");
    assert.equal(quote.priceGBP, 101);
    assert.equal(quote.status, "EARLIER_DATE_REVIEW_REQUIRED");
  }
});

test("wrong exchange listing, units, future close and bad price are rejected", () => {
  for (const overrides of [
    { RIC: "/OTHER.L" },
    { CURRENCY: "GBP" },
    { OFF_CLS_DT: "1 March 2024" },
    { OFF_CLOSE: "0" },
    { OFF_CLOSE: "NaN" },
  ])
    assert.throws(() => exchange("GBX", overrides), /unexpected listing|invalid date|invalid price/);
});

test("manual ETF refresh skips daily, stored and pension sources", () => {
  const funds = [
    { refresh: "Daily", source: "London Stock Exchange" },
    { refresh: "Stored" },
    { source: "Royal London" },
    { source: "Fidelity UK" },
  ];
  assert.equal(appsScript().marketPrices_(funds, "etfs").length, 0);
});

const pension = {
  name: "Example fund",
  sedol: "TEST001",
  guid: "test-guid",
  isin: "TEST",
  sourceId: "TEST001",
  currency: "GBP",
  denomination: "GBX",
  basis: "Bid",
  forward: true,
};
function quote(overrides = {}, latest = false) {
  const row = {
    ...pension,
    priceDate: "29/02/2024",
    bidPrice: "325.50p",
    offerPrice: "342.00p",
    ...overrides,
  };
  return appsScript().parseRoyalLondon_(
    pension,
    { layouts: [{ layout: { contents: [row] } }] },
    "2024-02-29",
    latest,
  );
}

test("pension uses the exact fund bid and validates offer, identity and date", () => {
  assert.equal(quote().bidGBP, 3.255);
  for (const overrides of [
    { sedol: "OTHER" },
    { guid: "other" },
    { name: "Other fund" },
    { offerPrice: "310.00p" },
    { bidPrice: "325.50" },
    { priceDate: "28/02/2024" },
  ])
    assert.throws(() => quote(overrides), /identity|Offer below|price format|Requested/);
  assert.equal(quote({ priceDate: "28/02/2024" }, true).status, "EARLIER_DATE_REVIEW_REQUIRED");
});

test("pension prefers tomorrow when published, falls back to today and fails if neither works", () => {
  const script = appsScript();
  script.fetchRoyalLondon_ = (_, priceDate) => ({ priceDate, status: "MATCH" });
  const forward = script.pensionPrice_(pension);
  assert.equal(forward.priceDate, "2024-03-01");
  assert.equal(forward.status, "FORWARD_DATED");
  script.fetchRoyalLondon_ = (_, priceDate, allowEarlier) => {
    if (!allowEarlier) throw Error("No next price");
    return { priceDate };
  };
  assert.equal(script.pensionPrice_(pension).priceDate, "2024-02-29");
  script.fetchRoyalLondon_ = () => {
    throw Error("Unavailable");
  };
  assert.throws(() => script.pensionPrice_(pension), /No usable/);
});

function fidelity(body, status = 200, direct = false) {
  const app = appsScript();
  const fund = {
    id: "F",
    isin: "TEST00000001",
    sourceId: "TEST00000001",
    sedol: "FAKE001",
    slug: "example",
    denomination: "GBP",
    currency: "GBP",
    source: "Fidelity UK",
    basis: "Last buy/sell",
  };
  app.UrlFetchApp = {
    fetch: () => ({
      getResponseCode: () => status,
      getContentText: () => body,
    }),
  };
  return direct ? app.factsheetPrice_(fund) : app.marketPrices_([fund], "all")[0];
}

const html = readFileSync(new URL("./fixtures/factsheet.html", import.meta.url), "utf8");

test("Fidelity selects the labelled price, tolerates whitespace and validates leap day", () => {
  const quote = fidelity(
    html
      .replace("£20.00", "£293.2816")
      .replace("26 Feb", "29 Feb")
      .replace("Last buy/sell price", "Last   buy/sell\n price"),
  );
  assert.equal(quote.price, 293.2816);
  assert.equal(quote.priceGBP, 293.2816);
  assert.equal(quote.priceDate, "2024-02-29");
  assert.equal(quote.status, "MATCH");
  assert.equal(fidelity(html).status, "EARLIER_DATE_REVIEW_REQUIRED");
});

test("Fidelity rejects incorrect identities, denominations, prices, dates and response formats", () => {
  for (const [field, replacement] of [
    ["FAKE001", "OTHER"],
    ["TEST00000001", "OTHER"],
    ["Prices in GBP", "Prices in USD"],
    ["£20.00", "$20.00"],
    ["£20.00", ""],
    ["£20.00", "£0"],
    ["£20.00", "£-1"],
    ["£20.00", "£12.3.4"],
    ["26 Feb 2024", "1 Mar 2024"],
    ["Prices updated as at", "Updated"],
  ])
    assert.throws(
      () => fidelity(html.replace(field, replacement)),
      /missing|invalid price|invalid date/,
      field,
    );
  for (const body of ["", "<html>Access denied</html>", '{"price":20}'])
    assert.throws(() => fidelity(body), /fields missing/);
  for (const status of [302, 403, 429, 503])
    assert.throws(() => fidelity(html, status), new RegExp("HTTP " + status));
});

test("Fidelity rejects 31 February even when the normalised date is in the past", () => {
  assert.throws(() => fidelity(html.replace("26 Feb 2024", "31 Feb 2023")), /invalid date/);
});

test("generated equivalent listings in GBP and GBX agree", () => {
  return fc.assert(
    fc.property(fc.integer({ min: 1, max: 10000000 }), (pence) => {
      const gbp = exchange("GBP", { OFF_CLOSE: String(pence / 100) });
      const gbx = exchange("GBX", { OFF_CLOSE: String(pence) });
      assert.equal(gbp.priceGBP, pence / 100);
      assert.equal(gbp.priceGBP, gbx.priceGBP);
    }),
    { seed: 7102, numRuns: 100 },
  );
});

test("pension configuration and date guards reject bad requests before network access", () => {
  const app = appsScript();
  const calls = [];
  app.fetchRoyalLondon_ = (_, day, earlier) => calls.push([day, earlier]);
  for (const bad of [
    { guid: "" },
    { sedol: "" },
    { isin: "" },
    { name: "" },
    { sourceId: "OTHER" },
    { currency: "USD" },
    { denomination: "GBP" },
    { basis: "Offer" },
  ])
    assert.throws(() => app.pensionPrice_({ ...pension, ...bad }), /settings/);
  for (const day of ["2024-03-01", "2024-02-30", "2024-2-09", "2024-02-29x", null])
    assert.throws(() => app.pensionPrice_(pension, day), /future date/);
  app.pensionPrice_(pension, "2024-02-29");
  app.pensionPrice_(pension, "2024-01-01");
  app.pensionPrice_({ ...pension, forward: false });
  assert.deepEqual(calls, [
    ["2024-02-29", false],
    ["2024-01-01", false],
    ["2024-02-29", true],
  ]);
  assert.equal(app.nextCalendarDay_("2026-12-31"), "2027-01-01");
});

test("fund centre request binds the configured widget, identifier and effective date", () => {
  const app = appsScript();
  const settings = { fundCentreClient: "client", fundListWidget: "list" };
  app.PropertiesService = { getScriptProperties: () => ({ getProperty: (k) => settings[k] }) };
  const row = { ...pension, bidPrice: "123.45p", offerPrice: "123.45p", priceDate: "28/02/2024" };
  const rows = [row];
  app.UrlFetchApp = {
    fetch: (url, options) => {
      assert.equal(url, "https://investmentdesktop.fundslibrary.net/fundcentre/client");
      assert.equal(options.method, "post");
      assert.equal(options.followRedirects, false);
      assert.equal(options.contentType, "application/json");
      const { Filter, Widgets, ClientId, Variant } = JSON.parse(options.payload);
      assert.equal(Variant, "pension");
      assert.equal(ClientId, "client");
      assert.deepEqual(Widgets, [{ Id: "list", Name: "fund-list" }]);
      assert.equal(Filter.name, "pension-funds");
      assert.deepEqual(Filter.search.fieldNames, ["staticData.identification.sedolCode"]);
      assert.equal(Filter.search.fieldValue, pension.sedol);
      assert.equal(Filter.filters[0].fieldValue, "2024-02-28");
      assert.equal(Filter.filters[0].filterType, "DateSelect");
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ layouts: [{ layout: { contents: rows } }] }),
      };
    },
  };
  const fetch = () => app.pensionPrice_(pension, "2024-02-28");
  assert.deepEqual(structuredClone(fetch()), {
    isin: pension.isin,
    sedol: pension.sedol,
    fundName: pension.name,
    priceDate: "2024-02-28",
    bidGBX: 123.45,
    bidGBP: 1.2345,
    offerGBX: 123.45,
    currency: "GBP",
    source: "Royal London",
    requested: "2024-02-28",
    status: "MATCH",
  });
  rows.push(row);
  assert.throws(fetch, /one fund row/);
  rows.length = 0;
  assert.throws(fetch, /one fund row/);
  settings.fundListWidget = "";
  assert.throws(fetch, /Properties/);
  for (const bidPrice of ["0.00p", "123.4p", "123.456p", "123x45p", "-123.45p", "123.45px"])
    assert.throws(() => quote({ bidPrice }), /price/);
  assert.throws(() => quote({ priceDate: "01/03/2024" }, true), /Requested/);
});

test("provider configuration rejects unsupported price bases and mismatched listings", () => {
  const app = appsScript();
  const fund = {
    id: "F",
    isin: "TEST",
    slug: "example",
    basis: "Last buy/sell",
    sourceId: "TEST",
    denomination: "GBP",
  };
  for (const change of [
    { basis: "NAV" },
    { sourceId: "other" },
    { denomination: "GBX" },
    { slug: "" },
    { slug: "/example" },
    { slug: "example?" },
  ])
    assert.throws(() => app.factsheetPrice_({ ...fund, ...change }), /settings/);
  for (const change of [
    { basis: "Bid" },
    { sourceId: "ABCX.L?" },
    { sourceId: "/ABC.L" },
    { sourceId: "ABCXL" },
  ])
    assert.throws(
      () => app.exchangePrice_({ basis: "Official close", sourceId: "ABC.L", ...change }),
      /exchange source/,
    );
  for (const bad of ["", 0, -1, "1.", "1e2", "1.5x", " 3"])
    assert.throws(() => exchange("GBP", { OFF_CLOSE: bad, HST_CLOSE: bad }), /invalid price/);
});

test("full market refresh includes daily listings but skips stored and pension prices", () => {
  const app = appsScript();
  const daily = {
    id: "D",
    source: "London Stock Exchange",
    refresh: "Daily",
    currency: "GBP",
    denomination: "GBP",
  };
  app.trackerBook_ = () => ({});
  app.instruments_ = () => [daily, { ...daily, id: "S", refresh: "Stored" }, { source: "Royal London" }];
  const calls = [];
  app.exchangePrice_ = (fund) => {
    calls.push(fund.id);
    return { amount: "12", priceDate: "2024-02-29" };
  };
  const prices = app.getCurrentFundPrices();
  assert.deepEqual(calls, ["D"]);
  assert.deepEqual(
    Array.from(prices, (p) => p.symbol),
    ["D"],
  );
});

test("unsupported currencies, denominations and providers fail before fetching", () => {
  const app = appsScript();
  const fund = { id: "D", source: "London Stock Exchange", currency: "GBP", denomination: "GBP" };
  const read = (changes) => app.marketPrices_([{ ...fund, ...changes }], "all");
  for (const changes of [{ currency: "USD" }, { denomination: "EUR" }])
    assert.throws(() => read(changes), /Unsupported price units for D/);
  assert.throws(() => read({ source: "Unknown" }), /Unsupported price source for D/);
});

test("price requests reject redirects and missing exchange data explicitly", () => {
  const app = appsScript();
  app.UrlFetchApp = {
    fetch: (_url, options) => {
      assert.equal(options.followRedirects, false);
      assert.equal(options.muteHttpExceptions, true);
      return { getResponseCode: () => 302 };
    },
  };
  assert.throws(() => app.readPricePage_("https://example.invalid/"), /HTTP 302/);
  app.readPricePage_ = () => '{"data":null}';
  assert.throws(
    () => app.exchangePrice_({ id: "D", ticker: "D", basis: "Official close" }),
    /unexpected listing/,
  );
});

test("exchange closes require a complete date and pad single-digit days", () => {
  assert.equal(exchange("GBP", { OFF_CLS_DT: "2 January 2024" }).priceDate, "2024-01-02");
  for (const OFF_CLS_DT of ["as of 2 January 2024", "2 January 2024 UTC", "unknown"])
    assert.throws(() => exchange("GBP", { OFF_CLS_DT }), /missing close date/);
});

test("factsheet parser separates adjacent tags and rejects impossible effective dates", () => {
  const compact = html.replace(/>\s+</g, "><").replace("26 Feb", "3 Feb");
  assert.equal(fidelity(compact, 200, true).priceDate, "2024-02-03");
  assert.throws(() => fidelity(html.replace("26 Feb", "30 Feb"), 200, true), /invalid date/);
});
