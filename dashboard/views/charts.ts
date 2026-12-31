import { $, money, escape } from "./display.ts";
import { groups, accountSplit, percent, sum } from "../portfolio.ts";
import type { Holding } from "../../shared/types.ts";
type Category = "provider" | "type" | "symbol";
// Stable category keys keep colours independent of the selected owner and sort order.
const accountColours = new Map([
  ["Stocks & Shares ISA", "#376ec2"],
  ["SIPP", "#223e78"],
  ["Workplace pension", "#63b5df"],
]);

export function categoryColour(
  key: Category,
  name: string,
  item: { platformColour: string; fundColour?: string },
) {
  const colour =
    key === "provider" ? item.platformColour : key === "symbol" ? item.fundColour : accountColours.get(name);
  if (colour && /^#[0-9a-f]{6}$/i.test(colour)) return colour;
  // Keep unfamiliar categories in their chart's colour family.
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  const hues = {
    provider: [148, 165, 176],
    type: [201, 216, 228],
    symbol: [273, 325, 9, 34],
  };
  const hue = hues[key][hash % hues[key].length];
  return `hsl(${hue} 52% ${36 + ((hash >>> 8) % 28)}%)`;
}

export function drawAllocation(chart: HTMLElement, investments: Holding[], rows: Holding[]) {
  const key = chart.dataset.group as Category;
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
  chart.innerHTML =
    allocationRing(parts, label, (part) => categoryColour(key, part.name, part.items[0])) +
    `<div class="key">${legend}</div>`;
}

export function allocationRing<T extends { value: number }>(
  parts: T[],
  label: string,
  colourFor: (part: T) => string,
) {
  const total = sum(parts);
  let start = 0;
  const stops = [];
  for (const part of parts) {
    const colour = colourFor(part);
    const share = percent(part.value, total);
    const end = start + share;
    if (end > start)
      stops.push(
        colour + " " + start + "% " + (end - Math.min(0.45, (end - start) / 4)) + "%",
        "var(--surface) 0 " + end + "%",
      );
    start = end;
  }
  return `<div class="ring" style="background:${stops.length ? "conic-gradient(" + stops.join(",") + ")" : "var(--line)"}"><div><strong>${parts.length}</strong>${label}</div></div>`;
}

export function drawAccountSplit(rows: Holding[]) {
  const parts = accountSplit(rows);
  const section = $("#wrappers");
  const total = sum(parts);
  section.querySelector(".split-labels")!.innerHTML = parts
    .map(
      ({ label, colour, value }) =>
        `<div style="--accent:${colour}"><span>${label}</span><b>${money(value)}</b><small>${percent(value, total).toFixed(1)}%</small></div>`,
    )
    .join("");
  section.querySelector(".split-bar")!.innerHTML = parts
    .filter((part) => part.value > 0)
    .map(({ colour, value }) => `<div style="background:${colour};width:${percent(value, total)}%"></div>`)
    .join("");
}
