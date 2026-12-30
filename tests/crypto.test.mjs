import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { appsScript } from "./apps-script.mjs";
import { parseSnapshot } from "../dashboard/portfolio.mjs";

const csv = readFileSync(new URL("../dashboard/public/sample.csv", import.meta.url), "utf8");

test("market total stays independent of redemption and raw units", () => {
  const { crypto } = parseSnapshot(csv);
  assert.deepEqual(crypto.assets.map(a => a.units), [1.25, 2.5]);
  assert.equal(crypto.value, 7375);
  assert.equal(crypto.equivalent, 4.15);
  const changed = parseSnapshot(csv.replace(",1.16,", ",1.2,")).crypto;
  assert.equal(changed.equivalent, 4.25);
  assert.equal(changed.value, crypto.value);
  assert.equal(parseSnapshot(csv.replace("Crypto owner", "")).crypto, null);
  assert.equal(parseSnapshot(csv.replace(",1.16,", ",0,")).crypto.error, true);
});

test("quotes validate both IDs, contract response and oldest timestamp", () => {
  const ctx = appsScript();
  const prices = {a:{gbp:10,last_updated_at:1000}, b:{gbp:11,last_updated_at:1100}};
  const rpc = [{id:2,result:{timestamp:"0x44c"}},
    {id:1,result:"0x" + (1200000000000000000n).toString(16).padStart(64,"0")}];
  const quote = () => ctx.cryptoQuotes_(["a","b"],prices,rpc,1200000);
  assert.deepEqual([...quote()], [10,11,1.2,new Date(1000000).toISOString()]);
  prices.a.last_updated_at = 1;
  assert.throws(quote,/Stale/);
  prices.a.last_updated_at = 1000;
  rpc[0].result.timestamp = "0x1";
  assert.throws(quote,/Stale/);
  rpc[0].result.timestamp = "0x44c";
  delete prices.b;
  assert.throws(quote,/invalid/);
  rpc.pop();
  assert.throws(quote,/contract/);
});

test("refresh writes only quote fields and preserves them on failure", () => {
  const ctx = appsScript();
  const writes = [];
  ctx.trackerBook_ = () => ({getSheetByName: () => ({getRange: cell => ({
    getValue: () => cell === "B2" ? "A" : "B",
    setValues: values => writes.push([cell,...values[0]]),
    setValue: value => writes.push([cell,value]),
  })})});
  ctx.cryptoConfig_ = () => ({base:"A",token:"B"});
  ctx.fetchCrypto_ = () => [10,11,1.2,"time"];
  ctx.refreshCrypto();
  ctx.fetchCrypto_ = () => { throw Error("offline"); };
  assert.throws(() => ctx.refreshCrypto(), /offline/);
  assert.deepEqual(writes, [["F2:J2",10,11,1.2,"time","OK"],["J2","Refresh failed"]]);
});
