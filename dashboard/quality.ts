import { column, checkHeaders } from "../shared/current.ts";
import type { Snapshot, Check } from "../shared/types.ts";
import { refreshStatus } from "./freshness.ts";

const ukDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" });
const ukTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const showTime = (stamp = "") => (Number.isFinite(Date.parse(stamp)) ? ukTime.format(new Date(stamp)) : "—");

export function readQuality(summary: string[], cells: string[]) {
  if (summary[column.checks] !== checkHeaders[0]) return null;
  if (summary[column.cryptoChecks] !== checkHeaders[1]) throw Error("Check the quality headings in Current.");
  function checks(index: number) {
    let list;
    try {
      list = JSON.parse(cells[index] || "[]");
    } catch {
      throw Error("Invalid price checks in Current.");
    }
    if (!Array.isArray(list)) throw Error("Invalid price checks in Current.");
    return new Map<string, Check>(list.map((check) => [check.id, check]));
  }
  const pending = summary
    .slice(column.pending, column.end)
    .flatMap((name, i) => (cells[column.pending + i] ? [{ name, message: cells[column.pending + i] }] : []));
  return { investments: checks(column.checks), crypto: checks(column.cryptoChecks), pending };
}

// Count weekdays strictly after the effective date, through today in London.
export function staleMarketDate(day: string, now: Date, threshold = 2) {
  const date = new Date(ukDate.format(now));
  let weekdays = 0;
  while (date > new Date(day)) {
    if (date.getUTCDay() % 6 && ++weekdays > threshold) return true;
    date.setUTCDate(date.getUTCDate() - 1);
  }
  return false;
}

function describe(
  name: string,
  date: string,
  check: Check | undefined,
  stale: boolean,
  missing: boolean,
  fallback?: string,
  rate = false,
) {
  const result = check?.result ?? "";
  let message = "";
  if (missing) message = "No verified price";
  else if (result === "Quarantined") message = "Quarantined";
  else if (result === "Older quote") message = "Older quote ignored";
  else if (result === "Failed") message = "Failed · " + (check?.reason || "Retrieval unavailable");
  else if (result === "Large move") message = "Large move";
  else if (!check && fallback && fallback !== "OK") message = fallback;
  if (
    ["Large move", "Quarantined"].includes(result) &&
    typeof check?.movement === "number" &&
    Number.isFinite(check.movement)
  )
    message += " (" + (check?.movement > 0 ? "+" : "") + (100 * check?.movement).toFixed(2) + "%)";
  if (!missing && ["Quarantined", "Failed"].includes(result))
    message += rate ? " · rate withheld" : " · using previous price";
  if (stale && !missing) message += (message ? " · " : "") + "Stale price";
  return {
    name,
    date,
    attempt: showTime(check?.attempt),
    success: showTime(check?.success),
    changed: showTime(check?.changed),
    missing,
    message: message || (check ? "Current" : "No check recorded"),
    warning: !!message || !check,
  };
}

export function qualityReport(snapshot: Snapshot, section: string, owner: string, now = new Date()) {
  const { quality } = snapshot;
  if (!quality) return { items: [], pending: [] };
  const relevant = (row: { owner: string }) => !owner || row.owner === owner;
  const items = [];
  const attempts = [];
  const pending = quality.pending.filter(({ name }) => {
    if (name === "Owners") return true;
    if (["Crypto", "Cash"].includes(name)) return name === section;
    return section === "Investments";
  });
  if (section === "Investments") {
    const active = snapshot.rows.filter((r) => relevant(r) && !r.manual && r.units !== 0);
    for (const [id, row] of new Map(active.map((r) => [r.symbol, r]))) {
      const check = quality.investments.get(id);
      if (check?.attempt) attempts.push(check.attempt);
      const item = describe(row.displayName, row.date, check, staleMarketDate(row.date, now), !!row.missing);
      if (check && !item.warning) {
        const { overdue } = refreshStatus(
          { since: snapshot.refresh?.since, full: check.fullAttempt, etfs: check.attempt },
          now,
        );
        if (overdue.includes("Full") || (check.etf && overdue.includes("ETF"))) {
          item.warning = true;
          item.message = "Scheduled check overdue";
        } else if (check.changed && staleMarketDate(check.changed.slice(0, 10), now, 7)) {
          item.warning = true;
          item.message = "Unchanged for over 7 weekdays";
        }
      }
      items.push(item);
    }
  }
  if (section === "Crypto") {
    const selected = (snapshot.crypto || []).filter((row) => relevant(row) && row.units !== 0);
    for (const [id, row] of new Map(selected.map((r) => [r.id, r]))) {
      const age = now.getTime() - Date.parse(row.stamp ?? "");
      items.push(
        describe(
          row.symbol || "Crypto",
          showTime(row.stamp),
          quality.crypto.get(id),
          age > 5400000 || age < -60000,
          !!row.error,
          row.status,
        ),
      );
      if (row.target) {
        const rate = quality.crypto.get(id + ":rate");
        items.push(
          describe(
            row.symbol + " redemption",
            showTime(rate?.date),
            rate,
            now.getTime() - Date.parse(rate?.date ?? "") > 5400000,
            false,
            row.rate ? "" : "Rate unavailable",
            true,
          ),
        );
      }
    }
  }
  return { items, pending, last: attempts.sort().at(-1) };
}

// Pending edits are recorded by sheet, without an owner. Quote checks are owner-specific.
export function totalWarnings(snapshot: Snapshot, owner: string, now = new Date()) {
  const warnings: string[] = [];
  for (const section of ["Investments", "Cash", "House", "Crypto"]) {
    const { items, pending } = qualityReport(snapshot, section, owner, now);
    const name = section === "Investments" ? "Equity" : section;
    const missing =
      items.some((item) => item.missing) ||
      (section === "Crypto" && snapshot.crypto?.some((row) => (!owner || owner === row.owner) && row.error));
    if (missing) warnings.push(name + " · Price unavailable");
    else if (items.some((item) => item.warning)) warnings.push(name + " · Price warning");
    else if (pending.length) warnings.push(name + " · Changes pending");
  }
  return warnings;
}
