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

function parseDate(date) {
  const uk = date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const iso = uk
    ? [uk[3], uk[2].padStart(2, "0"), uk[1].padStart(2, "0")].join("-")
    : date;
  if (
    !/^\d{4}-\d\d-\d\d$/.test(iso) ||
    !Number.isFinite(Date.parse(iso)) ||
    !new Date(iso).toISOString().startsWith(iso)
  )
    throw Error("Expected price dates or cash dates in YYYY-MM-DD or DD/MM/YYYY format.");
  return iso;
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
  const cash = [];
  const ids = new Set();
  const rows = [];
  function addCash(accountId, name, owner, date, value, platformColour) {
    if (!accountId || ids.has(accountId) || !name.trim())
      throw Error("Missing or duplicate cash account in Current.");
    ids.add(accountId);
    cash.push({ accountId, name: name.trim(), owner: owner || "Family",
      date, value: number(value), platformColour });
  }
  const start = columns.indexOf("Cash ID");
  for (const line of csv.data.slice(header + 1)) {
    if (start >= 0) {
      const block = line.slice(start, start + 6).map(cell => cell.trim());
      if (block.some(Boolean)) {
        const [id, name, owner, day, value, colour] = block;
        if (!name || !day || !value) throw Error("Incomplete cash balance in Current.");
        addCash(id, name, owner, parseDate(day), value, colour);
      }
      if (!line.slice(0, start).some(Boolean)) continue;
    }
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
    if (!type || !date || line.length < 9)
      throw Error("Incomplete holding in CSV.");
    const iso = parseDate(date);
    const field = (name) => line[columns.indexOf(name)]?.trim() || "";
    const category = field("Asset category") || "Investment";
    if (category === "Cash") {
      const accountId = field("Account ID");
      addCash(accountId, type, field("Owner"), iso, value, field("Platform colour"));
      continue;
    }
    if (category !== "Investment" || !provider || !symbol)
      throw Error("Incomplete holding or unknown asset category in Current.");
    const manual = status === "Manual balance";
    if (manual && !["Cash", "Pending tax relief"].includes(symbol))
      throw Error("Unknown balance type in Current.");
    rows.push({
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
    });
  }
  cash.sort((a, b) => b.value - a.value);
  const summary = csv.data[header - 1] || [];
  const expenses = summary[22] === "Base expenses GBP/month" ? summary[23] : "";
  const monthlyExpenses = expenses?.trim() ? number(expenses) : null;
  const house = parseHouse(summary);
  return { rows, cash, house, crypto: parseCrypto(summary, columns), monthlyExpenses, refresh: {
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

// Divide before rounding down. Half spending can cover an extra whole month.
export function cashCoverage(total, monthlyExpenses) {
  const monthlyPence = Math.round(monthlyExpenses * 100);
  if (!Number.isFinite(monthlyPence) || monthlyPence <= 0) return null;
  const available = Math.round(total * 100);
  return {
    full: Math.floor(available / monthlyPence),
    half: Math.floor((2 * available) / monthlyPence),
  };
}

// Unassigned and shared accounts contribute only to the combined view.
export function cashForOwner(cash, owner = "") {
  return owner ? cash.filter(item => item.owner === owner) : cash;
}

function parseHouse(summary) {
  if (summary[24] !== "Home equity GBP" || !summary[25]?.trim()) return null;
  const owners = summary.slice(26, 28).map(name => name.trim());
  const amount = summary[25].replace(/[£,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(amount) || !Number.isFinite(Number(amount)) ||
      owners.length !== 2 || owners.some(name => !name) || owners[0] === owners[1])
    return null;
  return { equity: Number(amount), owners };
}

export function houseEquity(house, owner = "") {
  if (!house) return null;
  if (!owner) return house.equity;
  return house.owners.includes(owner) ? house.equity / 2 : null;
}

function parseCrypto(summary, columns) {
  if (summary[28] !== "Crypto owner") return null;
  const [owner, base, units, token, staked, market, tokenMarket, rate, stamp, status] =
    Array.from({length: 10}, (_, i) => columns[28+i]?.trim() || "");
  if (!units && !staked) return null;
  if (!owner || !base || !token || base === token || !units || !staked ||
      !Number.isFinite(Date.parse(stamp)) || ![market, tokenMarket, rate].every(x => x && number(x) > 0))
    return { owner, error: true };
  const assets = [[base, units, market], [token, staked, tokenMarket]].map(([symbol, count, price]) =>
    ({ symbol, units: number(count), price: number(price), value: number(count) * number(price) }));
  const redeemed = assets[1].units * number(rate);
  return { owner, assets, stamp, status, rate: number(rate), value: sum(assets),
    redeemed, equivalent: assets[0].units + redeemed };
}
