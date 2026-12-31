import { $, money, escape } from "./display.ts";
import { annualFees, feeSavings } from "../fees.ts";
import { percent } from "../portfolio.ts";
import type { Holding } from "../../shared/types.ts";
function renderSavings(complete: boolean, rows: Holding[], allRows: Holding[]) {
  // Compare against funds held on the same platform across all owners.
  if (!complete) return "";
  const [largest, ...others] = feeSavings(rows, allRows);
  if (!largest)
    return '<p class="savings-clear">✓ Looking good! No same-platform switch among the funds held cuts fees by 0.10 percentage points or more.</p>';
  const weighted = (rate: number) => (100 * rate).toFixed(3) + "%";
  const comparison = (
    { provider, from, to, saving, projectedRate }: ReturnType<typeof feeSavings>[number],
    expandable = false,
  ) => {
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
        ${others.map((item) => comparison(item)).join("")}
        <tr><td colspan="4">Each switch is independent. Switching costs excluded.</td></tr>
      </tbody>
    </table>`;
}

export function renderFees(rows: Holding[], allRows: Holding[]) {
  const { items, complete, invested, gross, offset, net } = annualFees(rows);
  const box = $("#fees");
  if (!items.length) {
    box.textContent = "No investments to charge.";
    return;
  }
  const rate = (cost: number, value: number, digits = 3) =>
    ((100 * cost) / value).toFixed(digits).replace(/(\.\d{2})0$/, "$1") + "%";
  const metric = (title: string, value: string) => `<div>${title}<b>${value}</b></div>`;
  const metrics = complete
    ? `<div class="fee-metrics">
        ${metric("Annual cost", money(net))}
        ${metric("Monthly equivalent", money(net / 12))}
        ${metric("Weighted fee", percent(net, invested).toFixed(3) + "%")}
       </div>`
    : "<p>Fees are incomplete. Check the Fees tab and refresh Current. Totals are hidden until all rates are available.</p>";
  const detail = items
    .map((item, index) => {
      const { value, allIn, missing } = item;
      const provider = escape(item.provider);
      const fund = escape(item.displayName);
      if (missing)
        return `<tr><th scope="row">${provider}</th><td>${fund}</td>
        <td colspan="2">Rate missing</td></tr>`;
      const line = (name: string, cost: number, showAnnual = false) =>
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
    })
    .join("");
  const total = complete
    ? `<tfoot><tr><th colspan="2" scope="row">Weighted fee</th>
        <td>${percent(net, invested).toFixed(3)}%</td><td>${money(net)}</td></tr></tfoot>`
    : "";
  const summary =
    complete && offset
      ? `<p>Gross fees <b>${money(gross)} (${percent(gross, invested).toFixed(3)}%)</b> less estimated ProfitShare <b>${money(offset)}</b>. ProfitShare is discretionary and may vary.</p>`
      : "";
  box.innerHTML = `${metrics}<table aria-label="Fees by platform and fund">
    <thead><tr><th>Platform</th><th>Fund</th><th>Annual fee</th><th>Annual cost</th></tr></thead>
    <tbody>${detail}</tbody>${total}</table>${renderSavings(complete, rows, allRows)}${summary}
    <p>Based on invested value only. Cash and pending relief are excluded. Estimates do not change portfolio balances.</p>`;
}

$("#fees").addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const row = event.target.closest(".fee-row");
  if (!row) return;
  const button = row.querySelector("button")!;
  const detail = document.getElementById(button.getAttribute("aria-controls")!)!;
  detail.hidden = !detail.hidden;
  button.setAttribute("aria-expanded", String(!detail.hidden));
});
