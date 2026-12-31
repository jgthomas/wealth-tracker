import { $, escape, money, hidden, formatDate, icons } from "./display.ts";
import { drawAllocation, drawAccountSplit } from "./charts.ts";
import { renderFees } from "./charges.ts";
import { portfolio, unitTotal, percent, sum } from "../portfolio.ts";
import { staleMarketDate } from "../quality.ts";
import type { Holding } from "../../shared/types.ts";
function valuationDateLabel(daysAgo: number, manual: boolean, date: string) {
  if (manual) return "<small>Balance date</small>";
  if (daysAgo === 0) return "<small>Today’s price</small>";
  if (daysAgo < 0) return '<small class="Forward">Forward-dated price</small>';
  const when = daysAgo === 1 ? "yesterday" : daysAgo + " days ago";
  const stale = staleMarketDate(date, new Date());
  return `<small class="${stale ? "Earlier" : ""}">Valued using the price from ${when}</small>`;
}

function holdings(items: Holding[], byAccount: boolean) {
  const today = new Date().toLocaleDateString("sv-SE", {
    timeZone: "Europe/London",
  });
  return items
    .sort((a, b) => b.value! - a.value!)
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
      <span>${quantity}</span><span>${date}${detail}</span><b>${money(r.value!)}</b></div>`;
    })
    .join("");
}

export function renderInvestments(allRows: Holding[], owner: string) {
  $("#overview").hidden = false;
  const view = portfolio(allRows, owner);
  const rows = view.rows;
  if (view.total === null) {
    $("#overview").hidden = true;
    $("h1").textContent = "Investment valuation unavailable";
    return;
  }
  const { accounts, providers, funds, investments, count, balances } = view;
  $("#balances").hidden = !balances.length;
  $("#balances").textContent = balances.length
    ? ["Invested " + money(view.invested), ...balances.map((b) => b.name + " " + money(b.value))].join(
        "  ·  ",
      )
    : "";
  $("h1").textContent = owner ? owner + "’s portfolio" : "Portfolio overview";
  $("#total").textContent = money(view.total);
  $("#counts").textContent = [
    providers.length + (providers.length === 1 ? " Platform" : " Platforms"),
    accounts.length + (accounts.length === 1 ? " account" : " accounts"),
    count + (count === 1 ? " investment" : " investments"),
  ].join("   •   ");
  document
    .querySelectorAll<HTMLElement>(".allocation")
    .forEach((chart) => drawAllocation(chart, investments, rows));
  drawAccountSplit(rows);
  const dates = investments.map((r) => r.date).sort();
  const range = !dates.length
    ? ""
    : dates[0] === dates.at(-1)
      ? formatDate(dates[0])
      : formatDate(dates[0]) + " – " + formatDate(dates.at(-1)!);
  $("#priceDates").textContent = range ? "Price dates · " + range : "";
  renderFees(rows, allRows);
  $("#accounts").innerHTML = groupedRows(accounts, true, rows);
  $("#holdings").innerHTML = groupedRows(funds, false, rows);
  icons();
}

function holdingTotal(items: Holding[], value: number) {
  const units = unitTotal(items);
  const quantity = hidden ? "••••" : units.toLocaleString("en-GB", { maximumFractionDigits: 12 });
  return `<div class="holding holding-total"><b>Total</b>
    <span>${items[0].manual ? "" : quantity + " units"}</span>
    <b>${money(value)}</b></div>`;
}

function groupedRows(list: ReturnType<typeof portfolio>["accounts"], byAccount: boolean, rows: Holding[]) {
  const pct = (value: number) => percent(value, sum(rows)).toFixed(1) + "%";

  return list
    .map(({ items, value }) => {
      const title = byAccount ? items[0].provider : items[0].displayName;
      const subtitle = byAccount
        ? items[0].type
        : items.length === 1
          ? "1 position"
          : items.length + " positions";
      const total = !byAccount && items.length > 1 ? holdingTotal(items, value) : "";
      return `<details><summary><i data-lucide="chevron-down"></i><b>${escape(title)}</b><span>${escape(subtitle)}</span><b>${money(value)}</b><small>${pct(value)}</small></summary>${holdings(items, byAccount)}${total}</details>`;
    })
    .join("");
}
