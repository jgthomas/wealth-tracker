import {
  column,
  investmentHeaders,
  cashHeaders,
  cryptoHeaders,
  incomeHeaders,
  scenarioHeaders,
  annuityHeaders,
  houseRangeHeaders,
  houseRangeStart,
} from "../shared/current.ts";
import type { Holding, Snapshot, CashAccount, House, Token, CryptoRow } from "../shared/types.ts";
type Valued = { value: number | null };
import { readQuality } from "./quality.ts";
import Papa from "papaparse";
import { feeRates } from "./fees.ts";

export const sum = (items: Valued[]) => items.reduce((total, item) => total + (item.value ?? 0), 0);
export const unitTotal = (items: Holding[]) => items.reduce((total, item) => total + (item.units ?? 0), 0);
export const percent = (value: number, total: number) => (total ? (100 * value) / total : 0);

// Unformatted Sheets quantities can use scientific notation for very small amounts.
function number(text: unknown) {
  const input = String(text ?? "").trim();
  if (!/^£?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?(?:e-\d+)?$/i.test(input))
    throw Error("Missing or invalid units, price or valuation. Check the Current sheet.");
  const value = Number(input.replace(/[£,]/g, ""));
  if (!Number.isFinite(value) || (value === 0 && /[1-9]/.test(input.split(/e/i)[0])))
    throw Error("Invalid numeric amount in Current.");
  return value;
}

function cashAmount(text: string) {
  const value = number(text);
  const pence = Math.round(value * 100);
  if (!Number.isSafeInteger(pence) || (value > 0 && !pence) || Math.abs(value * 100 - pence) > 1e-6)
    throw Error("Cash and expenses must be in whole pence.");
  return pence / 100;
}

export const cashTotal = (items: Valued[]) =>
  items.reduce((pence, item) => pence + Math.round((item.value ?? 0) * 100), 0) / 100;

function reconcile(expected: number, actual: number, allowance: number, label: string) {
  // The raw API retains precision. Only formatted CSV cells incur rounding allowances.
  const noise = Math.max(1, Math.abs(expected), Math.abs(actual)) * 1e-13;
  if (
    !Number.isFinite(expected) ||
    !Number.isFinite(actual) ||
    Math.abs(actual - expected) > allowance + noise
  )
    throw Error(label + " does not reconcile. Check the Current sheet.");
}

function parseDate(date: string) {
  const uk = date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const iso = uk ? [uk[3], uk[2].padStart(2, "0"), uk[1].padStart(2, "0")].join("-") : date;
  if (
    !/^\d{4}-\d\d-\d\d$/.test(iso) ||
    !Number.isFinite(Date.parse(iso)) ||
    !new Date(iso).toISOString().startsWith(iso)
  )
    throw Error("Expected price dates or cash dates in YYYY-MM-DD or DD/MM/YYYY format.");
  return iso;
}

// General-format cells can expose a Sheets day serial in both CSV and API rows.
function localSalesDate(value: string) {
  if (/^\d{5}$/.test(value))
    return new Date(Date.UTC(1899, 11, 30 + Number(value))).toISOString().slice(0, 10);
  return parseDate(value);
}

export function parseCurrent(text: string) {
  return parseSnapshot(text).rows;
}

export function parseSnapshot(text: string, { raw = false } = {}) {
  const csv = Papa.parse<string[]>(text, { delimiter: ",", skipEmptyLines: "greedy" });
  if (csv.errors.length) throw Error("Select a CSV exported from the Current sheet.");
  return parseSnapshotRows(csv.data, { raw });
}

// Sheets returns ragged arrays with numeric and boolean cells. Normalise only
// the cell representation used for text checks, never the row delimiters.
export function parseSnapshotRows(input: unknown, { raw = true } = {}): Snapshot {
  if (!Array.isArray(input)) throw Error("Expected rows from Current.");
  const data = input.map((row) => {
    if (!Array.isArray(row)) throw Error("Invalid row in Current.");
    return Array.from(row, (cell) => {
      if (cell == null) return "";
      if (typeof cell === "string" || typeof cell === "boolean" || Number.isFinite(cell)) return String(cell);
      throw Error("Invalid cell in Current.");
    });
  });
  const header = data.findIndex((line) => investmentHeaders.every((name, index) => line[index] === name));
  if (header < 0 || header === data.length - 1) throw Error("Select a CSV exported from the Current sheet.");
  const columns = data[header];
  const summary = data[header - 1] || [];
  const quality = readQuality(summary, columns);
  const partial = summary[column.totalLabel] === "Partial value";
  if (partial && !quality) throw Error("Incomplete holding in Current. Check missing prices or units.");
  let roundedRows = 0;
  const cash: CashAccount[] = [];
  const ids = new Set();
  const rows: Holding[] = [];
  function addCash(
    accountId: string,
    name: string,
    owner: string,
    date: string,
    value: string,
    platformColour: string,
  ) {
    if (!accountId || ids.has(accountId) || !name.trim())
      throw Error("Missing or duplicate cash account in Current.");
    ids.add(accountId);
    cash.push({
      accountId,
      name: name.trim(),
      owner: owner || "Family",
      date,
      value: cashAmount(value),
      platformColour,
    });
  }
  const start = columns.indexOf(cashHeaders[0]);
  for (const line of data.slice(header + 1)) {
    if (!line.slice(0, column.crypto).some(Boolean)) continue;
    if (start >= 0) {
      const block = line.slice(start, start + cashHeaders.length).map((cell) => cell.trim());
      if (block.some(Boolean)) {
        const [id, name, owner, day, value, colour] = block;
        if (!name || !day || !value) throw Error("Incomplete cash balance in Current.");
        addCash(id, name, owner, parseDate(day), value, colour);
      }
      if (!line.slice(0, start).some(Boolean)) continue;
    }
    const [provider, type, portfolio, symbol, units, date, price, value, status] = line;
    const missing = partial && status === "Missing price" && !value && !price && !date;
    if (!type || (!date && !missing && status !== "Closed") || line.length < investmentHeaders.length)
      throw Error("Incomplete holding in CSV.");
    const iso = date ? parseDate(date) : "";
    const field = (name: string) => line[columns.indexOf(name)]?.trim() || "";
    const category = field("Asset category") || "Investment";
    if (category === "Cash") {
      const accountId = field("Account ID");
      addCash(accountId, type, field("Owner"), iso, value, field("Platform colour"));
      continue;
    }
    if (category !== "Investment" || !provider || !symbol)
      throw Error("Incomplete holding or unknown asset category in Current.");
    const manual = status === "Manual balance";
    if (manual && (units || price || !["Cash", "Pending tax relief"].includes(symbol)))
      throw Error("Unknown balance type in Current.");
    const quantity = manual ? null : number(units);
    const amount = missing ? null : manual ? cashAmount(value) : number(value);
    const closed = !manual && quantity === 0;
    const unitPrice = manual || missing || (closed && !price) ? null : number(price);
    if (!manual && !missing) {
      if ((!closed && (!unitPrice || !iso)) || (status === "Closed" && !closed))
        throw Error("Invalid price or closed position for " + symbol);
      const roundedPrice = !raw && price.trim().startsWith("£");
      const formatted = roundedPrice || (!raw && value.trim().startsWith("£"));
      const allowance = closed ? 0 : (formatted ? 0.005 : 0) + (roundedPrice ? quantity! * 0.0000005 : 0);
      reconcile(
        closed ? 0 : quantity! * unitPrice!,
        amount!,
        allowance,
        provider + " / " + symbol + " valuation",
      );
      if (formatted && !closed) roundedRows++;
    }
    rows.push({
      ...(missing ? { missing: true } : {}),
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
      units: quantity,
      date: iso,
      price: unitPrice,
      value: amount,
      status,
    });
  }
  cash.sort((a, b) => b.value - a.value);
  if (partial && !rows.some((r) => r.missing)) throw Error("Incomplete holding in Current.");
  if (summary[column.totalLabel] === "Total value" || partial) {
    const roundedSummary = !raw && summary[column.total]?.trim().startsWith("£");
    reconcile(
      portfolio(rows.filter((r) => !r.missing)).total!,
      number(summary[column.total]),
      0.005 * (roundedRows + Number(roundedSummary)),
      "Investment total including cash and relief",
    );
  } else if (raw || summary[column.totalLabel] || summary[column.total] || summary[column.asOf] === "As of") {
    throw Error("Unrecognised Current summary. Check the portfolio total.");
  }
  const expenses =
    summary[column.expensesLabel] === "Base expenses GBP/month" ? summary[column.expenses] : "";
  const monthlyExpenses = expenses?.trim() ? cashAmount(expenses) : null;
  // Current!AX4:AY5 sits below the income settings. Older exports omit it.
  const budgets = data.findIndex(
    (row) => row[column.end] === "Cut back GBP/month" && row[column.end + 1] === "Bills only GBP/month",
  );
  const extraExpense = (offset: number) => {
    const value = budgets < 0 ? "" : data[budgets + 1]?.[column.end + offset];
    return value?.trim() ? cashAmount(value) : null;
  };
  const house = parseHouse(summary, columns, data.slice(header, header + 4));
  const salesHeader = data.findIndex((row) => row[houseRangeStart] === "Local sales checked");
  if (house && salesHeader >= 0) {
    const checked = data[salesHeader][houseRangeStart + 1];
    if (checked && checked !== "0") {
      const sales = data.slice(salesHeader + 2, salesHeader + 12).flatMap((row) => {
        const [date, type, price] = row.slice(houseRangeStart, houseRangeStart + 3);
        if (!date && !type && !price) return [];
        if (!["Semi-detached", "Terraced"].includes(type) || !number(price))
          throw Error("Check local sales in House.");
        return [{ date: localSalesDate(date), type, price: number(price) }];
      });
      if (sales.length) house.local = { checked: localSalesDate(checked), sales };
    }
  }
  const scenarioStart = column.end + incomeHeaders.length;
  const hasScenario = scenarioHeaders.every((label, i) => summary[scenarioStart + i] === label);
  const annuityStart = scenarioStart + scenarioHeaders.length;
  const hasAnnuity = annuityHeaders.every((label, i) => summary[annuityStart + i] === label);
  const incomeEnd = !hasScenario
    ? scenarioStart
    : hasAnnuity
      ? annuityStart + annuityHeaders.length
      : annuityStart;
  const hasIncome = incomeHeaders.every((label, i) => summary[column.end + i] === label);
  return {
    ...(hasIncome ? { income: columns.slice(column.end, incomeEnd) } : {}),
    rows,
    cash,
    house,
    quality,
    crypto: parseCrypto(summary, data.slice(header)),
    monthlyExpenses,
    cutBackExpenses: extraExpense(0),
    billsOnlyExpenses: extraExpense(1),
    refresh: {
      full: summary[column.fullLabel] === "Full refresh" ? summary[column.full] : "",
      etfs: summary[column.etfLabel] === "ETF refresh" ? summary[column.etfs] : "",
      since: summary[column.sinceLabel] === "Schedule since" ? summary[column.since] : "",
    },
  };
}

export function groups(key: "account" | "provider" | "symbol" | "type", items: Holding[]) {
  const map = new Map<string, Holding[]>();
  for (const row of items) {
    const name = key === "account" ? row.accountId || JSON.stringify([row.provider, row.type]) : row[key];
    if (!map.has(name)) map.set(name, []);
    map.get(name)!.push(row);
  }
  return Array.from(map, ([name, items]) => ({
    name,
    items,
    value: sum(items),
  })).sort((a, b) => b.value - a.value);
}

export function wrapperType(row: Holding) {
  const wrapper = (row.wrapper || row.type || "").trim();
  if (["Pension", "SIPP", "Workplace pension"].includes(wrapper)) return "Pension";
  return /\bISA$/i.test(wrapper) ? "ISA" : "Other";
}

export function accountSplit(rows: Holding[]) {
  const pensions = { label: "Pension", colour: "var(--pension)", value: 0 };
  const isas = {
    label: "ISA",
    colour: "#f5ce36",
    value: 0,
  };
  const other = { label: "Other", colour: "#899aa8", value: 0 };
  for (const row of rows) {
    const wrapper = wrapperType(row);
    if (wrapper === "Pension") {
      pensions.value += row.value ?? 0;
    } else if (wrapper === "ISA") {
      isas.value += row.value ?? 0;
    } else {
      other.value += row.value ?? 0;
    }
  }
  return other.value ? [pensions, other, isas] : [pensions, isas];
}

export function portfolio(allRows: Holding[], owner = "") {
  // Keep closed positions in the source for owner navigation, never in active totals.
  const rows = allRows.filter((r) => (!owner || r.owner === owner) && (r.manual || r.units !== 0));
  const investments = rows.filter((r) => !r.manual);
  const invested = sum(investments);
  return {
    rows,
    investments,
    accounts: groups("account", rows),
    providers: groups("provider", rows),
    funds: groups("symbol", rows),
    balances: groups(
      "symbol",
      rows.filter((r) => r.manual),
    ),
    count: new Set(investments.map((r) => r.symbol)).size,
    total: rows.some((r) => r.missing) ? null : invested + cashTotal(rows.filter((r) => r.manual)),
    invested,
  };
}

// Divide before rounding down. Half spending can cover an extra whole month.
export function cashCoverage(total: number, monthlyExpenses: number | null) {
  const monthlyPence = Math.round(Number(monthlyExpenses) * 100);
  if (!Number.isFinite(monthlyPence) || monthlyPence <= 0) return null;
  const available = Math.round(total * 100);
  return {
    full: Math.floor(available / monthlyPence),
    half: Math.floor((2 * available) / monthlyPence),
  };
}

// Unassigned and shared accounts contribute only to the combined view.
export function cashForOwner(cash: CashAccount[], owner = "") {
  return owner ? cash.filter((item) => item.owner === owner) : cash;
}

function parseHouse(summary: string[], columns: string[], lines: string[][]): House | null {
  const start = houseRangeStart;
  const hasRange = houseRangeHeaders.every((name, i) => summary[start + i] === name);
  const choice = hasRange ? columns[start + 2]?.trim() : "";
  const selected = choice ? Number(choice) : 0;
  if (
    choice &&
    (!/^[1-4](?:\.0+)?$/.test(choice) ||
      !summary[column.equity]?.trim() ||
      summary[column.equity].startsWith("#"))
  )
    throw Error("Check the selected sale price and equity in House.");
  if (summary[column.houseLabel] !== "Home equity GBP" || !summary[column.equity]?.trim()) return null;
  const owners = summary.slice(column.owners, column.crypto).map((name) => name.trim());
  if (owners.length !== 2 || owners.some((name) => !name) || owners[0] === owners[1]) return null;
  const equity = summary[column.equity].trim();
  const amount = equity.startsWith("-") ? -number(equity.slice(1)) : number(equity);
  const date = summary[column.houseDate] === "Home equity date" ? columns[column.houseDate]?.trim() : "";
  const house: House = { equity: amount, owners, date: date ? parseDate(date) : null };
  if (hasRange) {
    const scenarios = lines.flatMap((line, i) => {
      const sale = line[start]?.trim(),
        value = line[start + 1]?.trim();
      if (!sale || !value || !number(sale)) return [];
      return [
        {
          scenario: i + 1,
          sale: number(sale),
          equity: value.startsWith("-") ? -number(value.slice(1)) : number(value),
          selected: selected === i + 1,
        },
      ];
    });
    if (selected && scenarios.find((item) => item.selected)?.equity !== amount)
      throw Error("Selected House scenario does not match home equity.");
    if (scenarios.length === 4) house.scenarios = scenarios.sort((a, b) => a.sale - b.sale);
  }
  return house;
}

export function houseEquity(house: House | null, owner = "") {
  if (!house) return null;
  if (!owner) return house.equity;
  return house.owners.includes(owner) ? house.equity / 2 : null;
}

function parseCrypto(summary: string[], lines: string[][]): CryptoRow[] | null {
  if (summary[column.crypto] !== cryptoHeaders[0]) return null;
  let records = lines
    .map((line) => line.slice(column.crypto, column.houseDate))
    .filter((row) => row.some(Boolean));
  // The original single-pair export stored both balances beside the investment headers.
  if (summary[column.legacyBase] === "Base" && records.length) {
    const [owner, base, units, token, staked, price, tokenPrice, rate, stamp, status] = records[0];
    records = [
      [owner, base, units, base, price, "", stamp, status],
      [owner, token, staked, token, tokenPrice, "", stamp, status, base, rate],
    ];
  }
  if (!records.length) return null;
  return records.map((row) => {
    const [owner, symbol, units, id, price, , stamp, status, target, rate] = row.map((s) => s.trim());
    try {
      if (!owner || !symbol || !id || !Number.isFinite(Date.parse(stamp)) || !(number(price) > 0))
        return { owner, id, symbol, error: true };
      return {
        owner,
        symbol,
        id,
        units: number(units),
        price: number(price),
        stamp,
        status,
        target,
        rate: rate ? number(rate) : null,
      };
    } catch {
      return { owner, id, symbol, error: true };
    }
  });
}

export function cryptoForOwner(records: CryptoRow[], owner = "") {
  const selected = records.filter((row) => !owner || row.owner === owner);
  if (!selected.length) return null;
  const byId = new Map<string, Token>();
  const seen = new Set();
  for (const row of selected) {
    const key = JSON.stringify([row.owner, row.id]);
    const asset = byId.get(row.id);
    if (row.error || seen.has(key) || (asset && (asset.price !== row.price || asset.symbol !== row.symbol)))
      return { error: true as const };
    seen.add(key);
    if (asset) asset.units += row.units;
    else byId.set(row.id, { ...row });
  }
  const assets = [...byId.values()].map((a) => ({ ...a, value: a.price * a.units }));
  const token = assets.find((a) => a.target && a.units > 0);
  const base = assets.find((a) => a.symbol === token?.target);
  const redeemed = token?.rate ? token.units * token.rate : null;
  return {
    assets,
    value: sum(assets),
    stamp: selected.map((a) => a.stamp).sort()[0],
    failed: selected.some((a) => a.status !== "OK" && a.status !== "Redemption unavailable"),
    token,
    redeemed,
    equivalent: redeemed === null ? null : (base?.units ?? 0) + redeemed,
  };
}
