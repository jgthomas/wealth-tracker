import test from "node:test";
import assert from "node:assert/strict";
import { appsScript } from "./apps-script.mjs";

function exchange(denomination, overrides = {}) {
  const script = appsScript();
  const fund = { id: "EXAMPLE", ticker: "EXAMPLE", basis: "Official close",
    source: "London Stock Exchange", currency: "GBP", denomination };
  script.readPricePage_ = () => JSON.stringify({data: {
    RIC: "/EXAMPLE.L", CURRENCY: denomination, OFF_CLS_DT: "29 February 2024",
    OFF_CLOSE: "123.45", HST_CLOSE: "101", HSTCLSDATE: "28 February 2024", ...overrides,
  }});
  return script.marketPrices_(new Map([[fund.id, fund]]), "etfs")[0];
}

test("GBP is unchanged and GBX converts once to pounds", () => {
  assert.equal(exchange("GBP").priceGBP, 123.45);
  assert.equal(exchange("GBX").priceGBP, 1.2345);
  assert.equal(exchange("GBX").status, "MATCH");
});

test("an incomplete close uses both historical fields together", () => {
  for (const fields of [{OFF_CLS_DT:"-"}, {OFF_CLOSE:null}]) {
    const quote = exchange("GBP", fields);
    assert.equal(quote.priceDate, "2024-02-28");
    assert.equal(quote.priceGBP, 101);
    assert.equal(quote.status, "EARLIER_DATE_REVIEW_REQUIRED");
  }
});

test("wrong exchange listing, units, future close and bad price are rejected", () => {
  for (const overrides of [{RIC:"/OTHER.L"}, {CURRENCY:"GBP"},
    {OFF_CLS_DT:"1 March 2024"}, {OFF_CLOSE:"0"}, {OFF_CLOSE:"NaN"}])
    assert.throws(() => exchange("GBX",overrides), /unexpected listing|invalid date|invalid price/);
});

test("manual ETF refresh skips daily, stored and pension sources", () => {
  const funds = [{refresh:"Daily",source:"London Stock Exchange"},
    {refresh:"Stored"}, {source:"Royal London"}, {source:"Fidelity UK"}];
  assert.equal(appsScript().marketPrices_(funds,"etfs").length, 0);
});

const pension = { name:"Example fund", sedol:"TEST001", guid:"test-guid", isin:"TEST",
  sourceId:"TEST001", currency:"GBP", denomination:"GBX", basis:"Bid", forward:true };
function quote(overrides = {}, latest = false) {
  const row = { ...pension, priceDate:"29/02/2024", bidPrice:"325.50p", offerPrice:"342.00p", ...overrides };
  return appsScript().parseRoyalLondon_(pension, {layouts:[{layout:{contents:[row]}}]}, "2024-02-29", latest);
}

test("pension uses the exact fund bid and validates offer, identity and date", () => {
  assert.equal(quote().bidGBP, 3.255);
  for (const overrides of [{sedol:"OTHER"}, {guid:"other"}, {name:"Other fund"},
    {offerPrice:"310.00p"}, {bidPrice:"325.50"}, {priceDate:"28/02/2024"}])
    assert.throws(() => quote(overrides), /identity|Offer below|price format|Requested/);
  assert.equal(quote({priceDate:"28/02/2024"},true).status, "EARLIER_DATE_REVIEW_REQUIRED");
});

test("pension prefers tomorrow when published, falls back to today and fails if neither works", () => {
  const script = appsScript();
  script.fetchRoyalLondon_ = (_, priceDate) => ({priceDate, status:"MATCH"});
  const forward = script.pensionPrice_(pension);
  assert.equal(forward.priceDate,"2024-03-01");
  assert.equal(forward.status,"FORWARD_DATED");
  script.fetchRoyalLondon_ = (_, priceDate, allowEarlier) => {
    if (!allowEarlier) throw Error("No next price");
    return {priceDate};
  };
  assert.equal(script.pensionPrice_(pension).priceDate,"2024-02-29");
  script.fetchRoyalLondon_ = () => { throw Error("Unavailable"); };
  assert.throws(() => script.pensionPrice_(pension), /No usable/);
});
