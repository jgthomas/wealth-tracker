import type { Snapshot } from "../../shared/types.ts";
import { incomeEstimate, relevantValuationFactor } from "../income.ts";
import { $, cloudflare, drawWave, escape, icons, money } from "./display.ts";

const fictional = { DC: "Meridian", Teachers: "Meadow", State: "Beacon" };
export function incomeLabel(name: string, sample: boolean) {
  if (name === "Overview") return "Total";
  if (name === "DC") return "Private";
  if (!sample && name === "Teachers") return "Teachers’";
  return sample && Object.hasOwn(fictional, name) ? fictional[name as keyof typeof fictional] : name;
}

type Income = NonNullable<ReturnType<typeof incomeEstimate>>;

function chart(data: Income, includeBenefits: boolean, sample: boolean) {
  const { first, second, isa, pension, state1, state2, teachers } = data;
  if (isa === null || pension === null) return "";
  const sources = [
    { name: sample ? "Northstar" : "ISA", colour: "#dfa51d", values: [isa, 0] },
    { name: sample ? fictional.DC : "Private pension", colour: "#497adb", values: [pension, 0] },
  ];
  if (includeBenefits) {
    if (teachers === null || state1 === null || state2 === null) return "";
    sources.push(
      { name: incomeLabel("Teachers", sample) + " pension", colour: "#209571", values: [0, teachers] },
      { name: incomeLabel("State", sample) + " pension", colour: "#a18aff", values: [state1, state2] },
    );
  }
  const people = [first, second]
    .map((name, index) => ({
      name,
      index,
      total: sources.reduce((sum, source) => sum + source.values[index], 0),
    }))
    .sort((a, b) => b.total - a.total);
  sources.sort((a, b) => b.values[0] + b.values[1] - a.values[0] - a.values[1]);
  const maximum = people[0].total || 1;
  return `<section class="income-chart"><h2>Annual income by person</h2>
    <div class="income-layout"><div class="income-plot">
    ${people
      .map(
        ({ name, index, total }) => `<div class="income-column">
      <div class="income-stack"><b>${money(total)}</b>
      <div class="income-bar" style="height:${(100 * total) / maximum}%">
      ${sources
        .map(({ values, colour, name }) =>
          values[index] > 0
            ? `<span style="background:${colour};flex:${values[index] / total}" title="${name} · ${money(values[index])}"></span>`
            : "",
        )
        .join("")}
      </div></div><strong>${escape(name)}</strong></div>`,
      )
      .join("")}
    </div>
    <table><thead><tr><th>Source</th>${people.map((p) => `<th>${escape(p.name)}</th>`).join("")}</tr></thead>
    <tbody>${sources
      .map(
        ({ name, colour, values }) => `<tr><th><i style="background:${colour}"></i>${name}</th>
    ${people.map(({ index }) => `<td>${values[index] ? money(values[index]) : "—"}</td>`).join("")}</tr>`,
      )
      .join("")}</tbody></table>
    </div></section>`;
}

const display = (value: number | null) => (value === null ? "Unavailable" : money(value));
const monthly = (value: number | null) =>
  value === null ? "Enter the annual amount in Income" : money(value / 12) + " / month";
function forecast(owner: string, value: number | null, theme: string) {
  const card = document.createElement("section");
  card.className = "state-forecast";
  card.dataset.portfolio = theme;
  card.innerHTML = `<h2>${escape(owner)} · Forecast at 68</h2>
    <strong>${value === null ? "Not entered" : money(value) + " / year"}</strong>`;
  return card;
}

function renderStages(data: Income, panel: HTMLElement, sample: boolean) {
  const { combined: dc, totals, rate } = data;
  const annual = totals?.annual ?? null;
  const heading = document.createElement("h2");
  heading.className = "income-heading";
  heading.textContent = "Private pension age (57)";
  $("#overview").before(heading);
  if (rate) $("#price-refresh").textContent += " · " + rate + "% withdrawal";
  const missing = "Check the owner, Equity prices and withdrawal settings.";
  $("#total-label").textContent = "Annual income";
  $("#total").textContent = display(dc);
  $("#counts").textContent = dc === null ? missing : monthly(dc);
  const detail =
    annual !== null
      ? monthly(annual)
      : dc === null
        ? missing
        : "Enter both accrued State pensions and Teachers’ pension income.";
  panel.hidden = false;
  panel.innerHTML =
    (dc === null ? "" : chart(data, false, sample)) +
    `<h2 class="income-heading">${incomeLabel("State", sample)} pension age (68)</h2><section class="hero income-stage"><canvas aria-hidden="true"></canvas>
      <div class="line">Annual income</div><strong>${display(annual)}</strong><div>${detail}</div></section>` +
    (totals ? chart(data, true, sample) : "");
  drawWave(panel.querySelector("canvas")!);
}

export function renderIncome(
  snapshot: Snapshot,
  stream: string,
  panel: HTMLElement,
  sample: boolean,
  includeTeachers: boolean,
) {
  const data = incomeEstimate(snapshot, sample);
  const overview = stream === "Overview";
  const isIsa = stream === "ISA";
  const isState = stream === "State";
  const isTeachers = stream === "Teachers";
  document.documentElement.dataset.portfolio =
    overview || isState ? "family" : isTeachers ? "racing-green" : "blue";
  $("main").classList.add("summary-view");
  $("#overview").hidden = false;
  for (const id of ["#balances", "#house-art", "#pending-note", "#quality-toggle", "#quality"])
    $(id).hidden = true;
  $("h1").textContent = overview
    ? "Total annual income"
    : isIsa
      ? "ISA income"
      : incomeLabel(stream, sample) + " pension";
  if (overview) {
    const assumptions = document.createElement("div");
    assumptions.id = "income-assumptions";
    const pot = sample ? "Northstar and Meridian pots" : "ISA and private pension pots";
    const scheme = incomeLabel("Teachers", sample);
    const state = incomeLabel("State", sample);
    assumptions.innerHTML = `This is not a retirement <em>projection</em>.
      What income would we have <strong>if we were these ages today</strong>,
      using today’s balances and benefits already earned?
      <div>This assumes:</div>
      <ul>
        <li>No further growth in the ${pot}.</li>
        <li>No further accrual in the ${scheme} pension.</li>
        <li>No further accrual in the ${state} pension.</li>
        <li>The ${scheme} pension is not taken early.</li>
        <li>The ${sample ? state : "state"} pension still exists.</li>
      </ul>`;
    $("h1").after(assumptions);
  }
  const note = $("#price-refresh");
  note.hidden = false;
  note.classList.remove("overdue");
  const source = cloudflare ? "Google Sheets" : sample ? "Sample data" : "Local CSV";
  note.textContent = overview ? source : source + " · No growth or further accrual";
  panel.hidden = true;
  panel.replaceChildren();
  $("#total-label").textContent = "Annual income";
  $("#total").textContent = "Unavailable";
  $("#counts").textContent = snapshot.income
    ? "Check the owner names in Income."
    : "Income columns missing. Check Current AX–BM.";
  if (!data) {
    icons();
    drawWave();
    return;
  }
  if (overview) {
    renderStages(data, panel, sample);
    drawWave();
    icons();
    return;
  }
  const { first, second, state1, state2, forecast1, forecast2, teachers } = data;
  const { pot, rates, selected } = isIsa ? data.isaIncome : data.privateIncome;
  const annual = isState ? state1 : isTeachers ? teachers : (selected?.annual ?? null);
  $("#total-label").textContent =
    (isTeachers ? second : first) + (isState ? " · Accrued annual income" : " · Annual income");
  $("#total").textContent = display(annual);
  const counts = $("#counts");
  counts.textContent = monthly(annual);
  if (isIsa || stream === "DC") {
    if (!selected || pot === null)
      counts.textContent = "Check the owner, Equity prices and withdrawal settings.";
    else counts.textContent += " · " + selected.rate + "% of " + money(pot);
    panel.hidden = false;
    panel.innerHTML = isIsa
      ? ""
      : `<p class="private-pension-note">This is a defined contribution (DC) pension.</p>`;
    if (rates.length)
      panel.insertAdjacentHTML(
        "beforeend",
        `<section><h2>Withdrawal rates</h2><table><thead><tr><th>Rate</th><th>Monthly</th><th>Annual</th></tr></thead>
      <tbody>${rates.map((row) => `<tr><th>${row.rate}%${row === selected ? "<small>Total</small>" : ""}</th><td>${money(row.annual / 12)}</td><td>${money(row.annual)}</td></tr>`).join("")}</tbody></table></section>`,
      );
  }
  if (isTeachers) {
    panel.hidden = false;
    const value = data.rvf;
    const { dc, annuity } = data;
    const percent = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 6 });
    panel.innerHTML = `<section class="valuation rvf"><h2>Relevant Valuation Factor (RVF)</h2>
      <p><strong>${value === null ? "Excluded from net worth. Check the pension owner and annual amount in Income." : !includeTeachers ? "Excluded from net worth. Switch it back on under Assets → Total." : "Used in net worth for " + escape(second) + " and Family."}</strong></p>
      <p>We multiply the annual pension already earned by the default factor of ${relevantValuationFactor} in
      <a href="https://www.legislation.gov.uk/ukpga/2004/12/section/276" target="_blank" rel="noopener noreferrer">section 276 of the Finance Act 2004</a>, with no lump sum added.</p>
      <table><tbody>
        <tr><th>Annual pension</th><td>${display(teachers)}</td></tr>
        <tr><th>Valuation factor</th><td>× ${relevantValuationFactor}</td></tr>
        <tr><th>Estimated capital value</th><td>${display(value)}</td></tr>
      </tbody></table></section>
      <section class="valuation dc-equivalent"><h2>DC equivalent valuation</h2>
      <p>The defined benefit pension guarantees ${teachers === null ? "an inflation-linked income" : money(teachers) + " a year, linked to inflation"}.
      How much would we need invested today to still draw that income after years of slow growth and a market crash at retirement?</p>
      ${
        dc
          ? `      <table><tbody>
        <tr><th>Annual pension</th><td>${display(teachers)}</td></tr>
        <tr><th>Years to retirement</th><td>${dc.years}</td></tr>
        <tr><th>Annual real growth</th><td>${percent.format(dc.growth)}</td></tr>
        <tr><th>Market fall at retirement</th><td>${percent.format(dc.drawdown)}</td></tr>
        <tr><th>Initial withdrawal after fall</th><td>${percent.format(dc.withdrawal)}</td></tr>
        <tr><th>Annual pension multiple</th><td>× ${dc.multiple.toFixed(1)}</td></tr>
        <tr><th>DC pot needed today</th><td>${display(dc.today)}</td></tr>
      </tbody></table>
      <p>This stress test targets the first year’s income. A DC pot cannot guarantee the same inflation-linked payments for life.</p>`
          : `<p>Check the four assumptions in Income A9:D9 and their values in Current BH2:BK2.</p>`
      }
      </section>
      <section class="valuation annuity-equivalent"><h2>Annuity equivalent valuation</h2>
      <p>How much would we need today to buy an inflation-linked lifetime annuity at retirement?
      We estimate the purchase price using an assumed payout rate, then discount it back to today at a low-risk real rate.</p>
      ${
        annuity
          ? `<table><tbody>
        <tr><th>Annual pension</th><td>${display(teachers)}</td></tr>
        <tr><th>Years to retirement</th><td>${annuity.years}</td></tr>
        <tr><th>Annuity payout rate</th><td>${percent.format(annuity.payout)}</td></tr>
        <tr><th>Annual real discount rate</th><td>${percent.format(annuity.discount)}</td></tr>
        <tr><th>Cost at retirement in today’s money</th><td>${display(annuity.purchase)}</td></tr>
        <tr><th>Annual pension multiple</th><td>× ${annuity.multiple.toFixed(1)}</td></tr>
        <tr><th>Capital needed today</th><td>${display(annuity.today)}</td></tr>
      </tbody></table>`
          : `<p>Check the years in Income A9 and the annuity rates in A12:B12. Current should include columns BL and BM.</p>`
      }
      </section>`;
  }
  if (isState) {
    const card = document.createElement("section");
    card.className = "hero";
    card.id = "second-income";
    card.dataset.portfolio = "racing-green";
    card.innerHTML = `<canvas aria-hidden="true"></canvas><div class="line">${escape(second)} · Accrued annual income</div>
      <strong>${display(state2)}</strong><div>${monthly(state2)}</div>`;
    $(".hero").after(forecast(first, forecast1, "blue"), card, forecast(second, forecast2, "racing-green"));
    drawWave(card.querySelector("canvas")!);
  }
  drawWave();
  icons();
}
