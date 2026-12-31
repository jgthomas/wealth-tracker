import { annualFees, feeSavings } from "./fees.mjs";
import { qualityReport, staleMarketDate } from "./quality.mjs";
import { refreshStatus } from "./freshness.mjs";
import { cashTotal, cryptoForOwner, houseEquity, cashForOwner, cashCoverage, parseSnapshot, sum, percent, groups, accountSplit, portfolio, unitTotal } from "./portfolio.mjs";
import "@fontsource-variable/dm-sans";
import Papa from "papaparse";
import {
  createIcons,
  Bitcoin,
  Moon,
  Sun,
  Upload,
  RefreshCw,
  Eye,
  EyeOff,
  ChevronDown,
  Clock3,
} from "lucide";

const $ = (selector) => document.querySelector(selector);
const icons = () =>
  createIcons({
    icons: { Bitcoin, Moon, Sun, Upload, RefreshCw, Eye, EyeOff, ChevronDown, Clock3 },
  });

const themeToggle = $("#theme");
function updateThemeToggle() {
  const dark = document.documentElement.dataset.theme === "dark";
  themeToggle.setAttribute("aria-pressed", String(dark));
  themeToggle.title = dark ? "Switch to light mode" : "Switch to dark mode";
}
updateThemeToggle();
themeToggle.onclick = () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  updateThemeToggle();
  try {
    localStorage.setItem("theme", root.dataset.theme);
  } catch {
    // Browsers with storage disabled keep the selection for this page only.
  }
};

// Stable category keys keep colours independent of the selected owner and sort order.
const accountColours = new Map([
  ["Stocks & Shares ISA", "#376ec2"],
  ["SIPP", "#223e78"],
  ["Workplace pension", "#63b5df"],
]);

function categoryColour(key, name, item) {
  const colour =
    key === "provider"
      ? item.platformColour
      : key === "symbol"
        ? item.fundColour
        : accountColours.get(name);
  if (/^#[0-9a-f]{6}$/i.test(colour)) return colour;
  // Keep unfamiliar categories in their chart's colour family.
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  const hues = {
    provider: [148, 165, 176],
    type: [201, 216, 228],
    symbol: [273, 325, 9, 34],
  };
  const hue = hues[key][hash % hues[key].length];
  return `hsl(${hue} 52% ${36 + ((hash >>> 8) % 28)}%)`;
}

const currency = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
});
const escape = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
let allRows = [];
let owner = "";
let rows = [],
  source = null,
  hidden = false;
const money = (amount) => (hidden ? "••••••" : currency.format(amount));
const pct = (value) => percent(value, sum(rows)).toFixed(1) + "%";

function drawAllocation(chart, investments) {
  const key = chart.dataset.group;
  const items = key === "symbol" ? investments : rows;
  const parts = groups(key, items);
  const total = sum(items);
  const legend = parts
    .map(({ name, value, items }) => {
      const colour = categoryColour(key, name, items[0]);
      const share = percent(value, total);
      return `<div class="legend" style="--accent:${colour}"><i></i><span>${escape(key === "symbol" ? items[0].displayName : name)}</span><b>${money(value)}</b><small>${share.toFixed(1)}%</small></div>`;
    })
    .join("");
  const label = {
    symbol: parts.length === 1 ? "Fund" : "Funds",
    type: parts.length === 1 ? "Account" : "Accounts",
    provider: parts.length === 1 ? "Platform" : "Platforms",
  }[key];
  chart.innerHTML = allocationRing(parts, label, part =>
    categoryColour(key, part.name, part.items[0])) + `<div class="key">${legend}</div>`;
}

function allocationRing(parts, label, colourFor) {
  const total = sum(parts);
  let start = 0;
  const stops = [];
  for (const part of parts) {
    const colour = colourFor(part);
    const share = percent(part.value, total);
    const end = start + share;
    if (end > start)
      stops.push(
        colour +
        " " +
        start +
        "% " +
        (end - Math.min(0.45, (end - start) / 4)) +
        "%",
        "var(--surface) 0 " + end + "%",
      );
    start = end;
  }
  return `<div class="ring" style="background:${stops.length ? "conic-gradient(" + stops.join(",") + ")" : "var(--line)"}"><div><strong>${parts.length}</strong>${label}</div></div>`;
}

function drawAccountSplit() {
  const parts = accountSplit(rows);
  const section = $("#wrappers");
  const total = sum(parts);
  section.querySelector(".split-labels").innerHTML = parts
    .map(
      ({ label, colour, value }) =>
        `<div style="--accent:${colour}"><span>${label}</span><b>${money(value)}</b><small>${percent(value, total).toFixed(1)}%</small></div>`,
    )
    .join("");
  section.querySelector(".split-bar").innerHTML = parts
    .filter((part) => part.value > 0)
    .map(
      ({ colour, value }) =>
        `<div style="background:${colour};width:${percent(value, total)}%"></div>`,
    )
    .join("");
}

function valuationDateLabel(daysAgo, manual, date) {
  if (manual) return "<small>Balance date</small>";
  if (daysAgo === 0) return "<small>Today’s price</small>";
  if (daysAgo < 0) return '<small class="Forward">Forward-dated price</small>';
  const when = daysAgo === 1 ? "yesterday" : daysAgo + " days ago";
  const stale = staleMarketDate(date,new Date());
  return `<small class="${stale ? "Earlier" : ""}">Valued using the price from ${when}</small>`;
}

function holdings(items, byAccount) {
  const today = new Date().toLocaleDateString("sv-SE", {
    timeZone: "Europe/London",
  });
  return items
    .sort((a, b) => b.value - a.value)
    .map((r) => {
      const date = new Date(r.date).toLocaleDateString("en-GB", {
        timeZone: "UTC",
        day: "numeric",
        month: "short",
        year: "numeric",
      });
      const labels = [r.owner, r.provider];
      if (r.showPortfolio) {
        if (!byAccount) labels.push(r.type);
        if (r.portfolio) labels.push(r.portfolio);
      }
      const account = labels.join(" · ");
      const quantity = r.manual
        ? "Manual balance"
        : `${hidden ? "••••" : r.units} units<small>£${r.price} per unit</small>`;
      const daysAgo = (Date.parse(today) - Date.parse(r.date)) / 86400000;
      const detail = valuationDateLabel(daysAgo, r.manual, r.date);
      return `<div class="holding"><b>${escape(r.displayName)}<small>${escape(account)}</small></b>
      <span>${quantity}</span><span>${date}${detail}</span><b>${money(r.value)}</b></div>`;
    })
    .join("");
}

function renderSavings(complete) {
  // Compare against funds held on the same platform across all owners.
  if (!complete) return "";
  const [largest, ...others] = feeSavings(rows, allRows);
  if (!largest)
    return '<p class="savings-clear">✓ Looking good! No same-platform switch among the funds held cuts fees by 0.10 percentage points or more.</p>';
  const weighted = rate => (100 * rate).toFixed(3) + "%";
  const comparison = ({ provider, from, to, saving, projectedRate }, expandable = false) => {
    const name = escape(provider);
    const label = expandable
      ? `<button type="button" aria-expanded="false" aria-controls="other-savings">
          <i data-lucide="chevron-down"></i>${name}</button>`
      : name;
    return `<tr class="${expandable ? "fee-row" : "switch-row"}">
      <th scope="row">${label}</th><td>${escape(from)} → ${escape(to)}</td>
      <td><span>New weighted fee</span>${weighted(projectedRate)}</td>
      <td><span>Saving</span><b>${money(saving)}/yr</b></td></tr>`;
  };
  return `<div class="savings-label"><b>Potential savings</b></div>
    <table id="savings" aria-label="Potential annual savings">
      <thead><tr><th>Platform</th><th>Fund switch</th><th>New weighted fee</th><th>Saving</th></tr></thead>
      <tbody>${comparison(largest, others.length > 0)}</tbody>
      <tbody id="other-savings" hidden>
        ${others.map(item => comparison(item)).join("")}
        <tr><td colspan="4">Each switch is independent. Switching costs excluded.</td></tr>
      </tbody>
    </table>`;
}

function renderFees() {
  const { items, complete, invested, gross, offset, net } = annualFees(rows);
  const box = $("#fees");
  if (!items.length) {
    box.textContent = "No investments to charge.";
    return;
  }
  const rate = (cost, value, digits = 3) =>
    (100 * cost / value).toFixed(digits).replace(/(\.\d{2})0$/, "$1") + "%";
  const metric = (title, value) => `<div>${title}<b>${value}</b></div>`;
  const metrics = complete
    ? `<div class="fee-metrics">
        ${metric("Annual cost", money(net))}
        ${metric("Monthly equivalent", money(net / 12))}
        ${metric("Weighted fee", percent(net, invested).toFixed(3) + "%")}
       </div>`
    : '<p>Fees are incomplete. Check the Fees tab and refresh Current. Totals are hidden until all rates are available.</p>';
  const detail = items.map((item, index) => {
    const { value, allIn, missing } = item;
    const provider = escape(item.provider);
    const fund = escape(item.displayName);
    if (missing) return `<tr><th scope="row">${provider}</th><td>${fund}</td>
        <td colspan="2">Rate missing</td></tr>`;
    const line = (name, cost, showAnnual = false) =>
      `<div><dt>${name}</dt>${showAnnual ? `<dd class="fee-annual">${money(cost)}</dd>` : ""}
        <dd>${rate(cost, value)}</dd></div>`;
    const parts = allIn
      ? line("All-in charge", item.gross)
      : line("Platform fee", item.platform, true) + line("Fund charge", item.fund, true);
    const share = item.offset ? line("ProfitShare", -item.offset) : "";
    return `<tr class="fee-row">
        <th scope="row"><button type="button" aria-expanded="false" aria-controls="fee-${index}">
          <i data-lucide="chevron-down"></i>${provider}</button></th>
        <td>${fund}</td><td>${rate(item.net, value)}</td><td><b>${money(item.net)}</b></td>
      </tr>
      <tr id="fee-${index}" class="fee-detail" hidden><td colspan="4">
        <dl>${parts}${share}${line("Effective fee", item.net)}</dl>
      </td></tr>`;
  }).join("");
  const total = complete
    ? `<tfoot><tr><th colspan="2" scope="row">Weighted fee</th>
        <td>${percent(net, invested).toFixed(3)}%</td><td>${money(net)}</td></tr></tfoot>`
    : "";
  const summary = complete && offset
    ? `<p>Gross fees <b>${money(gross)} (${percent(gross, invested).toFixed(3)}%)</b> less estimated ProfitShare <b>${money(offset)}</b>. ProfitShare is discretionary and may vary.</p>`
    : "";
  box.innerHTML = `${metrics}<table aria-label="Fees by platform and fund">
    <thead><tr><th>Platform</th><th>Fund</th><th>Annual fee</th><th>Annual cost</th></tr></thead>
    <tbody>${detail}</tbody>${total}</table>${renderSavings(complete)}${summary}
    <p>Based on invested value only. Cash and pending relief are excluded. Estimates do not change portfolio balances.</p>`;
}

$("#fees").addEventListener("click", (event) => {
  const row = event.target.closest(".fee-row");
  if (!row) return;
  const button = row.querySelector("button");
  const detail = document.getElementById(button.getAttribute("aria-controls"));
  detail.hidden = !detail.hidden;
  button.setAttribute("aria-expanded", String(!detail.hidden));
});

const formatDate = (d) =>
    new Date(d).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });

const ownerNav = $("nav");
let cash = [];
let monthlyExpenses = null;
let house = null;
let cryptoBalance = null;
let section = "Investments";
function renderCrypto() {
  const data = cryptoForOwner(cryptoBalance || [], owner);
  const tracked = Boolean(data);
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
    $("#total").textContent = document.documentElement.dataset.portfolio === "pink"
      ? "I have no idea what this is"
      : "I don't invest in this s**t";
    cashPanel.innerHTML = '<div class="cash-placeholder"><span aria-hidden="true"><i data-lucide="bitcoin" width="1em" height="1em"></i></span></div>';
    icons();
    return;
  }
  if (data.error) {
    cashPanel.innerHTML = '<div class="cash-placeholder">Crypto valuation unavailable. Check units and prices in Sheets.</div>';
    return;
  }
  const base = data.token ? escape(data.token.target) : "";
  const quantity = n => hidden ? "••••" : n.toLocaleString("en-GB", {maximumFractionDigits: 8});
  const sample = !cloudflare && !source;
  const age = Date.now() - Date.parse(data.stamp);
  const warning = currentSnapshot?.quality ? "" : data.failed ? "Refresh failed · " : age > 5400000 || age < -60000 ? "Stale prices · " : "";
  status.classList.toggle("overdue", !sample && !!warning);
  status.textContent = sample ? "Illustrative prices" : warning + "Prices dated " +
    new Date(data.stamp).toLocaleString("en-GB", {dateStyle:"medium", timeStyle:"short"});
  $("#total").textContent = money(data.value);
  cashPanel.innerHTML = `<section><h2>Holdings</h2>
    <table class="crypto"><thead><tr><th>Asset</th><th>Units</th><th>Market price</th><th>Value</th></tr></thead>
    <tbody>${data.assets.map(item => `<tr><th scope="row">${escape(item.symbol)}</th>
      <td>${quantity(item.units)}</td><td>${money(item.price)}</td><td>${money(item.value)}</td></tr>`).join("")}</tbody></table>
    <small>Market prices via <a href="https://www.coingecko.com/" rel="noreferrer">CoinGecko</a></small></section>
    ${!data.token ? "" : !data.token.rate ? '<section><h2>Redemption rate unavailable</h2></section>' : `<section><h2>${base} after redemption</h2><div class="coverage">
      <div>${base} per ${escape(data.token.symbol)}<b>${quantity(data.token.rate)}</b></div>
      <div>From ${escape(data.token.symbol)}<b>${quantity(data.redeemed)} ${base}</b></div>
      <div>Total ${base}<b>${quantity(data.equivalent)} ${base}</b></div>
    </div></section>`}`;
  icons();
}

const sections = document.createElement("nav");
const cashPanel = document.createElement("div");
sections.id = "sections";
sections.setAttribute("aria-label", "Sections");
for (const name of ["Investments", "Cash", "House", "Crypto"]) {
  const button = document.createElement("button");
  button.textContent = name;
  button.onclick = () => { section = name; render(); };
  sections.append(button);
}
cashPanel.id = "cash-panel";
cashPanel.hidden = true;
$("main").append(cashPanel);

function coverageSummary(total) {
  const coverage = cashCoverage(total, monthlyExpenses);
  if (!coverage) return "";
  const months = n => hidden ? "•••" : n + (n === 1 ? " month" : " months");
  return `<section><h2>Emergency coverage</h2><div class="coverage">
    <div>Monthly expenses<b>${money(monthlyExpenses)}</b></div>
    <div>All expenses<b>${months(coverage.full)}</b></div>
    <div>My half<b>${months(coverage.half)}</b></div>
  </div></section>`;
}

function renderCash() {
  const tracked = cashForOwner(cash, owner);
  $("h1").textContent = owner ? owner + "’s cash" : "Cash overview";
  $("#overview").hidden = false;
  const status = $("#price-refresh");
  status.hidden = false;
  status.classList.remove("overdue");
  const latest = tracked.map(item => item.date).sort().at(-1);
  status.textContent = latest ? "Cash last updated " + formatDate(latest) : "No update for now";
  if (!tracked.length) {
    const messages = {
      "racing-green": "I have cash, it's not tracked here",
      pink: "I have no cash, I'm four",
    };
    $("#balances").hidden = true;
    $("#counts").textContent = "";
    $("#total").textContent = messages[document.documentElement.dataset.portfolio] || "Cash not tracked";
    cashPanel.innerHTML = `<div class="cash-placeholder"><span aria-hidden="true">£</span></div>`;
    icons();
    return;
  }
  const accounts = tracked.filter(item => item.value > 0);
  const total = cashTotal(accounts);
  const colour = item => categoryColour("provider", item.accountId, item);
  $("#balances").hidden = true;
  $("#total").textContent = money(total);
  $("#counts").textContent = accounts.length + (accounts.length === 1 ? " account" : " accounts");
  if (!accounts.length) {
    cashPanel.innerHTML = "<section><h2>Account balances</h2>All cash balances are zero.</section>" + coverageSummary(total);
    icons();
    return;
  }
  const ring = allocationRing(accounts, accounts.length === 1 ? "Account" : "Accounts", colour);
  cashPanel.innerHTML = `<section><h2>Account balances</h2><div class="cash-layout">${ring}
    <table><thead><tr><th>Account</th><th>Allocation</th><th>Balance</th></tr></thead>
    <tbody>${accounts.map(item => `<tr><th scope="row"><i style="background:${colour(item)}"></i>${escape(item.name)}
      <small>${formatDate(item.date)}</small></th>
      <td>${percent(item.value, total).toFixed(1)}%</td><td>${money(item.value)}</td></tr>`).join("")}</tbody>
    </table></div></section>` + coverageSummary(total);
  icons();
}

function renderHouse() {
  const amount = houseEquity(house, owner);
  $("h1").textContent = "House";
  const status = $("#price-refresh");
  status.hidden = false;
  status.classList.remove("overdue");
  status.textContent = amount !== null && house.date
    ? "House last updated " + formatDate(house.date)
    : "No update for now";
  $("#overview").hidden = false;
  $("#total-label").textContent = "Home equity value";
  $("#total").textContent = amount === null ? "I just play here" : money(amount);
  $("#counts").textContent = "";
  $("#balances").hidden = true;
  icons();
}

function render() {
  const available = new Set(["Investments"]);
  if (cash.length || currentSnapshot?.quality?.pending.some(p=>p.name==="Cash")) available.add("Cash");
  if (house) available.add("House");
  if (cryptoBalance || currentSnapshot?.quality?.pending.some(p=>p.name==="Crypto")) available.add("Crypto");
  if (!available.has(section)) section = "Investments";
  if (available.size > 1 && !sections.isConnected) {
    ownerNav.before(sections);
    $("main").prepend(ownerNav);
  } else if (available.size === 1 && sections.isConnected) {
    sections.replaceWith(ownerNav);
  }
  for (const button of sections.children) {
    button.hidden = !available.has(button.textContent);
    button.setAttribute("aria-pressed", section === button.textContent);
  }
  $("main").classList.toggle("summary-view", section !== "Investments");
  cashPanel.hidden = section !== "Cash" && section !== "Crypto";
  $("#house-art").hidden = section !== "House";
  $("#total-label").textContent = section === "Cash" ? "Total cash balance" : "Total portfolio value";
  const people = new Map(allRows.map((row) => [row.owner, row]));
  const owners = [...people.keys()].sort(
    (a, b) => people.get(a).order - people.get(b).order || a.localeCompare(b),
  );
  if (!owners.includes(owner)) owner = "";
  const theme = people.get(owner)?.theme || "family";
  if (document.documentElement.dataset.portfolio !== theme) {
    document.documentElement.dataset.portfolio = theme;
    drawWave();
  }
  const nav = ownerNav;
  nav.replaceChildren();
  function addTab(label, person) {
    const button = document.createElement("button");
    button.textContent = label;
    button.setAttribute("aria-pressed", owner === person);
    button.onclick = () => {
      owner = person;
      render();
      nav.querySelector("[aria-pressed=true]").focus({ preventScroll: true });
    };
    nav.append(button);
  }
  showQuality();
  addTab("Family", "");
  for (const person of owners) addTab(person, person);
  if (section === "House") return renderHouse();
  if (section === "Cash") return renderCash();
  if (section === "Crypto") return renderCrypto();
  $("#overview").hidden = false;
  const view = portfolio(allRows, owner);
  rows = view.rows;
  if (view.total === null) {
    $("#overview").hidden = true;
    $("h1").textContent = "Investment valuation unavailable";
    return;
  }
  const { accounts, providers, funds, investments, count, balances } = view;
  $("#balances").hidden = !balances.length;
  $("#balances").textContent = balances.length
    ? [
        "Invested " + money(view.invested),
        ...balances.map((b) => b.name + " " + money(b.value)),
      ].join("  ·  ")
    : "";
  $("h1").textContent = owner ? owner + "’s portfolio" : "Portfolio overview";
  $("#total").textContent = money(view.total);
  $("#counts").textContent = [
    providers.length + (providers.length === 1 ? " Platform" : " Platforms"),
    accounts.length + (accounts.length === 1 ? " account" : " accounts"),
    count + (count === 1 ? " investment" : " investments"),
  ].join("   •   ");
  document
    .querySelectorAll(".allocation")
    .forEach((chart) => drawAllocation(chart, investments));
  drawAccountSplit();
  const dates = investments.map((r) => r.date).sort();
  const range = !dates.length
    ? ""
    : dates[0] === dates.at(-1)
      ? formatDate(dates[0])
      : formatDate(dates[0]) + " – " + formatDate(dates.at(-1));
  $("#priceDates").textContent = range ? "Price dates · " + range : "";
  renderFees();
  $("#accounts").innerHTML = groupedRows(accounts, true);
  $("#holdings").innerHTML = groupedRows(funds, false);
  icons();
}

function holdingTotal(items, value) {
  const units = unitTotal(items);
  const quantity = hidden
    ? "••••"
    : units.toLocaleString("en-GB", { maximumFractionDigits: 12 });
  return `<div class="holding holding-total"><b>Total</b>
    <span>${items[0].manual ? "" : quantity + " units"}</span>
    <b>${money(value)}</b></div>`;
}

function groupedRows(list, byAccount) {
  return list
    .map(({ name, items, value }) => {
      const title = byAccount ? items[0].provider : items[0].displayName;
      const subtitle = byAccount
        ? items[0].type
        : items.length === 1
          ? "1 position"
          : items.length + " positions";
      const total =
        !byAccount && items.length > 1 ? holdingTotal(items, value) : "";
      return `<details><summary><i data-lucide="chevron-down"></i><b>${escape(title)}</b><span>${escape(subtitle)}</span><b>${money(value)}</b><small>${pct(value)}</small></summary>${holdings(items, byAccount)}${total}</details>`;
    })
    .join("");
}

const cloudflare = import.meta.env.MODE === "cloudflare";
if (cloudflare) {
  $("#import").remove();
  $("#refresh").lastChild.textContent = "Reload";
  $("#source").textContent = "Google Sheets";
  $("#updated").textContent = "Loading…";
}

let currentSnapshot;
let lastRefresh;
function showRefreshStatus(attempt) {
  const label = $("#price-refresh");
  if (section !== "Investments" || !label || !lastRefresh) return;
  const { last, overdue } = refreshStatus(attempt ? {full:attempt} : lastRefresh);
  const warning = overdue.length ? " · " + overdue.join(" and ") + " refresh overdue" : "";
  label.hidden = !last && !overdue.length && !cloudflare;
  label.textContent = (last ? "Prices last checked " + last : "Price check time unavailable") + warning;
  label.classList.toggle("overdue", !!overdue.length);
}
const qualityButton = $("#quality-toggle");
function expandQuality(open) {
  qualityButton.setAttribute("aria-expanded", String(open));
  $("#quality").hidden = !open;
}
qualityButton.onclick = () => expandQuality($("#quality").hidden);

function showQuality() {
  if (!currentSnapshot) return;
  // The fictional export demonstrates the checks as of its own snapshot time.
  const asOf = !source && !cloudflare && lastRefresh.full ? new Date(lastRefresh.full) : new Date();
  const {items,pending,last} = qualityReport(currentSnapshot,section,owner,asOf);
  showRefreshStatus(last);
  const missing = items.filter(item => item.missing).length;
  const warnings = items.filter(item => item.warning).length;
  qualityButton.hidden = !items.length;
  const note = $("#pending-note");
  note.hidden = items.length > 0 || !pending.length;
  note.textContent = note.hidden ? "" : pending.map(p => p.name + " changes pending · " + p.message).join(" · ");
  qualityButton.dataset.level = missing ? "error" : warnings || pending.length ? "warning" : "ok";
  qualityButton.textContent = missing ? missing + " unavailable" : pending.length ? "Changes pending" :
    warnings ? warnings + " to check" : "Prices current";
  $("#quality").innerHTML = pending.map(p =>
    `<p><strong>${escape(p.name)} changes pending</strong> · ${escape(p.message)}</p>`).join("") +
    items.map(item => `<div class="check-item">
      <strong>${escape(item.name)}</strong><span>${escape(item.date || "—")}</span>
      <b class="${item.warning ? "flag" : ""}">${escape(item.message)}</b>
      <small>Checked ${item.attempt} · Last success ${item.success} · Last change ${item.changed}</small>
    </div>`).join("");
  if (qualityButton.hidden || missing) expandQuality(!!missing);
}

setInterval(() => {
  if (section === "Crypto") renderCrypto();
  showQuality();
}, 60000);

async function load(next) {
  $("#refresh").disabled = true;
  $("#error").hidden = true;
  try {
    const file = next?.getFile ? await next.getFile() : next;
    let text;
    if (file) {
      text = await file.text();
    } else if (cloudflare) {
      const response = await fetch("/api/portfolio", {
        cache: "no-store",
        redirect: "manual",
      });
      if ([401, 403].includes(response.status) || response.type === "opaqueredirect") {
        allRows = [];
        document.body.replaceChildren("Access expired or denied. Reload the page to sign in again.");
        return;
      }
      if (!response.ok) throw Error("Unable to load the Current sheet.");
      text = Papa.unparse(await response.json());
    } else {
      text = await (await fetch("/sample.csv", { cache: "no-store" })).text();
    }
    const snapshot = parseSnapshot(text, {raw: cloudflare && !file});
    currentSnapshot = snapshot;
    allRows = snapshot.rows;
    cash = snapshot.cash;
    monthlyExpenses = snapshot.monthlyExpenses;
    house = snapshot.house;
    cryptoBalance = snapshot.crypto;
    lastRefresh = snapshot.refresh;
    source = next;
    $("#source").textContent = file
      ? "Local CSV"
      : cloudflare
        ? "Google Sheets"
        : "Sample data";
    $("#refresh").title = "Reload data for all portfolios";
    $("#updated").innerHTML =
      '<i data-lucide="clock-3"></i> Loaded ' +
      new Date().toLocaleTimeString("en-GB");
    render();
  } catch (error) {
    if (!allRows.length) $("#updated").textContent = "Unavailable";
    $("#error").textContent = "Refresh failed. " + error.message +
      (allRows.length ? " Still showing the previous data." : "");
    $("#error").hidden = false;
  } finally {
    if ($("#refresh")) $("#refresh").disabled = false;
  }
}

$("#refresh").onclick = () => {
  if (source && !source.getFile) $("#file").click();
  else load(source);
};
$("#privacy").onclick = () => {
  hidden = !hidden;
  $("#privacy").setAttribute(
    "aria-label",
    hidden ? "Show balances" : "Hide balances",
  );
  $("#privacy").innerHTML =
    '<i data-lucide="' + (hidden ? "eye-off" : "eye") + '"></i>';
  render();
};

if (!cloudflare) $("#import").onclick = () => $("dialog").showModal();
$("#close").onclick = () => $("dialog").close();
$("#sample").onclick = () => {
  $("dialog").close();
  load(null);
};
$("#choose").onclick = async () => {
  $("dialog").close();
  if (!window.showOpenFilePicker) return $("#file").click();
  try {
    const [handle] = await window.showOpenFilePicker();
    await load(handle);
  } catch (error) {
    if (error.name !== "AbortError") $("#file").click();
  }
};
$("#file").onchange = (event) => {
  if (event.target.files.length) load(event.target.files[0]);
  event.target.value = "";
};

const canvas = $("canvas");
function drawWave() {
  const w = (canvas.width = canvas.clientWidth * 2);
  const h = (canvas.height = canvas.clientHeight * 2);
  const ctx = canvas.getContext("2d");
  ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue("--wave").trim();
  for (let i = 0; i < 55; i++) {
    ctx.beginPath();
    ctx.globalAlpha = 0.18 + i * 0.006;
    ctx.lineWidth = 1.4;
    for (let x = 0; x <= w; x += 3) {
      const t = x / w;
      const y =
        0.69 +
        i * 0.012 -
        0.46 * t +
        0.21 * Math.sin(t * 10 + i * 0.046) +
        0.09 * Math.sin(t * 5 - i * 0.055);
      ctx.lineTo(x, h * y);
    }
    ctx.stroke();
  }
}
new ResizeObserver(drawWave).observe(canvas);
load(null);
