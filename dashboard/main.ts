import { qualityReport, totalWarnings } from "./quality.ts";
import { refreshStatus } from "./freshness.ts";
import { parseSnapshot, parseSnapshotRows } from "./portfolio.ts";
import { $, togglePrivacy, hidden, cloudflare, escape, drawWave } from "./views/display.ts";
import { incomeLabel, renderIncome } from "./views/income.ts";
import { renderInvestments } from "./views/investments.ts";
import { renderCash, renderCrypto, renderHouse, renderNetWorth } from "./views/assets.ts";
import type { Snapshot } from "../shared/types.ts";
type Source = File | FileSystemFileHandle | null;
let source: Source = null;
let currentSnapshot: Snapshot | undefined;
let owner = "";
let section = "Net Worth";
import "@fontsource-variable/dm-sans";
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

const ownerNav = $("nav");
const sections = document.createElement("nav");
const cashPanel = document.createElement("div");
sections.id = "sections";
sections.setAttribute("aria-label", "Sections");
for (const name of ["Net Worth", "Investments", "Cash", "House", "Crypto"]) {
  const button = document.createElement("button");
  button.textContent = name === "Investments" ? "Equity" : name === "Net Worth" ? "Total" : name;
  button.dataset.section = name;
  button.onclick = () => {
    if (section !== name) window.scrollTo(0, 0);
    section = name;
    render();
  };
  sections.append(button);
}
cashPanel.id = "cash-panel";
cashPanel.hidden = true;
$("main").append(cashPanel);

let income = false;
let stream = "Overview";
let includeTeachers = true;
const streams = document.createElement("nav");
function setupNavigation() {
  streams.id = "streams";
  streams.setAttribute("aria-label", "Income sections");
  ownerNav.before(streams);
  const areas = document.createElement("div");
  areas.id = "areas";
  $(".source").prepend(areas);
  for (const name of ["Assets", "Income", "Overview", "ISA", "DC", "Teachers", "State"]) {
    const area = name === "Assets" || name === "Income";
    const button = document.createElement("button");
    button.dataset.name = name;
    button.textContent = incomeLabel(name, !cloudflare);
    button.onclick = () => {
      if (area) income = name === "Income";
      else stream = name;
      window.scrollTo(0, 0);
      render();
    };
    (area ? areas : streams).append(button);
  }
  for (const id of cloudflare ? ["#refresh"] : ["#refresh", "#import"]) {
    const button = $(id);
    button.setAttribute("aria-label", button.textContent!.trim());
  }
}

function render() {
  if (!currentSnapshot) return;
  const sample = !source && !cloudflare;
  for (const button of document.querySelectorAll("#areas button, #streams button")) {
    const name = button.getAttribute("data-name")!;
    button.textContent = incomeLabel(name, sample);
    button.setAttribute("aria-pressed", String(name === stream || name === (income ? "Income" : "Assets")));
  }
  streams.hidden = !income;
  sections.hidden = ownerNav.hidden = income;
  document
    .querySelectorAll(
      "#halifax, #local-sales, #house-range, #second-income, .state-forecast, #income-assumptions, .income-heading",
    )
    .forEach((el) => el.remove());
  if (income) return renderIncome(currentSnapshot, stream, cashPanel, sample, includeTeachers);
  const { rows: allRows, cash, house, crypto: cryptoBalance } = currentSnapshot;
  const available = new Set(["Net Worth", "Investments"]);
  if (cash.length || currentSnapshot?.quality?.pending.some((p) => p.name === "Cash")) available.add("Cash");
  if (house) available.add("House");
  if (cryptoBalance || currentSnapshot?.quality?.pending.some((p) => p.name === "Crypto"))
    available.add("Crypto");
  if (!available.has(section)) section = "Investments";
  if (available.size > 1 && !sections.isConnected) {
    ownerNav.before(sections);
  } else if (available.size === 1 && sections.isConnected) {
    sections.remove();
  }
  for (const button of sections.children) {
    const id = button.getAttribute("data-section") ?? "";
    (button as HTMLElement).hidden = !available.has(id);
    button.setAttribute("aria-pressed", String(section === id));
  }
  $("main").classList.toggle("summary-view", section !== "Investments");
  cashPanel.hidden = !["Cash", "Crypto", "Net Worth"].includes(section);
  if (section !== "House") $("#house-art").hidden = true;
  $("#total-label").textContent = section === "Cash" ? "Total cash balance" : "Total portfolio value";
  const people = new Map(allRows.map((row) => [row.owner, row]));
  const owners = [...people.keys()].sort(
    (a, b) => people.get(a)!.order - people.get(b)!.order || a.localeCompare(b),
  );
  if (!owners.includes(owner)) owner = "";
  const theme = people.get(owner)?.theme || "family";
  if (document.documentElement.dataset.portfolio !== theme) {
    document.documentElement.dataset.portfolio = theme;
    drawWave();
  }
  const nav = ownerNav;
  nav.replaceChildren();
  function addTab(label: string, person: string) {
    const button = document.createElement("button");
    button.textContent = label;
    button.setAttribute("aria-pressed", String(owner === person));
    button.onclick = () => {
      if (owner !== person) window.scrollTo(0, 0);
      owner = person;
      render();
      nav.querySelector<HTMLElement>("[aria-pressed=true]")!.focus({ preventScroll: true });
    };
    nav.append(button);
  }
  showQuality();
  addTab("Family", "");
  for (const person of owners) addTab(person, person);
  if (section === "Net Worth")
    return renderNetWorth(
      currentSnapshot,
      owner,
      cashPanel,
      sample,
      includeTeachers,
      (checked) => {
        includeTeachers = checked;
        render();
        document.getElementById("include-teachers")?.focus({ preventScroll: true });
      },
      () => {
        income = true;
        stream = "Teachers";
        window.scrollTo(0, 0);
        render();
      },
    );
  if (section === "House") return renderHouse(currentSnapshot, owner, sample);
  if (section === "Cash") return renderCash(currentSnapshot, owner, cashPanel);
  if (section === "Crypto") return renderCrypto(currentSnapshot, owner, cashPanel, !source && !cloudflare);
  renderInvestments(allRows, owner);
}
if (cloudflare) {
  $("#import").remove();
  $("#refresh").lastChild!.textContent = "Reload";
  $("#source").textContent = "Google Sheets";
  $("#updated").textContent = "Loading…";
}

setupNavigation();

function showRefreshStatus(attempt?: string) {
  const lastRefresh = currentSnapshot?.refresh;
  const label = $("#price-refresh");
  if (section !== "Investments" || !label || !lastRefresh) return;
  const { last, overdue } = refreshStatus(attempt ? { full: attempt } : lastRefresh);
  const warning = overdue.length ? " · " + overdue.join(" and ") + " refresh overdue" : "";
  label.hidden = !last && !overdue.length && !cloudflare;
  label.textContent = (last ? "Prices last checked " + last : "Price check time unavailable") + warning;
  label.classList.toggle("overdue", !!overdue.length);
}
const qualityButton = $("#quality-toggle");
function expandQuality(open: boolean) {
  qualityButton.setAttribute("aria-expanded", String(open));
  $("#quality").hidden = !open;
}
qualityButton.onclick = () => expandQuality($("#quality").hidden);

function showQuality() {
  if (!currentSnapshot) return;
  const lastRefresh = currentSnapshot.refresh;
  // The fictional export demonstrates the checks as of its own snapshot time.
  const asOf = !source && !cloudflare && lastRefresh.full ? new Date(lastRefresh.full) : new Date();
  const note = $("#pending-note");
  if (section === "Net Worth") {
    const warnings = totalWarnings(currentSnapshot, owner, asOf);
    qualityButton.hidden = true;
    expandQuality(false);
    $("#quality").replaceChildren();
    note.hidden = !warnings.length;
    note.textContent = warnings.join("\n");
    return;
  }
  const { items, pending, last } = qualityReport(currentSnapshot, section, owner, asOf);
  showRefreshStatus(last);
  const missing = items.filter((item) => item.missing).length;
  const warnings = items.filter((item) => item.warning).length;
  qualityButton.hidden = !items.length;
  note.hidden = items.length > 0 || !pending.length;
  note.textContent = note.hidden
    ? ""
    : pending.map((p) => p.name + " changes pending · " + p.message).join(" · ");
  qualityButton.dataset.level = missing ? "error" : warnings || pending.length ? "warning" : "ok";
  qualityButton.textContent = missing
    ? missing + " unavailable"
    : pending.length
      ? "Changes pending"
      : warnings
        ? warnings + " to check"
        : "Prices current";
  $("#quality").innerHTML =
    pending
      .map((p) => `<p><strong>${escape(p.name)} changes pending</strong> · ${escape(p.message)}</p>`)
      .join("") +
    items
      .map(
        (item) => `<div class="check-item">
      <strong>${escape(item.name)}</strong><span>${escape(item.date || "—")}</span>
      <b class="${item.warning ? "flag" : ""}">${escape(item.message)}</b>
      <small>Checked ${item.attempt} · Last success ${item.success} · Last change ${item.changed}</small>
    </div>`,
      )
      .join("");
  if (qualityButton.hidden || missing) expandQuality(!!missing);
}

setInterval(() => {
  if (income) return;
  if (section === "Crypto" && currentSnapshot)
    renderCrypto(currentSnapshot, owner, cashPanel, !source && !cloudflare);
  showQuality();
}, 60000);

async function load(next: Source) {
  $("#refresh").disabled = true;
  $("#error").hidden = true;
  try {
    const file = next && "getFile" in next ? await next.getFile() : next;
    let snapshot;
    if (file) {
      snapshot = parseSnapshot(await file.text());
    } else if (cloudflare) {
      const response = await fetch("/api/portfolio", {
        cache: "no-store",
        redirect: "manual",
      });
      if ([401, 403].includes(response.status) || response.type === "opaqueredirect") {
        currentSnapshot = undefined;
        document.body.replaceChildren("Access expired or denied. Reload the page to sign in again.");
        return;
      }
      if (!response.ok) throw Error("Unable to load the Current sheet.");
      snapshot = parseSnapshotRows(await response.json());
    } else {
      snapshot = parseSnapshot(await (await fetch("/sample.csv", { cache: "no-store" })).text());
    }
    if (!cloudflare && !file && snapshot.house) {
      snapshot.house.local = {
        checked: "2026-12-05",
        sales: [410000, 392000, 422000, 405000, 388000, 416000, 399000, 378000, 395000, 401000].map(
          (price, i) => ({
            price,
            date: new Date(Date.UTC(2026, 10 - 3 * i, 12)).toISOString().slice(0, 10),
            type: i % 3 ? "Terraced" : "Semi-detached",
          }),
        ),
      };
      snapshot.house.scenarios = [195000, 220000, 240000, 265000].map((equity, i) => ({
        scenario: i + 1,
        sale: equity + 160000,
        equity,
        selected: equity === snapshot.house!.equity,
      }));
    }
    currentSnapshot = snapshot;
    source = next;
    $("#source").textContent = file ? "Local CSV" : cloudflare ? "Google Sheets" : "Sample data";
    $("#refresh").title = "Reload data for all portfolios";
    $("#updated").innerHTML =
      '<i data-lucide="clock-3"></i> Loaded ' + new Date().toLocaleTimeString("en-GB");
    render();
  } catch (error) {
    if (!currentSnapshot?.rows.length) $("#updated").textContent = "Unavailable";
    $("#error").textContent =
      "Refresh failed. " +
      (error instanceof Error ? error.message : String(error)) +
      (currentSnapshot?.rows.length ? " Still showing the previous data." : "");
    $("#error").hidden = false;
  } finally {
    if ($("#refresh")) $("#refresh").disabled = false;
  }
}

$("#refresh").onclick = () => {
  if (source && !("getFile" in source)) $("#file").click();
  else load(source);
};
$("#privacy").onclick = () => {
  togglePrivacy();
  $("#privacy").setAttribute("aria-label", hidden ? "Show balances" : "Hide balances");
  $("#privacy").innerHTML = '<i data-lucide="' + (hidden ? "eye-off" : "eye") + '"></i>';
  render();
};

if (!cloudflare) {
  $("#import").onclick = () => $("dialog").showModal();
  $("#close").onclick = () => $("dialog").close();
  $("#sample").onclick = () => {
    $("dialog").close();
    load(null);
  };
  $("#choose").onclick = async () => {
    $("dialog").close();
    if (!("showOpenFilePicker" in window)) return $("#file").click();
    try {
      const [handle] = await (window.showOpenFilePicker as () => Promise<FileSystemFileHandle[]>)();
      await load(handle);
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "AbortError") $("#file").click();
    }
  };
  $("#file").onchange = (event) => {
    if (!(event.target instanceof HTMLInputElement)) return;
    if (event.target.files?.length) load(event.target.files[0]);
    event.target.value = "";
  };
}
load(null);
