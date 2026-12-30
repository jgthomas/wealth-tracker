import Papa from "papaparse";
import { feeRates } from "./fees.mjs";

export const sum = (items) => items.reduce((total, item) => total + item.value, 0);
export const unitTotal = (items) => items.reduce((total, item) => total + item.units, 0);
export const percent = (value, total) => total ? (100 * value) / total : 0;

function number(text) {
  const plain = text.replace(/[£,\s]/g, "");
  if (!/^\d+(\.\d+)?$/.test(plain) || !Number.isFinite(+plain))
    throw Error(
      "Missing or invalid units, price or valuation. Check the Current sheet.",
    );
  return +plain;
}

export function parseCurrent(text) {
  return parseSnapshot(text).rows;
}

export function parseSnapshot(text) {
  const csv = Papa.parse(text, { delimiter: ",", skipEmptyLines: "greedy" });
  const header = csv.data.findIndex(
    (line) =>
      line.slice(0, 9).join("|") ===
      "Provider|Account|Portfolio|Investment|Units|Price date|Unit price|Value|Status",
  );
  if (csv.errors.length || header < 0 || header === csv.data.length - 1)
    throw Error("Select a CSV exported from the Current sheet.");
  const columns = csv.data[header];
  const rows = csv.data.slice(header + 1).map((line) => {
    const [
      provider,
      type,
      portfolio,
      symbol,
      units,
      date,
      price,
      value,
      status,
    ] = line;
    if (!provider || !type || !symbol || !date || line.length < 9)
      throw Error("Incomplete holding in CSV.");
    const uk = date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    const iso = uk
      ? [uk[3], uk[2].padStart(2, "0"), uk[1].padStart(2, "0")].join("-")
      : date;
    if (
      !/^\d{4}-\d\d-\d\d$/.test(iso) ||
      !Number.isFinite(Date.parse(iso)) ||
      !new Date(iso).toISOString().startsWith(iso)
    )
      throw Error("Expected price dates in YYYY-MM-DD or DD/MM/YYYY format.");
    const manual = status === "Manual balance";
    if (manual && !["Cash", "Pending tax relief"].includes(symbol))
      throw Error("Unknown balance type in Current.");
    const field = (name) => line[columns.indexOf(name)]?.trim() || "";
    return {
      fees: feeRates(field),
      owner: field("Owner") || "Unassigned",
      theme: field("Theme"),
      order: Number(field("Display order") || Infinity),
      wrapper: field("Wrapper"),
      platformColour: field("Platform colour"),
      showPortfolio: field("Show portfolio name").toLowerCase() !== "false",
      displayName: field("Display name") || symbol,
      fundColour: field("Fund colour"),
      accountId: field("Account ID"),
      provider,
      type,
      portfolio,
      symbol,
      manual,
      units: manual ? null : number(units),
      date: iso,
      price: manual ? null : number(price),
      value: number(value),
      status,
    };
  });
  const summary = csv.data[header - 1] || [];
  return { rows, refresh: {
    full: summary[4] === "Full refresh" ? summary[5] : "",
    etfs: summary[6] === "ETF refresh" ? summary[7] : "",
    since: summary[9] === "Schedule since" ? summary[10] : "",
  }};
}

export function groups(key, items) {
  const map = new Map();
  for (const row of items) {
    const name =
      key === "account"
        ? row.accountId || JSON.stringify([row.provider, row.type])
        : row[key];
    if (!map.has(name)) map.set(name, []);
    map.get(name).push(row);
  }
  return Array.from(map, ([name, items]) => ({
    name,
    items,
    value: sum(items),
  })).sort((a, b) => b.value - a.value);
}

export function accountSplit(rows) {
  const pensions = { label: "Pension", colour: "#292933", value: 0 };
  const isas = {
    label: "ISA",
    colour: "#f5ce36",
    value: 0,
  };
  const other = { label: "Other", colour: "#899aa8", value: 0 };
  for (const row of rows) {
    const wrapper = row.wrapper || row.type;
    if (["Pension", "SIPP", "Workplace pension"].includes(wrapper)) {
      pensions.value += row.value;
    } else if (/\bISA$/i.test(wrapper.trim())) {
      isas.value += row.value;
    } else {
      other.value += row.value;
    }
  }
  return other.value ? [pensions, other, isas] : [pensions, isas];
}

export function portfolio(allRows, owner = "") {
  const rows = owner ? allRows.filter((r) => r.owner === owner) : allRows;
  const investments = rows.filter((r) => !r.manual);
  return {
    rows,
    investments,
    accounts: groups("account", rows),
    providers: groups("provider", rows),
    funds: groups("symbol", rows),
    balances: groups("symbol", rows.filter((r) => r.manual)),
    count: new Set(investments.map((r) => r.symbol)).size,
    total: sum(rows),
    invested: sum(investments),
  };
}
