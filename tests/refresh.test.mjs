import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { appsScript } from "./apps-script.mjs";
import { parseSnapshot, portfolio } from "../dashboard/portfolio.mjs";
import { annualFees } from "../dashboard/fees.mjs";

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
    getMaxRows: () => 100,
    getSheetId: () => 1,
    setFrozenRows() {},
    autoResizeColumns() {},
    getDataRange: () => ({ getValues: () => structuredClone(rows) }),
    getRange(r, c, height, width) {
      if (typeof r === "string") return { setNumberFormat() {} };
      return {
        getValues: () => Array.from({length:height}, (_, i) =>
          Array.from({length:width}, (_, j) => rows[r-1+i]?.[c-1+j] ?? "")),
        setValues(values) {
          assert.equal(values.length, height);
          values.forEach((row, i) => {
            assert.equal(row.length, width);
            const target = rows[r-1+i] ??= [];
            row.forEach((value, j) => { target[c-1+j] = structuredClone(value); });
          });
        },
        setBackground() { return this; },
        setFontColor() { return this; },
        setFontWeight() { return this; },
      };
    },
  };
}

function response(body, status = 200) {
  return { getResponseCode: () => status,
    getContentText: () => typeof body === "string" ? body : JSON.stringify(body) };
}

function tracker() {
  const app = appsScript();
  const state = { day:monday, bids:new Map([[monday,"325.50p"]]), requests:[] };
  const headers = structuredClone(app.trackerHeaders_());
  const data = {
    Accounts: [headers.Accounts,
      ["p1","a1","North","ISA","","u1","ISA"],
      ["p2","a2","North","SIPP","","u2","Pension"],
      ["p3","a3","South","Workplace pension","","u1","Pension"]],
    Owners: [headers.Owners,["u1","Alex","blue",1],["u2","Robin","pink",2]],
    Instruments: [headers.Instruments,
      ...["A","B"].map(id => [id,id,"","",id,"LSE","GBP",id === "A" ? "GBX" : "GBP",
        "London Stock Exchange",id+".L","Official close"]),
      ["F","Example","TEST00000001","FAKE001","","","GBP","GBP","Fidelity UK",
        "TEST00000001","Last buy/sell","","","","Daily",false,"","example"],
      ["P","Example pension","TEST00000002","FAKE002","","","GBP","GBX","Royal London",
        "FAKE002","Bid","","","","Daily",true,"fictional-guid"]],
    Holdings: [headers.Holdings,["p1","A",monday,100],["p2","B",monday,20],
      ["p2","F",monday,12.5],["p3","P",monday,1000]],
    Balances: [["Portfolio ID","Effective date","Cash GBP","Pending SIPP relief GBP"],
      ["p1",monday,125,""],["p2",monday,"",75]],
    Fees: [headers.Fees,["Platform","North",0.002,0,"",0,"Separate"],
      ["Platform","South",0.004,"","",0.001,"All-in"],
      ...["A","B","F"].map(id => ["Fund",id,0.001])],
    Prices: [headers.Prices],
    Current: [],
  };
  const book = {getUrl: () => "fixture", getSheetByName: name => sheet(data[name])};
  app.trackerBook_ = () => book;
  app.SpreadsheetApp = {flush() {}};
  app.LockService = {getUserLock: () => ({waitLock() {}, releaseLock() {}})};
  app.Utilities.formatDate = () => state.day;
  app.PropertiesService = {getScriptProperties: () => ({getProperty: () => "fixture"})};
  app.UrlFetchApp = {fetch(url, options) {
    const {hostname, searchParams, pathname} = new URL(url);
    if (hostname === "apidata.londonstockexchange.com") {
      const ric = searchParams.get("ric");
      assert.ok(["A.L","B.L"].includes(ric));
      const pence = ric === "A.L";
      return response({data:{RIC:"/"+ric, CURRENCY:pence ? "GBX":"GBP",
        OFF_CLS_DT:"26 February 2024", OFF_CLOSE:pence ? "1234":"50"}});
    }
    if (hostname === "www.fidelity.co.uk") {
      assert.ok(pathname.endsWith("/TEST00000001-example/price-and-performance"));
      return response(factsheet);
    }
    assert.equal(hostname,"investmentdesktop.fundslibrary.net");
    const {Filter} = JSON.parse(options.payload);
    const date = Filter.filters[0].fieldValue;
    state.requests.push([date,Filter.search.fieldValue]);
    const returned = state.returnToday ? state.day : date;
    const bidPrice = state.bids.get(returned);
    if (!bidPrice) return response({},503);
    const row = {name:"Example pension",sedol:"FAKE002",guid:"fictional-guid",
      priceDate:returned.split("-").reverse().join("/"),bidPrice,offerPrice:"350.00p"};
    return response({layouts:[{layout:{contents:[row]}}]});
  }};
  return {app, state, data};
}

function dashboard(rows, formatted) {
  const values = structuredClone(rows);
  if (formatted) {
    const gbp = n => "£"+n.toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2});
    values[0][1] = gbp(values[0][1]);
    for (const row of values.slice(2)) {
      if (row[6] !== "") row[6] = "£"+row[6].toFixed(6);
      row[7] = gbp(row[7]);
      for (let i=18; i<22; i++) if (row[i] !== "") row[i] = (row[i]*100).toFixed(6)+"%";
    }
  }
  // The deployed UI currently converts the Sheets API arrays to CSV too.
  return parseSnapshot(Papa.unparse(values), {raw: !formatted}).rows;
}

test("provider responses through persisted Prices and Current to both dashboard inputs", () => {
  const {app,state,data} = tracker();
  app.refreshTracker();
  assert.deepEqual(state.requests,[[monday,"FAKE002"],[tuesday,"FAKE002"]]);
  assert.deepEqual(data.Prices.slice(1).map(r => r.slice(0,7)), [
    ["A",monday,1234,"GBP","GBX",12.34,"London Stock Exchange"],
    ["B",monday,50,"GBP","GBP",50,"London Stock Exchange"],
    ["F",monday,20,"GBP","GBP",20,"Fidelity UK"],
    ["P",monday,325.5,"GBP","GBX",3.255,"Royal London"],
  ]);
  assert.equal(data.Current[0][1],5939);
  for (const formatted of [false,true]) {
    const rows = dashboard(data.Current,formatted);
    assert.deepEqual(rows.map(r => [r.symbol,r.value]), [
      ["A",1234],["B",1000],["F",250],["P",3255],["Cash",125],["Pending tax relief",75],
    ]);
    const view = portfolio(rows);
    assert.equal(view.total,5939);
    assert.equal(view.invested,5739);
    assert.equal(portfolio(rows,"Alex").total,4614);
    assert.equal(portfolio(rows,"Robin").total,1325);
    assert.deepEqual(view.providers.map(p=>p.value),[3255,2684]);
    const fees = annualFees(rows);
    assert.equal(fees.complete,true);
    assert.ok(Math.abs(fees.gross - 20.472) < 1e-9);
    assert.ok(Math.abs(fees.net - 17.217) < 1e-9);
  }
});

test("forward pension bid is withdrawn, excluded on recalculation, confirmed, then survives outage", () => {
  const {app,state,data} = tracker();
  const price = day => data.Prices.find(r=>r[0]==="P" && r[1]===day);
  const pension = () => data.Current.find(r=>r[3]==="P").slice(5,9);
  state.bids.set(tuesday,"330.00p");
  app.refreshTracker();
  assert.equal(price(tuesday)[8],"FORWARD_DATED");
  assert.deepEqual(pension(),[tuesday,3.3,3300,"Forward-dated bid"]);

  // Tomorrow now returns today’s row with HTTP 200, not a valid forward quote.
  state.returnToday = true;
  state.bids.delete(tuesday);
  app.refreshTracker();
  assert.equal(price(tuesday)[8],"UNCONFIRMED_FORWARD");
  assert.deepEqual(pension(),[monday,3.255,3255,"Current"]);
  state.day = tuesday;
  app.recalculateTracker();
  assert.deepEqual(pension(),[monday,3.255,3255,"Earlier price — review"]);

  state.returnToday = false;
  state.bids.set(tuesday,"331.00p");
  app.refreshTracker();
  assert.equal(price(tuesday)[8],"MATCH");
  assert.equal(data.Prices.filter(r=>r[0]==="P" && r[1]===tuesday).length,1);
  assert.deepEqual(pension(),[tuesday,3.31,3310,"Current"]);

  state.day = wednesday;
  state.bids.clear();
  const before = structuredClone(data.Current);
  assert.throws(()=>app.refreshTracker(),/No usable Royal London/);
  assert.deepEqual(data.Current,before);
  app.recalculateTracker();
  assert.deepEqual(pension(),[tuesday,3.31,3310,"Earlier price — review"]);

  state.day = thursday;
  state.bids.set(thursday,"332.00p");
  app.refreshTracker();
  assert.deepEqual(pension(),[thursday,3.32,3320,"Current"]);
});

test("a corrupted provider conversion is rejected before either sheet is overwritten", () => {
  const {app,data} = tracker();
  app.refreshTracker();
  const previous = structuredClone({Prices:data.Prices, Current:data.Current});
  const fetch = app.marketPrices_;
  app.marketPrices_ = (funds,mode) => {
    const quotes = fetch(funds,mode);
    quotes[0].priceGBP = quotes[0].price;
    return quotes;
  };
  assert.throws(()=>app.refreshTracker(),/GBP conversion mismatch/);
  assert.deepEqual(data.Prices,previous.Prices);
  assert.deepEqual(data.Current,previous.Current);
  data.Prices[1][5] = 1234;
  assert.throws(()=>app.recalculateTracker(),/GBP conversion mismatch/);
  assert.deepEqual(data.Current,previous.Current);
});
