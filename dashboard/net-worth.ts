import { pensionValuation } from "./income.ts";
import {
  accountSplit,
  cashForOwner,
  cashTotal,
  cryptoForOwner,
  houseEquity,
  percent,
  portfolio,
  sum,
} from "./portfolio.ts";
import type { CashAccount, Snapshot } from "../shared/types.ts";

type Asset = { name: string; value: number; colour: string };

function breakdown(items: Asset[]) {
  const active = items.filter((item) => item.value !== 0).sort((a, b) => b.value - a.value);
  const total = sum(active);
  const canChart = active.length > 0 && active.every((item) => item.value > 0);
  const parts = active.map((item) => ({ ...item, share: canChart ? percent(item.value, total) : null }));
  return { parts, total, canChart };
}
export type Breakdown = ReturnType<typeof breakdown>;

export function cashUpdate(accounts: CashAccount[]) {
  return accounts
    .map((item) => item.date)
    .sort()
    .at(-1);
}

function oldestUpdate(assets: { name: string; updated?: string | null }[]) {
  const dates = [];
  for (const { name, updated } of assets) {
    if (!updated || !Number.isFinite(Date.parse(updated))) return "Update date unavailable";
    const dayOnly = updated.length === 10;
    const date = new Date(updated);
    const day = dayOnly ? updated : date.toLocaleDateString("sv-SE", { timeZone: "Europe/London" });
    const display = dayOnly
      ? date.toLocaleDateString("en-GB", { timeZone: "UTC", dateStyle: "medium" })
      : date.toLocaleString("en-GB", {
          timeZone: "Europe/London",
          dateStyle: "medium",
          timeStyle: "short",
        });
    dates.push({ name, day, time: dayOnly ? -Infinity : date.getTime(), display });
  }
  if (!dates.length) return "Update date unavailable";
  const oldest = dates.sort((a, b) => a.day.localeCompare(b.day) || a.time - b.time)[0];
  return "Oldest update · " + oldest.name + " · " + oldest.display;
}

export function netWorth(snapshot: Snapshot, owner = "", sample = false, includeTeachers = true) {
  const { total: equity, rows } = portfolio(snapshot.rows, owner);
  const accounts = cashForOwner(snapshot.cash, owner).filter((account) => account.value > 0);
  const cash = cashTotal(accounts);
  const house = houseEquity(snapshot.house, owner) ?? 0;
  const tokens = (snapshot.crypto ?? []).filter((row) => row.units !== 0 && (!owner || row.owner === owner));
  const crypto = cryptoForOwner(snapshot.crypto ?? [], owner);
  if (equity === null || crypto?.error) return null;

  // A later refresh of a different holding must not advance this holding's timestamp.
  const update = oldestUpdate([
    ...rows
      .filter((row) => row.value)
      .map((row) => ({
        name: "Equity",
        updated: row.manual
          ? row.date
          : snapshot.quality
            ? snapshot.quality.investments.get(row.symbol)?.success
            : snapshot.refresh.full || row.date,
      })),
    ...accounts.map((account) => ({ name: "Cash", updated: account.date })),
    ...tokens.map((token) => ({ name: "Crypto", updated: token.stamp })),
    ...(house ? [{ name: "House", updated: snapshot.house?.date }] : []),
  ]);
  const db = pensionValuation(snapshot, sample);
  const rvf = !owner || owner === db.second ? db.value : undefined;
  const includedRvf = includeTeachers ? (rvf ?? 0) : 0;
  const assets = breakdown([
    { name: sample ? "Meadow pension*" : "Teachers’ pension*", value: includedRvf, colour: "#cc5083" },
    { name: "Equity", value: equity, colour: "#497adb" },
    { name: "Cash", value: cash, colour: "#16a489" },
    { name: "House", value: house, colour: "#9062cb" },
    { name: "Crypto", value: crypto?.value ?? 0, colour: "#ed992b" },
  ]);
  const wrappers = accountSplit(rows);
  const isa = wrappers.find((part) => part.label === "ISA")!.value;
  const pension = wrappers.find((part) => part.label === "Pension")!.value;
  const other = wrappers.find((part) => part.label === "Other")?.value ?? 0;
  const liquid = breakdown([
    ...assets.parts.filter((asset) => asset.name === "Cash" || asset.name === "Crypto"),
    { name: "Equity", value: isa, colour: "#497adb" },
  ]);
  const invested = breakdown(
    assets.parts.filter((asset) => asset.name === "Equity" || asset.name === "Crypto"),
  );
  const wealth = breakdown([
    { name: "Pension wealth", value: pension + includedRvf, colour: "#497adb" },
    { name: "Financial wealth", value: liquid.total + other, colour: "#16a489" },
    { name: "Property wealth", value: house, colour: "#9062cb" },
  ]);
  if (![assets, liquid, invested, wealth].every((group) => Number.isFinite(group.total))) return null;
  return { assets, liquid, invested, wealth, update, rvf, includedRvf };
}
