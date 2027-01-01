import test from "node:test";
import assert from "node:assert/strict";
import Papa from "papaparse";
import { appsScript } from "./apps-script.mjs";
import { parseSnapshot } from "../dashboard/portfolio.ts";
import { refreshStatus } from "../dashboard/freshness.ts";

test("full and ETF timestamps survive recalculation and CSV round trips", () => {
  const script = appsScript();
  const start = "2026-01-01T12:00:00.000Z";
  const morning = new Date("2026-01-02T06:15:00Z");
  const evening = new Date("2026-01-02T18:15:00Z");
  let previous = Array(22).fill("");
  previous.splice(9, 2, "Schedule since", start);
  function run(mode, hasPrices, now) {
    const view = script.valuationRows_(
      [["P", "A", "Test", "ISA"]],
      [["P", "X", "2026-01-01", 1]],
      [["X", "2026-01-01", 3, "GBP", "GBP", 3, "Fixture", "", "MATCH"]],
      "2026-01-02",
      [],
      new Map([["X", { currency: "GBP", denomination: "GBP", source: "Fixture" }]]),
      new Map(),
    );
    script.refreshSummary_(view[0], previous, mode, hasPrices, now);
    previous = view[0];
    return parseSnapshot(Papa.unparse(view)).refresh;
  }
  const first = run("all", true, morning);
  assert.equal(first.full, morning.toISOString());
  assert.equal(first.etfs, first.full);
  const second = run("etfs", true, evening);
  assert.deepEqual(second, { full: first.full, etfs: evening.toISOString(), since: start });
  assert.deepEqual(run("stored", false, new Date()), second);
  assert.deepEqual(run("all", false, new Date()), second);
});

test("UK refresh deadlines include grace and distinguish missing full and ETF runs", () => {
  const refresh = { since: "2026-06-01T00:00:00Z" };
  const due = (time) => refreshStatus(refresh, new Date("2026-06-01T" + time + ":00Z")).overdue;
  assert.deepEqual(due("06:14"), []);
  assert.deepEqual(due("06:15"), ["Full"]);
  assert.deepEqual(due("18:15"), ["Full", "ETF"]);
  refresh.etfs = "2026-06-01T17:10:00Z";
  assert.deepEqual(due("18:15"), ["Full"]);
  refresh.full = "2026-06-01T05:10:00Z";
  assert.deepEqual(due("18:15"), []);
  assert.deepEqual(refreshStatus({}), { last: "", overdue: [] });
});

test("both clock changes, midnight and initial installation use London calendar days", () => {
  for (const [day, hour] of [
    ["2026-03-29", 6],
    ["2026-10-25", 7],
  ]) {
    const since = day + "T00:00:00Z";
    const at = new Date(day + "T0" + hour + ":15:00Z");
    assert.deepEqual(refreshStatus({ since }, at).overdue, ["Full"]);
    assert.deepEqual(refreshStatus({ since: at.toISOString() }, at).overdue, []);
  }
  const since = "2026-01-01T10:00:00Z";
  assert.deepEqual(refreshStatus({ since }, new Date("2026-01-02T01:00:00Z")).overdue, ["ETF"]);
});

test("install is repeatable, preserves unrelated triggers and rejects conflicting refreshes", () => {
  const s = appsScript();
  const triggers = [];
  const unrelated = { getHandlerFunction: () => "other" };
  triggers.push(unrelated);
  const cells = { A2: "Provider" };
  const sheet = {
    getRange(range) {
      return {
        getValue: () => cells[range],
        setValues: ([[tag, start]]) => {
          cells.J1 = tag;
          cells.K1 = start;
        },
        clearContent: () => {
          delete cells.J1;
          delete cells.K1;
        },
      };
    },
  };
  s.trackerBook_ = () => ({ getSheetByName: () => sheet });
  s.LockService = { getUserLock: () => ({ waitLock() {}, releaseLock() {} }) };
  s.SpreadsheetApp = { flush() {} };
  s.ScriptApp = {
    getProjectTriggers: () => triggers.slice(),
    deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
    newTrigger(name) {
      return {
        getHandlerFunction: () => name,
        timeBased() {
          return this;
        },
        atHour(h) {
          this.hour = h;
          return this;
        },
        everyDays(days) {
          assert.equal(days, 1);
          return this;
        },
        inTimezone(zone) {
          assert.equal(zone, "Europe/London");
          return this;
        },
        create() {
          triggers.push(this);
          return this;
        },
      };
    },
  };
  s.installPriceSchedule();
  s.installPriceSchedule();
  assert.deepEqual(
    triggers.slice(1).map((t) => t.hour),
    [6, 18],
  );
  assert.ok(cells.K1);
  triggers.push(triggers[1]);
  assert.throws(() => s.installPriceSchedule(), /Duplicate triggers/);
  triggers.pop();
  s.removePriceSchedule();
  assert.deepEqual(triggers, [unrelated]);
  assert.equal(cells.K1, undefined);
  triggers.push({ getHandlerFunction: () => "refreshTracker" });
  assert.throws(() => s.installPriceSchedule(), /existing refresh triggers/);
});

test("one edit trigger routes linked workbook changes without fetching prices", () => {
  const s = appsScript();
  const triggers = [];
  const calls = [];
  const book = { getId: () => "linked", getSheetByName: () => ({ getRange: () => ({ setNote() {} }) }) };
  s.trackerBook_ = () => book;
  s.LockService = { getUserLock: () => ({ waitLock() {}, releaseLock() {} }) };
  s.updateCash_ = (editing) => calls.push(editing);
  s.ScriptApp = {
    EventType: { ON_EDIT: "edit" },
    getProjectTriggers: () => triggers,
    newTrigger(name) {
      return {
        getHandlerFunction: () => name,
        getTriggerSourceId: book.getId,
        getEventType: () => "edit",
        forSpreadsheet(target) {
          assert.equal(target, book);
          return this;
        },
        onEdit() {
          return this;
        },
        create() {
          triggers.push(this);
        },
      };
    },
  };
  s.updateTracker_ = (mode) => calls.push(mode);
  s.installCashEditTrigger();
  s.installTrackerEditTrigger();
  assert.equal(triggers.length, 1);
  assert.equal(triggers[0].getHandlerFunction(), "trackerEdited");
  triggers[0].getHandlerFunction = () => "cashEdited";
  s.installTrackerEditTrigger();
  assert.equal(triggers.length, 1);
  const flags = new Map();
  s.pendingEdit_ = (_, name, reason) => flags.set(name, reason);
  const edit = (name, row, col, values = [], source = book) => {
    s.tableRows_ = () => [...Array(row - 2).fill([]), ...values];
    return s.cashEdited({
      source,
      range: {
        getSheet: () => ({ getName: () => name, getRange: () => ({ getValues: () => values }) }),
        getLastColumn: () => col,
        getRow: () => row,
        getLastRow: () => row + Math.max(0, values.length - 1),
        getColumn: () => col,
      },
    });
  };
  edit("Cash", 1, 4);
  edit("Cash", 2, 7);
  edit("Cash", 2, 5, [], { getId: () => "other" });
  edit("Cash", 5, 1);
  edit("Cash", 3, 8);
  edit("Cash", 2, 8);
  edit("Current", 3, 1);
  edit("Prices", 3, 1);
  edit("Fees", 2, 8);
  edit("Holdings", 3, 4, [["A", "EQ", "2024-02-29", 0]]);
  edit("Balances", 2, 3, [["A", "2024-02-29", "", 0]]);
  edit("Fees", 2, 1, [
    ["Fund", "EQ", 0, "", "", "", ""],
    ["Platform", "P", 0, 0, "", 0, "Separate"],
  ]);
  edit("Holdings", 3, 1, [["", "", "", ""]]);
  assert.deepEqual(calls, [false, false, false, true, true, "stored", "stored", "stored", "stored"]);
  const notices = [];
  book.toast = (message) => notices.push(message);
  edit("Holdings", 2, 1, [["A", "EQ", "2024-02-29", ""]]);
  edit("Balances", 3, 1, [["A", "", 100, ""]]);
  edit("Fees", 4, 1, [["Platform", "P", 0, 0, "", "", "Separate"]]);
  assert.equal(notices.length, 3);
  assert.equal(calls.length, 9);
  assert.equal(flags.get("Holdings"), "Complete row 2");
  edit("Owners", 2, 4, [
    ["A", "Alex", "blue", 1],
    ["B", "Robin", "racing-green", 2],
    ["C", "Sam", "pink", 3],
  ]);
  assert.deepEqual(calls.slice(9), ["stored"]);
  edit("Holdings", 2, 4, [["A", "EQ", "2024-02-29", 1]]);
  assert.equal(flags.get("Holdings"), "");
  edit("Accounts", 2, 1, [["P", "A", "Platform", "ISA", "", "owner"]]);
  edit("Instruments", 2, 1, [["X", "Example", "", "", "", "", "GBP", "GBP", "Fixture", "", "Close"]]);
  assert.deepEqual(calls.slice(10), ["stored", "stored", "stored"]);
  flags.set("Crypto", "Incomplete");
  s.updateCrypto_ = (mode) => {
    assert.equal(mode, "edit");
    return false;
  };
  edit("Crypto", 2, 3);
  assert.equal(flags.get("Crypto"), "Incomplete");
  s.updateCrypto_ = () => true;
  edit("Crypto", 2, 3);
  assert.equal(flags.get("Crypto"), "");
  s.updateCash_ = () => {
    throw Error("Invalid balance");
  };
  assert.throws(() => edit("Cash", 2, 5), /Invalid balance/);
  assert.equal(flags.get("Cash"), "Check changes in Sheets");
});

test("morning cash rollover and investment refresh run independently and propagate failures", () => {
  const app = appsScript();
  const entries = [
    ["C", "Bank", "Alex", "2026-12-31", 50, ""],
    ["C", "Bank", "Alex", "2027-01-01", 90, ""],
  ];
  let day = "2026-12-31",
    cash,
    attempts = 0;
  app.refreshCash = () => {
    cash = app.latestCash_(entries, day)[0][4];
  };
  app.refreshTracker = () => {
    attempts++;
  };
  app.scheduledFullRefresh();
  assert.equal(cash, 50);
  day = "2027-01-01";
  app.refreshTracker = () => {
    attempts++;
    throw Error("market unavailable");
  };
  assert.throws(() => app.scheduledFullRefresh(), /market unavailable/);
  assert.equal(cash, 90);
  app.refreshCash = () => {
    throw Error("cash invalid");
  };
  assert.throws(() => app.scheduledFullRefresh(), /market unavailable.*cash invalid/);
  app.refreshTracker = () => {
    attempts++;
  };
  assert.throws(() => app.scheduledFullRefresh(), /cash invalid/);
  assert.equal(attempts, 4);
});

test("edit checks distinguish missing required cells from zero and optional fields", () => {
  const app = appsScript();
  for (const [name, row, required] of [
    ["Holdings", ["P", "X", "2024-02-29", 0], [0, 1, 2, 3]],
    ["Accounts", ["P", "A", "Provider", "ISA", "", "owner"], [0, 1, 2, 3, 5]],
    ["Instruments", ["X", "Example", "", "", "", "", "GBP", "GBX", "Feed", "", "Bid"], [0, 1, 6, 7, 8, 10]],
    ["Fees", ["Platform", "Example", 0, 0, "", 0, "Separate"], [0, 1, 2, 3, 5, 6]],
    ["Fees", ["Platform", "Example", 0, "", "", 0, "All-in"], [0, 1, 2, 5, 6]],
    ["Fees", ["Fund", "X", 0, "", "", "", ""], [0, 1, 2]],
    ["Owners", ["owner", "Example", "", ""], [0, 1]],
  ]) {
    assert.equal(app.incompleteEdit_(name, row), false, name);
    assert.equal(
      app.incompleteEdit_(
        name,
        row.map(() => ""),
      ),
      false,
      name,
    );
    for (const index of required) {
      const partial = [...row];
      partial[index] = "";
      assert.equal(app.incompleteEdit_(name, partial), true, name + " column " + index);
    }
  }
});

test("same-minute installation and completion count at the exact schedule boundary", () => {
  const since = "2026-01-31T06:00:00Z";
  const now = new Date("2026-01-31T07:15:00Z");
  assert.deepEqual(refreshStatus({ since }, now).overdue, ["Full"]);
  const morning = refreshStatus({ since, full: since }, now);
  assert.deepEqual(morning.overdue, []);
  assert.match(morning.last, /31 Jan 2026.*06:00 GMT/);
  const etfs = "2026-01-31T18:00:00Z";
  const night = new Date("2026-02-01T01:00:00Z");
  assert.deepEqual(refreshStatus({ since, full: since, etfs }, night).overdue, []);
  assert.match(refreshStatus({ since, full: since, etfs }, night).last, /31 Jan 2026.*18:00 GMT/);
  assert.match(refreshStatus({ etfs }, night).last, /18:00 GMT/);
});

test("crypto setup installs one hourly job alongside the separate evening ETF refresh", () => {
  const app = appsScript();
  const modes = [];
  const triggers = [{ getHandlerFunction: () => "scheduledEtfRefresh" }];
  app.updateCrypto_ = (mode) => modes.push(mode);
  app.updateTracker_ = (mode) => modes.push(mode);
  app.ScriptApp = {
    getProjectTriggers: () => triggers,
    newTrigger: (name) => ({
      timeBased() {
        return this;
      },
      everyHours(hours) {
        assert.equal(hours, 1);
        return this;
      },
      create() {
        triggers.push({ getHandlerFunction: () => name });
      },
    }),
  };
  app.setupCrypto();
  app.setupCrypto();
  app.scheduledEtfRefresh();
  assert.deepEqual(modes, ["setup", "setup", "etfs"]);
  assert.deepEqual(
    triggers.map((t) => t.getHandlerFunction()),
    ["scheduledEtfRefresh", "refreshCrypto"],
  );
});
