import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as fc from "fast-check";
import { netWorth } from "../dashboard/net-worth.ts";
import { parseSnapshot } from "../dashboard/portfolio.ts";

const sample = () => parseSnapshot(readFileSync("dashboard/public/sample.csv", "utf8"));
const amounts = (group) => group.parts.map(({ name, value }) => [name, value]);

test("net worth counts account cash and tax relief once and keeps property separate", () => {
  const s = sample();
  const { assets, wealth, liquid, invested } = netWorth(s);
  assert.deepEqual(amounts(assets), [
    ["House", 240000],
    ["Equity", 51874.5],
    ["Cash", 45000],
    ["Crypto", 7975],
  ]);
  assert.deepEqual(amounts(wealth), [
    ["Property wealth", 240000],
    ["Financial wealth", 70567],
    ["Pension wealth", 34282.5],
  ]);
  assert.deepEqual(amounts(liquid), [
    ["Cash", 45000],
    ["Equity", 17592],
    ["Crypto", 7975],
  ]);
  assert.deepEqual(amounts(invested), [
    ["Equity", 51874.5],
    ["Crypto", 7975],
  ]);
  assert.equal(netWorth(s, "Robin").liquid.total, 600);
  assert.equal(netWorth(s, "Sam").invested.total, 3672);
  s.rows.find((r) => r.owner === "Sam" && !r.manual).wrapper = "Other";
  const sam = netWorth(s, "Sam");
  assert.equal(sam.liquid.total, 32);
  assert.equal(sam.wealth.total, 3672);
});

test("incomplete quotes suppress only affected owners and invalid totals never display", () => {
  const s = sample();
  const row = s.rows[0];
  row.missing = true;
  assert.equal(netWorth(s), null);
  assert.equal(netWorth(s, row.owner), null);
  assert.equal(netWorth(s, "Sam").assets.total, 3672);
  row.missing = false;
  s.crypto[0].error = true;
  assert.equal(netWorth(s), null);
  assert.equal(netWorth(s, "Robin").assets.total, 131132.5);
  s.crypto[0].error = false;
  s.crypto[0].price = Number.MAX_VALUE;
  assert.equal(netWorth(s), null);
});

test("zero holdings, absent sections and negative home equity do not create misleading allocations", () => {
  const s = { ...sample(), cash: [], crypto: null, house: null, rows: [] };
  for (const group of ["assets", "wealth", "liquid", "invested"])
    assert.deepEqual(netWorth(s)[group], { parts: [], total: 0, canChart: false });
  assert.equal(netWorth(s).update, "Update date unavailable");
  s.house = { owners: ["A", "B"], equity: -200, date: null };
  s.cash = [
    { owner: "A", value: 150, date: "2026-06-01" },
    { owner: "B", value: 0, date: "2026-04-01" },
  ];
  const family = netWorth(s);
  assert.equal(family.update, "Update date unavailable");
  assert.equal(family.assets.total, -50);
  assert.equal(netWorth(s, "A").assets.total, 50);
  assert.equal(netWorth(s, "B").assets.total, -100);
  for (const group of [family.assets, family.wealth]) {
    assert.equal(group.canChart, false);
    assert.deepEqual(
      group.parts.map((p) => p.share),
      [null, null],
    );
  }
  assert.deepEqual(
    family.liquid.parts.map((p) => p.share),
    [100],
  );
});

test("oldest component uses owner-specific successful checks, date-only values and London time", () => {
  const s = sample();
  assert.equal(netWorth(s).update, "Oldest update · Cash · 21 Dec 2026");
  s.house.date = "2026-01-02";
  assert.equal(netWorth(s, "Alex").update, "Oldest update · House · 2 Jan 2026");
  assert.equal(netWorth(s, "Sam").update, "Oldest update · Equity · 29 Dec 2026");
  s.house = null;
  s.cash = [];
  s.crypto[1].stamp = "2026-07-01T23:20:00Z";
  assert.equal(netWorth(s).update, "Oldest update · Crypto · 2 Jul 2026, 00:20");
  s.quality = null;
  s.refresh = { full: "2026-07-01T18:00:00Z", etfs: "2026-07-01T23:10:00Z" };
  assert.equal(netWorth(s).update, "Oldest update · Equity · 1 Jul 2026, 19:00");
  s.refresh.full = "2026-07-01T23:10:00Z";
  s.house = { owners: ["Alex", "Robin"], date: "2026-07-02", equity: 50 };
  assert.equal(netWorth(s).update, "Oldest update · House · 2 Jul 2026");
  s.house.date = "invalid";
  assert.equal(netWorth(s).update, "Update date unavailable");
});

test("generated net worth reconciles across owners and breakdowns regardless of order", () => {
  const base = sample();
  const pence = fc.integer({ min: 0, max: 10000000 });
  const holding = fc.record({
    isa: pence,
    pension: pence,
    cash: pence,
    crypto: pence,
    relief: pence,
    residual: pence,
  });
  fc.assert(
    fc.property(
      fc.array(holding, { minLength: 3, maxLength: 3 }),
      fc.integer({ min: -10000000, max: 10000000 }),
      (people, home) => {
        const owners = ["A", "B", "C"];
        const s = {
          ...base,
          rows: [],
          cash: [],
          crypto: [],
          house: { owners: owners.slice(0, 2), equity: home / 100, date: "2026-12-01" },
        };
        const close = (actual, expected) =>
          assert.ok(Math.abs(actual * 100 - expected) < 0.000001, actual + " GBP vs " + expected + "p");
        let family = home;
        people.forEach(({ isa, pension, cash, crypto, relief, residual }, i) => {
          const owner = owners[i];
          for (const [wrapper, value, manual] of [
            ["ISA", isa, false],
            ["Pension", pension, false],
            ["ISA", residual, true],
            ["Pension", relief, true],
          ])
            s.rows.push({ ...base.rows[0], owner, wrapper, manual, value: value / 100 });
          s.cash.push({ ...base.cash[0], owner, value: cash / 100 });
          s.crypto.push({ ...base.crypto[0], owner, units: crypto / 100, price: 1 });
          family += isa + pension + cash + crypto + relief + residual;
        });
        people.forEach(({ isa, pension, cash, crypto, relief, residual }, i) => {
          const view = netWorth(s, owners[i]);
          const liquid = isa + residual + cash + crypto;
          const total = liquid + pension + relief + (i < 2 ? home / 2 : 0);
          close(view.assets.total, total);
          close(view.wealth.total, total);
          close(view.invested.total, liquid - cash + pension + relief);
          close(view.liquid.total, liquid);
        });
        const view = netWorth(s);
        close(view.assets.total, family);
        close(view.wealth.total, family);
        s.rows.reverse();
        close(netWorth(s).assets.total, family);
        for (const group of [view.assets, view.wealth, view.invested, view.liquid]) {
          if (!group.canChart) continue;
          let shares = 0;
          for (const p of group.parts) {
            assert.ok(Math.abs(p.share - (100 * p.value) / group.total) < 1e-9);
            shares += p.share;
          }
          assert.ok(Math.abs(shares - 100) < 1e-9);
        }
      },
    ),
    { seed: 4817, numRuns: 100 },
  );
});

test("oldest update compares successful owner quotes against earlier intraday and UK calendar dates", () => {
  const s = sample();
  s.cash = [];
  s.house = null;
  const time = (hm) => "2026-07-01T" + hm + ":00.000Z";
  s.refresh = { full: time("19:00"), etfs: time("20:00") };
  for (const [id, check] of s.quality.investments)
    check.success = time({ EQ01: "11:00", EQ02: "09:00", EQ03: "16:00" }[id]);
  for (const token of s.crypto) token.stamp = time("12:00");
  assert.equal(netWorth(s, "Alex").update, "Oldest update · Equity · 1 Jul 2026, 10:00");
  assert.equal(netWorth(s, "Robin").update, "Oldest update · Equity · 1 Jul 2026, 10:00");
  assert.equal(netWorth(s, "Sam").update, "Oldest update · Equity · 1 Jul 2026, 17:00");
  s.crypto[0].stamp = time("08:00");
  assert.equal(netWorth(s, "Alex").update, "Oldest update · Crypto · 1 Jul 2026, 09:00");
  s.quality = null;
  s.refresh = { full: time("23:10"), etfs: "" };
  s.crypto = null;
  s.house = { equity: 1, date: "2026-07-02", owners: ["Alex", "Robin"] };
  assert.equal(netWorth(s).update, "Oldest update · House · 2 Jul 2026");
  s.house = null;
  assert.equal(netWorth(s).update, "Oldest update · Equity · 2 Jul 2026, 00:10");
});

test("oldest update ignores closed holdings and zero balances but includes residual account cash", () => {
  const s = sample();
  s.cash.push({ ...s.cash[0], value: 0, date: "2019-01-01" });
  s.crypto.push({ ...s.crypto[0], id: "closed", units: 0, stamp: "2019-01-01" });
  s.rows.push({ ...s.rows[0], units: 0, value: 0, symbol: "closed" });
  assert.equal(netWorth(s).update, "Oldest update · Cash · 21 Dec 2026");
  s.cash = [];
  assert.equal(netWorth(s).update, "Oldest update · Equity · 28 Dec 2026, 12:00");
  s.rows.find((row) => row.manual).date = "2020-05-01";
  assert.equal(netWorth(s).update, "Oldest update · Equity · 1 May 2020");
  s.quality.investments.get("EQ01").success = "";
  assert.equal(netWorth(s, "Alex").update, "Update date unavailable");
});

test("RVF increases only the owner's and family net worth and pension wealth", () => {
  const s = sample();
  s.income = ["Alex", "Robin", "", "", "", "", "4321.25"];
  for (const owner of ["", "Robin", "Alex", "Sam"]) {
    const before = netWorth({ ...s, income: undefined }, owner);
    const after = netWorth(s, owner);
    const benefit = owner === "" || owner === "Robin" ? 86425 : 0;
    assert.equal(after.assets.total, before.assets.total + benefit);
    assert.equal(after.wealth.total, after.assets.total);
    assert.equal(after.assets.parts.find((p) => p.name === "Teachers’ pension*")?.value ?? 0, benefit);
    const pension = (result) => result.wealth.parts.find((p) => p.name === "Pension wealth")?.value ?? 0;
    assert.equal(pension(after), pension(before) + benefit);
    assert.deepEqual(after.liquid, before.liquid);
    assert.deepEqual(after.invested, before.invested);
    assert.equal(after.update, before.update);
  }
  const original = netWorth(s);
  s.income.push("3", "0.5", "4", "23", "1.6", "30", "4", "5", "1.5");
  assert.deepEqual(netWorth(s), original);
  s.income[1] = "Sam";
  assert.equal(netWorth(s, "Sam").rvf, 86425);
  assert.equal(netWorth(s, "Robin").rvf, undefined);
});

test("missing or invalid RVF inputs preserve other assets and distinguish zero", () => {
  const s = sample();
  for (const amount of ["", "-12", "bad", "10000000000000"]) {
    s.income = ["Alex", "Robin", "", "", "", "", amount];
    assert.equal(netWorth(s).assets.total, 344849.5);
    assert.equal(netWorth(s).rvf, null);
    assert.equal(netWorth(s, "Robin").rvf, null);
    assert.equal(netWorth(s, "Alex").rvf, undefined);
  }
  s.income[6] = "0";
  assert.equal(netWorth(s).rvf, 0);
  assert.equal(netWorth(s).assets.parts.length, 4);
  s.income[6] = "123";
  for (const owner of ["", "Alex", "Unknown"]) {
    s.income[1] = owner;
    assert.equal(netWorth(s).rvf, null);
    assert.equal(netWorth(s).assets.total, 344849.5);
  }
});

test("excluding the pension restores all four original breakdowns and leaves the valuation available", () => {
  const s = sample();
  for (const owner of ["", "Robin", "Alex", "Sam"]) {
    const off = netWorth(s, owner, true, false);
    const baseline = netWorth(s, owner);
    for (const key of ["assets", "wealth", "liquid", "invested", "update"])
      assert.deepEqual(off[key], baseline[key]);
    assert.equal(off.includedRvf, 0);
    assert.equal(off.rvf, netWorth(s, owner, true).rvf);
  }
});
