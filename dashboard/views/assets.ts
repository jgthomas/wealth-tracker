import { relevantValuationFactor } from "../income.ts";
import { $, escape, money, hidden, formatDate, icons } from "./display.ts";
import { allocationRing, categoryColour } from "./charts.ts";
import { cryptoForOwner, cashCoverage, cashForOwner, cashTotal, houseEquity, percent } from "../portfolio.ts";
import { cashUpdate, netWorth, type Breakdown } from "../net-worth.ts";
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

function coverageCard(title: string, total: number, monthlyExpenses: number | null) {
  const coverage = cashCoverage(total, monthlyExpenses);
  if (!coverage) return "";
  const months = (n: number) => (hidden ? "•••" : n + (n === 1 ? " month" : " months"));
  return `<section><h2>${title}</h2><div class="coverage">
    <div>Monthly expenses<b>${money(monthlyExpenses!)}</b></div>
    <div>All expenses<b>${months(coverage.full)}</b></div>
    <div>My half<b>${months(coverage.half)}</b></div>
  </div></section>`;
}

export function renderCash(snapshot: Snapshot, owner: string, cashPanel: HTMLElement) {
  const { cash, monthlyExpenses, cutBackExpenses, billsOnlyExpenses } = snapshot;
  const tracked = cashForOwner(cash, owner);
  $("h1").textContent = owner ? owner + "’s cash" : "Cash overview";
  $("#overview").hidden = false;
  const status = $("#price-refresh");
  status.hidden = false;
  status.classList.remove("overdue");
  const latest = cashUpdate(tracked);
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
  const cards =
    coverageCard("Current spending", total, monthlyExpenses) +
    coverageCard("Cut back", total, cutBackExpenses) +
    coverageCard("Bills only", total, billsOnlyExpenses);
  const coverage = cards ? '<h2 class="income-heading">Emergency coverage</h2>' + cards : "";
  const colour = (item: CashAccount) => categoryColour("provider", item.accountId, item);
  $("#balances").hidden = true;
  $("#total").textContent = money(total);
  $("#counts").textContent = accounts.length + (accounts.length === 1 ? " account" : " accounts");
  if (!accounts.length) {
    cashPanel.innerHTML =
      "<section><h2>Account balances</h2>All cash balances are zero.</section>" + coverage;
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
    </table></div></section>` + coverage;
  icons();
}

const saleThousands = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 3 });

export function renderHouse({ house }: Snapshot, owner: string, sample: boolean) {
  const amount = houseEquity(house, owner);
  $("#house-art").hidden = amount !== null;
  $("h1").textContent = "House";
  const status = $("#price-refresh");
  status.hidden = false;
  status.classList.remove("overdue");
  status.textContent =
    amount !== null && house?.date ? "House last updated " + formatDate(house.date) : "No update for now";
  $("#overview").hidden = false;
  if (amount !== null && house?.scenarios) {
    const estimates = document.createElement("section");
    estimates.id = "halifax";
    const ordered = [...house.scenarios].sort((a, b) => a.scenario - b.scenario);
    const [pessimistic, ...range] = ordered;
    const compact = (sale: number) => (hidden ? money(sale) : "£" + saleThousands.format(sale / 1000) + "k");
    const rounded = (value: number) => compact(Math.round(value / 1000) * 1000);
    estimates.innerHTML = `<h2>Halifax House Price Index · Estimates</h2>
      <p class="sales-caption">${sample ? "Illustrative sale price estimates" : "Estimated sale prices"} with equity below</p>
      <div>${range
        .map(({ sale, equity }, i) => {
          const share = owner ? equity / 2 : equity;
          return `<div><span>${["Lower", "Central", "Higher"][i]}</span><strong>${rounded(sale)}</strong><small>${rounded(share)}</small></div>`;
        })
        .join("")}</div>`;
    const chart = document.createElement("section");
    chart.id = "house-range";
    if (!hidden && house.scenarios.some(({ sale }) => saleThousands.format(sale / 1000).length > 5))
      chart.classList.add("wide-prices");
    chart.innerHTML = `<h2>Our valuation judgement</h2>
      <p class="sales-caption">Equity by sale price, informed by the Halifax estimates${house.local ? " and local Land Registry sales" : ""}. The ${compact(pessimistic.sale)} scenario is our pessimistic case.</p>
      <div class="sale-line">${house.scenarios
        .map(
          ({ sale, equity, selected }) => `
        <div class="sale-point${selected ? " chosen" : ""}">
          <span class="sale-equity">${money(owner ? equity / 2 : equity)}</span>
          <i aria-hidden="true"></i>
          <span class="sale-price">${hidden ? money(sale) : "£" + saleThousands.format(sale / 1000) + "k"}</span>
        </div>`,
        )
        .join("")}</div>
      <div class="sale-key">Sale price${house.scenarios.some((item) => item.selected) ? " · Highlighted point used in totals" : " · Manual equity used in totals"}</div>`;
    $("#house-art").before(chart, estimates);
  }
  if (amount !== null && house?.local) {
    const { checked, sales } = house.local;
    const prices = sales.map((s) => s.price).sort((a, b) => a - b);
    const n = prices.length;
    const mean = prices.reduce((sum, v) => sum + v, 0) / n;
    const median = (prices[Math.floor((n - 1) / 2)] + prices[Math.floor(n / 2)]) / 2;
    const selected = house.scenarios?.find((s) => s.selected)?.sale;
    const stats: [string, string][] = [
      ["Median", money(median)],
      ["Lowest", money(prices[0])],
      ["Highest", money(prices[n - 1])],
    ];
    if (selected) {
      const delta = mean - selected;
      stats.push(
        ["Selected sale price", money(selected)],
        [
          "Average vs selected",
          hidden
            ? money(delta)
            : (delta > 0 ? "+" : "") + money(delta) + " (" + ((100 * delta) / selected).toFixed(1) + "%)",
        ],
      );
    }
    const card = document.createElement("section");
    card.id = "local-sales";
    card.innerHTML = `<h2>HM Land Registry · Real local sales</h2>
      <p class="sales-caption">Average price paid · ${n} ${n === 1 ? "sale" : "sales"}</p><strong>${money(mean)}</strong>
      <p class="sales-caption">${formatDate(sales[n - 1].date)} – ${formatDate(sales[0].date)}</p>
      <dl>${stats.map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join("")}</dl>
      <details><summary><i data-lucide="chevron-down"></i>View individual sales</summary>
      ${sales.map((s) => `<div>${formatDate(s.date)} <span>${escape(s.type)}</span> <b>${money(s.price)}</b></div>`).join("")}</details>
      <p class="sales-caption">${sample ? "Illustrative data" : "Contains HM Land Registry data © Crown copyright and database right " + checked.slice(0, 4) + ". Checked " + formatDate(checked)} · Comparison only</p>`;
    $("#house-art").before(card);
  }
  $("#total-label").textContent = "Home equity value";
  $("#total").textContent = amount === null ? "I just play here" : money(amount);
  $("#counts").textContent = "";
  $("#balances").hidden = true;
  icons();
}

export function renderNetWorth(
  snapshot: Snapshot,
  owner: string,
  panel: HTMLElement,
  sample: boolean,
  includeTeachers: boolean,
  setIncludeTeachers: (checked: boolean) => void,
  showPension: () => void,
) {
  const result = netWorth(snapshot, owner, sample, includeTeachers);
  $("h1").textContent = owner ? owner + "’s net worth" : "Family net worth";
  const status = $("#price-refresh");
  status.hidden = false;
  status.classList.remove("overdue");
  status.textContent = "Update date unavailable";
  $("#overview").hidden = false;
  $("#total-label").textContent = "Total net worth";
  $("#counts").textContent = "";
  $("#balances").hidden = true;
  if (!result) {
    icons();
    $("#total").textContent = "Unavailable";
    panel.replaceChildren();
    return;
  }

  const { assets, liquid, invested, wealth, update, rvf, includedRvf } = result;
  const name = sample ? "Meadow" : "Teachers’";
  if (rvf) {
    const label = document.createElement("label");
    label.className = "pension-switch";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = "include-teachers";
    input.setAttribute("role", "switch");
    input.checked = includeTeachers;
    input.onchange = () => setIncludeTeachers(input.checked);
    label.append(input, "Include " + name + " pension");
    $("#counts").append(label);
  }
  if (includedRvf) $("#total-label").textContent = "Total net worth*";
  if (rvf === null) $("#counts").textContent = name + " pension excluded · Valuation unavailable";
  const footnote = includedRvf
    ? `<p class="rvf-note">* Estimated at ${relevantValuationFactor}× the accrued annual pension. This amount cannot be withdrawn as a lump sum. <button type="button">View ${name} pension valuation</button></p>`
    : "";
  $("#total").textContent = money(assets.total);
  status.textContent = update;
  function card(id: string, title: string, group: Breakdown, note?: string) {
    const open = panel.querySelector(`details.${id}[open]`);
    return `<section><details class="asset-card ${id}" ${open ? "open" : ""}>
      <summary><h2>${title}</h2><strong>${money(group.total)}</strong><i data-lucide="chevron-down"></i></summary>
      ${note ? `<small>${escape(note)}</small>` : ""}
      ${assetChart(group)}
    </details></section>`;
  }
  panel.innerHTML = `<section><h2>Asset breakdown</h2>${assetChart(assets)}${footnote}</section>
    <button type="button" id="toggle-asset-cards"></button>
    ${card("wealth", "Wealth breakdown", wealth)}
    ${card("liquid", "Liquid assets", liquid, "Excludes pensions and home equity")}
    ${card("investments", "Investments", invested, "Excludes cash and home equity")}`;
  panel.querySelector(".rvf-note button")?.addEventListener("click", showPension);
  const toggle = $("#toggle-asset-cards");
  const cards = Array.from(panel.querySelectorAll<HTMLDetailsElement>("details.asset-card"));
  const allOpen = () => cards.every((card) => card.open);
  function updateToggle() {
    toggle.textContent = allOpen() ? "Collapse all" : "Expand all";
  }
  toggle.onclick = () => {
    const expand = !allOpen();
    for (const card of cards) card.open = expand;
    updateToggle();
  };
  for (const card of cards) card.ontoggle = updateToggle;
  updateToggle();
  icons();
}

function assetChart({ parts: assets, total, canChart }: Breakdown) {
  const ring = canChart
    ? allocationRing(assets, assets.length === 1 ? "Asset" : "Assets", (asset) => asset.colour)
    : "";
  const footer = `<tfoot><tr><th scope="row">Total</th>${canChart ? "<td>100%</td>" : ""}<td>${money(total)}</td></tr></tfoot>`;
  return `<div class="${canChart ? "cash-layout" : ""}">${ring}
    <table><thead><tr><th>Asset</th>${canChart ? "<th>Allocation</th>" : ""}<th>Value</th></tr></thead>
    <tbody>${assets
      .map(
        ({ name, colour, value, share }) =>
          `<tr><th scope="row"><i style="background:${colour}"></i>${name}</th>
      ${share !== null ? `<td>${share.toFixed(1)}%</td>` : ""}<td>${money(value)}</td></tr>`,
      )
      .join("")}</tbody>${footer}</table></div>`;
}
