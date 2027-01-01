import { $, escape, money, hidden, formatDate, icons } from "./display.ts";
import { allocationRing, categoryColour } from "./charts.ts";
import { cryptoForOwner, cashCoverage, cashForOwner, cashTotal, houseEquity, percent } from "../portfolio.ts";
import type { Snapshot, CashAccount } from "../../shared/types.ts";

const cryptoDigits = new Intl.NumberFormat("en-GB", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
  roundingMode: "trunc",
  useGrouping: false,
});
const cryptoDisplay = new Intl.NumberFormat("en-GB", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  roundingMode: "halfTrunc",
});

function formatCryptoQuantity(value: number) {
  // Ignore digits beyond the third so even a trailing 5999… rounds down.
  return cryptoDisplay.format(Number(cryptoDigits.format(value)));
}

export function renderCrypto(
  currentSnapshot: Snapshot,
  owner: string,
  cashPanel: HTMLElement,
  sample: boolean,
) {
  const cryptoBalance = currentSnapshot.crypto;
  const data = cryptoForOwner(cryptoBalance || [], owner);
  const tracked = data !== null;
  $("h1").textContent = owner ? owner + "’s crypto" : "Crypto overview";
  $("#overview").hidden = tracked && data.error === true;
  const status = $("#price-refresh");
  status.hidden = tracked && data.error === true;
  $("#balances").hidden = true;
  $("#total-label").textContent = "Crypto market value";
  $("#counts").textContent = "";
  if (!tracked) {
    status.classList.remove("overdue");
    status.textContent = "No update for now";
    $("#total").textContent =
      document.documentElement.dataset.portfolio === "pink"
        ? "I have no idea what this is"
        : "I don't invest in this s**t";
    cashPanel.innerHTML =
      '<div class="cash-placeholder"><span aria-hidden="true"><i data-lucide="bitcoin" width="1em" height="1em"></i></span></div>';
    icons();
    return;
  }
  if (data.error) {
    cashPanel.innerHTML =
      '<div class="cash-placeholder">Crypto valuation unavailable. Check units and prices in Sheets.</div>';
    return;
  }
  const base = data.token ? escape(data.token.target) : "";
  const quantity = (n: number) => (hidden ? "••••" : formatCryptoQuantity(n));

  const age = Date.now() - Date.parse(data.stamp!);
  const warning = currentSnapshot?.quality
    ? ""
    : data.failed
      ? "Refresh failed · "
      : age > 5400000 || age < -60000
        ? "Stale prices · "
        : "";
  status.classList.toggle("overdue", !sample && !!warning);
  status.textContent = sample
    ? "Illustrative prices"
    : warning +
      "Prices dated " +
      new Date(data.stamp!).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  $("#total").textContent = money(data.value);
  cashPanel.innerHTML = `<section><h2>Holdings</h2>
    <table class="crypto"><thead><tr><th>Asset</th><th>Units</th><th>Market price</th><th>Value</th></tr></thead>
    <tbody>${data.assets
      .map(
        (item) => `<tr><th scope="row">${escape(item.symbol)}</th>
      <td>${quantity(item.units)}</td><td>${money(item.price)}</td><td>${money(item.value)}</td></tr>`,
      )
      .join("")}</tbody></table>
    <small>Market prices via <a href="https://www.coingecko.com/" rel="noreferrer">CoinGecko</a></small></section>
    ${
      !data.token
        ? ""
        : !data.token.rate
          ? "<section><h2>Redemption rate unavailable</h2></section>"
          : `<section><h2>${base} after redemption</h2><div class="coverage">
      <div>${base} per ${escape(data.token.symbol)}<b>${quantity(data.token.rate)}</b></div>
      <div>From ${escape(data.token.symbol)}<b>${quantity(data.redeemed!)} ${base}</b></div>
      <div>Total ${base}<b>${quantity(data.equivalent!)} ${base}</b></div>
    </div></section>`
    }`;
  icons();
}

function coverageSummary(total: number, monthlyExpenses: number | null) {
  const coverage = cashCoverage(total, monthlyExpenses);
  if (!coverage) return "";
  const months = (n: number) => (hidden ? "•••" : n + (n === 1 ? " month" : " months"));
  return `<section><h2>Emergency coverage</h2><div class="coverage">
    <div>Monthly expenses<b>${money(monthlyExpenses!)}</b></div>
    <div>All expenses<b>${months(coverage.full)}</b></div>
    <div>My half<b>${months(coverage.half)}</b></div>
  </div></section>`;
}

export function renderCash({ cash, monthlyExpenses }: Snapshot, owner: string, cashPanel: HTMLElement) {
  const tracked = cashForOwner(cash, owner);
  $("h1").textContent = owner ? owner + "’s cash" : "Cash overview";
  $("#overview").hidden = false;
  const status = $("#price-refresh");
  status.hidden = false;
  status.classList.remove("overdue");
  const latest = tracked
    .map((item) => item.date)
    .sort()
    .at(-1);
  status.textContent = latest ? "Cash last updated " + formatDate(latest) : "No update for now";
  if (!tracked.length) {
    const messages: Record<string, string> = {
      "racing-green": "I have cash, it's not tracked here",
      pink: "I have no cash, I'm four",
    };
    $("#balances").hidden = true;
    $("#counts").textContent = "";
    $("#total").textContent =
      messages[document.documentElement.dataset.portfolio ?? ""] || "Cash not tracked";
    cashPanel.innerHTML = `<div class="cash-placeholder"><span aria-hidden="true">£</span></div>`;
    icons();
    return;
  }
  const accounts = tracked.filter((item) => item.value > 0);
  const total = cashTotal(accounts);
  const colour = (item: CashAccount) => categoryColour("provider", item.accountId, item);
  $("#balances").hidden = true;
  $("#total").textContent = money(total);
  $("#counts").textContent = accounts.length + (accounts.length === 1 ? " account" : " accounts");
  if (!accounts.length) {
    cashPanel.innerHTML =
      "<section><h2>Account balances</h2>All cash balances are zero.</section>" +
      coverageSummary(total, monthlyExpenses);
    icons();
    return;
  }
  const ring = allocationRing(accounts, accounts.length === 1 ? "Account" : "Accounts", colour);
  cashPanel.innerHTML =
    `<section><h2>Account balances</h2><div class="cash-layout">${ring}
    <table><thead><tr><th>Account</th><th>Allocation</th><th>Balance</th></tr></thead>
    <tbody>${accounts
      .map(
        (item) => `<tr><th scope="row"><i style="background:${colour(item)}"></i>${escape(item.name)}
      <small>${formatDate(item.date)}</small></th>
      <td>${percent(item.value, total).toFixed(1)}%</td><td>${money(item.value)}</td></tr>`,
      )
      .join("")}</tbody>
    </table></div></section>` + coverageSummary(total, monthlyExpenses);
  icons();
}

export function renderHouse({ house }: Snapshot, owner: string) {
  const amount = houseEquity(house, owner);
  $("h1").textContent = "House";
  const status = $("#price-refresh");
  status.hidden = false;
  status.classList.remove("overdue");
  status.textContent =
    amount !== null && house?.date ? "House last updated " + formatDate(house.date) : "No update for now";
  $("#overview").hidden = false;
  $("#total-label").textContent = "Home equity value";
  $("#total").textContent = amount === null ? "I just play here" : money(amount);
  $("#counts").textContent = "";
  $("#balances").hidden = true;
  icons();
}
