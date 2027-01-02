import { test, expect } from "@playwright/test";
import Papa from "papaparse";
import { readFileSync } from "node:fs";
const sample = "dashboard/public/sample.csv";
const total = "£51,874.50";
for (const width of [1280, 390, 844]) {
  test("navigation, totals and price checks at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 844 });
    await page.goto("/");
    await page.getByRole("button", { name: "Equity", exact: true }).click();
    const amount = page.locator("#total");
    await expect(amount).toHaveText(total);
    await page.locator("#quality-toggle").click();
    await expect(page.locator("#quality")).toContainText("Quarantined");
    await expect(page.locator("#quality")).toContainText("Large move");
    const group = page.locator("#holdings details").first();
    await group.locator("summary").click();
    await expect(group).toHaveAttribute("open", "");
    await page.locator("#owners").getByText("Alex").click();
    for (const section of ["Cash", "House", "Crypto", "Equity"]) {
      await page.getByRole("button", { name: section, exact: true }).click();
      await expect(page.locator("#owners [aria-pressed=true]")).toHaveText("Alex");
      if (section === "House") await expect(amount).toHaveText("£120,000.00");
      if (["House", "Cash"].includes(section)) await expect(page.locator("#quality-toggle")).toBeHidden();
      expect(await page.locator("html").evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await page.locator("#privacy").click();
    await expect(amount).toHaveText("••••••");
    await page.locator("#theme").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });
}
test("invalid import preserves the last valid CSV", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Equity", exact: true }).click();
  await expect(page.locator("#total")).toHaveText(total);
  const input = page.locator("#file");
  await input.setInputFiles(sample);
  await expect(page.locator("#source")).toHaveText("Local CSV");
  await input.setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from("invalid") });
  await expect(page.locator("#error")).toContainText("Still showing the previous data");
  await expect(page.locator("#total")).toHaveText(total);
});
test("Worker refresh failure preserves data until access expires", async ({ page }, info) => {
  const json = Papa.parse(readFileSync(sample, "utf8"), { skipEmptyLines: true }).data;
  let status = 200;
  await page.route("**/api/portfolio", (route) =>
    route.fulfill({ status, json: status === 200 ? json : [] }),
  );
  await page.goto(info.config.metadata.worker);
  await expect(page.locator("#total")).toHaveText("£344,849.50");
  status = 503;
  await page.locator("#refresh").click();
  await expect(page.locator("#error")).toContainText("Unable to load");
  await expect(page.locator("#total")).toHaveText("£344,849.50");
  status = 403;
  await page.locator("#refresh").click();
  await expect(page.locator("body")).toContainText("Access expired");
  await expect(page.locator("#total")).toHaveCount(0);
});

test("missing prices withhold affected totals while older quotes remain visible", async ({ page }, info) => {
  await page.clock.setFixedTime(new Date("2027-01-21T12:00:00Z"));
  const rows = Papa.parse(readFileSync(sample, "utf8"), { skipEmptyLines: true }).data;
  rows[0].splice(0, 2, "Partial value", "43842.00");
  for (const row of rows.filter((r) => r[3] === "EQ02")) row.splice(5, 4, "", "", "", "Missing price");
  await page.route("**/api/portfolio", (route) => route.fulfill({ json: rows }));
  await page.goto(info.config.metadata.worker);
  await expect(page.locator("#pending-note")).toContainText("Equity");
  await page.getByRole("button", { name: "Equity", exact: true }).click();
  await expect(page.locator("#quality")).toContainText("No verified price");
  await expect(page.locator("#quality")).toContainText("Stale price");
  await expect(page.locator("#overview")).toBeHidden();
  await page.locator("#owners").getByText("Sam").click();
  await expect(page.locator("#total")).toBeVisible();
  await expect(page.locator("#total")).toHaveText("£3,672.00");
});

test("fee details reopen after changing owner and privacy", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Equity", exact: true }).click();
  const button = page.locator("#fees .fee-row button").first();
  const detail = page.locator("#fees .fee-detail").first();
  await button.click();
  await expect(detail).toBeVisible();
  await page.locator("#owners").getByText("Alex").click();
  await page.locator("#privacy").click();
  await button.click();
  await expect(detail).toBeVisible();
  await expect(detail).not.toContainText("£");
  await button.click();
  await expect(detail).toBeHidden();
});

test("crypto rounds on the third digit only and calculates with unrounded units", async ({ page }) => {
  const rows = Papa.parse(readFileSync(sample, "utf8"), { skipEmptyLines: true }).data;
  const units = rows[0].indexOf("Units", rows[0].indexOf("Crypto owner"));
  const rate = rows[0].indexOf("Redemption rate");
  const base = rows.find((row) => row[units - 1] === "LUM");
  const token = rows.find((row) => row[units - 1] === "sLUM");
  await page.goto("/");
  await page.getByRole("button", { name: "Equity", exact: true }).click();
  await expect(page.locator("#total")).toHaveText(total);
  for (const [direct, staked, ratio, expectedUnits, expectedRedemption] of [
    ["0.106", "0.105999", "1.235999", ["0.11", "0.10"], ["1.23", "0.13 LUM", "0.24 LUM"]],
    ["0.105", "0.996", "1.236", ["0.10", "1.00"], ["1.24", "1.23 LUM", "1.34 LUM"]],
  ]) {
    base[units] = direct;
    token[units] = staked;
    token[rate] = ratio;
    await page.locator("#file").setInputFiles({
      name: "rounding.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(Papa.unparse(rows)),
    });
    await page.getByRole("button", { name: "Crypto", exact: true }).click();
    await page.locator("#owners").getByText("Alex").click();
    await expect(page.locator("table.crypto tbody td:first-of-type")).toHaveText(expectedUnits);
    await expect(page.locator(".coverage b:visible")).toHaveText(expectedRedemption);
  }
});

test("sample net worth follows the owner with all five tabs visible on mobile", async ({ page }) => {
  await page.goto("/");
  const tabs = page.locator("#sections button:visible");
  await expect(tabs).toHaveText(["Total", "Equity", "Cash", "House", "Crypto"]);
  for (const width of [320, 390, 844, 1024, 1200]) {
    await page.setViewportSize({ width, height: 700 });
    for (const tab of await tabs.all()) await expect(tab).toBeInViewport({ ratio: 1 });
  }
  await expect(page.locator("#total")).toHaveText("£444,849.50");
  await expect(page.locator("#price-refresh")).toHaveText("Oldest update · Cash · 21 Dec 2026");
  const breakdown = page.locator("#cash-panel section").first();
  await expect(breakdown.locator("tfoot td")).toHaveText(["100%", "£444,849.50"]);
  await expect(breakdown.locator(".ring")).toHaveText("5Assets");
  await expect(breakdown.locator("tbody td:first-of-type")).toHaveText([
    "54.0%",
    "22.5%",
    "11.7%",
    "10.1%",
    "1.8%",
  ]);
  await expect(breakdown.locator("tbody th")).toHaveText([
    "House",
    "Meadow pension*",
    "Equity",
    "Cash",
    "Crypto",
  ]);
  await expect(breakdown.locator("tbody td:last-child")).toHaveText([
    "£240,000.00",
    "£100,000.00",
    total,
    "£45,000.00",
    "£7,975.00",
  ]);
  for (const [person, amount] of [
    ["Alex", "£210,045.00"],
    ["Robin", "£231,132.50"],
    ["Sam", "£3,672.00"],
  ]) {
    await page.locator("#owners").getByText(person).click();
    await expect(page.locator("#total")).toHaveText(amount);
    await expect(breakdown.locator("tfoot td:last-child")).toHaveText(amount);
  }
  await expect(breakdown.locator(".ring")).toHaveText("1Asset");
  await expect(breakdown.locator("tbody td:first-of-type")).toHaveText("100.0%");
  await page.locator("#privacy").click();
  await expect(breakdown).not.toContainText("£");
  await expect(page.locator("#total")).toHaveText("••••••");
});

test("local CSV updates family and individual net worth", async ({ page }) => {
  const rows = Papa.parse(readFileSync(sample, "utf8"), { skipEmptyLines: true }).data;
  rows[0][rows[0].indexOf("Home equity GBP") + 1] = "250000";
  rows[1][rows[0].indexOf("Home equity date")] = "2026-12-01";
  await page.goto("/");
  await expect(page.locator("#total")).toHaveText("£444,849.50");
  await page.locator("#file").setInputFiles({
    name: "Current.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(Papa.unparse(rows)),
  });
  await expect(page.locator("#source")).toHaveText("Local CSV");
  await expect(page.locator("#total")).toHaveText("£354,849.50");
  await page.locator("#owners").getByText("Alex").click();
  await expect(page.locator("#total")).toHaveText("£215,045.00");
  const line = page.locator("#price-refresh");
  await expect(line).toHaveText("Oldest update · House · 1 Dec 2026");
  await page.locator("#owners").getByText("Sam").click();
  await expect(line).toContainText("Oldest update · Equity · 29 Dec 2026");
});

test("liquid assets include ISA balances and exclude housing and pensions", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const card = page.locator("details.liquid");
  await expect(card.locator("table")).toBeHidden();
  await card.getByText("Liquid assets").click();
  await expect(card.locator("tbody th")).toHaveText(["Cash", "Equity", "Crypto"]);
  await expect(card.locator("tbody td:last-child")).toHaveText(["£45,000.00", "£17,592.00", "£7,975.00"]);
  await expect(card.locator("tfoot td")).toHaveText(["100%", "£70,567.00"]);
  await page.locator("#owners").getByText("Robin").click();
  await expect(card.locator("tbody th")).toHaveText(["Crypto"]);
  await expect(card.locator("tfoot td:last-child")).toHaveText("£600.00");
  await page.locator("#privacy").click();
  await expect(card).not.toContainText("£");
  await card.locator("summary").click();
  await expect(card.locator(".ring")).toBeHidden();
});

test("investments include account cash and pending relief but exclude standalone cash and house", async ({
  page,
}) => {
  await page.goto("/");
  const card = page.locator("details.investments");
  await expect(card.locator("table")).toBeHidden();
  await card.getByText("Investments").click();
  await expect(page.locator("details.liquid table")).toBeHidden();
  await expect(card.locator("tbody th")).toHaveText(["Equity", "Crypto"]);
  await expect(card.locator("tbody td:last-child")).toHaveText([total, "£7,975.00"]);
  await expect(card.locator("tfoot td")).toHaveText(["100%", "£59,849.50"]);
  await page.locator("#owners").getByText("Robin").click();
  await expect(card.locator("tfoot td:last-child")).toHaveText("£11,132.50");
  await page.locator("#owners").getByText("Sam").click();
  await expect(card.locator("tfoot td:last-child")).toHaveText("£3,672.00");
  await page.locator("#privacy").click();
  await expect(card).not.toContainText("£");
});

test("wealth breakdown reconciles pension, financial and property wealth by owner", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/");
  const card = page.locator("details.wealth");
  await expect(card.locator("table")).toBeHidden();
  await card.getByText("Wealth breakdown").click();
  await expect(card.locator("tbody th")).toHaveText([
    "Property wealth",
    "Pension wealth",
    "Financial wealth",
  ]);
  await expect(card.locator("tbody td:last-child")).toHaveText(["£240,000.00", "£134,282.50", "£70,567.00"]);
  expect(await page.locator("html").evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(320);
  for (const person of ["Family", "Alex", "Robin", "Sam"]) {
    await page.locator("#owners").getByText(person).click();
    await expect(card.locator("tfoot td:last-child")).toHaveText(await page.locator("#total").innerText());
  }
  await expect(card.locator("tbody th")).toHaveText(["Financial wealth"]);
  await page.locator("#privacy").click();
  await expect(card).not.toContainText("£");
});

test("expand all follows individual cards and leaves asset breakdown visible", async ({ page }) => {
  await page.goto("/");
  const toggle = page.locator("#toggle-asset-cards");
  const open = page.locator("details.asset-card[open]");
  const notes = page.locator(".asset-card small:visible");
  await expect(notes).toHaveCount(0);
  await expect(toggle).toHaveText("Expand all");
  await toggle.click();
  await expect(open).toHaveCount(3);
  await expect(notes).toHaveText(["Excludes pensions and home equity", "Excludes cash and home equity"]);
  await expect(toggle).toHaveText("Collapse all");
  await page.locator("details.wealth summary").click();
  await expect(toggle).toHaveText("Expand all");
  await toggle.click();
  await expect(open).toHaveCount(3);
  await page.locator("#owners").getByText("Alex").click();
  await expect(toggle).toHaveText("Collapse all");
  await toggle.click();
  await expect(open).toHaveCount(0);
  await expect(page.locator("#cash-panel section").first().locator(".ring")).toBeVisible();
});

test("collapsed totals follow owner, expansion and privacy on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/");
  const totals = page.locator(".asset-card summary strong:visible");
  await expect(totals).toHaveText(["£444,849.50", "£70,567.00", "£59,849.50"]);
  expect(await page.locator("html").evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(320);
  await page.locator("details.liquid summary").click();
  await expect(totals).toHaveText(["£444,849.50", "£59,849.50"]);
  await page.locator("#owners").getByText("Robin").click();
  await expect(totals).toHaveText(["£231,132.50", "£11,132.50"]);
  await page.locator("#privacy").click();
  await expect(totals).toHaveText(["••••••", "••••••"]);
});

for (const asset of ["Equity", "Crypto"]) {
  test(
    "Total clears stale breakdowns on missing " + asset + " prices and recovers on reimport",
    async ({ page }) => {
      const rows = Papa.parse(readFileSync(sample, "utf8"), { skipEmptyLines: true }).data;
      if (asset === "Equity") {
        rows[0].splice(0, 2, "Partial value", "43842.00");
        for (const row of rows.filter((r) => r[3] === "EQ02")) row.splice(5, 4, "", "", "", "Missing price");
      } else {
        rows[1][rows[0].indexOf("Price GBP", rows[0].indexOf("Crypto owner"))] = "";
      }
      await page.goto("/");
      await page.locator("#toggle-asset-cards").click();
      await expect(page.locator("details.asset-card[open]")).toHaveCount(3);
      const file = page.locator("#file");
      await file.setInputFiles({
        name: "incomplete.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(Papa.unparse(rows)),
      });
      await expect(page.locator("#total")).toHaveText("Unavailable");
      await expect(page.locator("#cash-panel")).toBeEmpty();
      await expect(page.locator("#pending-note")).toContainText(asset + " · Price unavailable");
      await page.locator("#owners").getByText("Sam").click();
      await expect(page.locator("#total")).toHaveText("£3,672.00");
      await page.locator("#owners").getByText("Family").click();
      await expect(page.locator("#total")).toHaveText("Unavailable");
      await file.setInputFiles(sample);
      await expect(page.locator("#total")).toHaveText("£344,849.50");
      await expect(page.locator("details.asset-card")).toHaveCount(3);
    },
  );
}

test("Total groups retained quote warnings and pending edits by asset and keeps details on the asset tab", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-29T12:00:00Z"));
  const rows = Papa.parse(readFileSync(sample, "utf8"), { skipEmptyLines: true }).data;
  const index = rows[0].indexOf("Investment checks");
  const checks = JSON.parse(rows[1][index]);
  for (const check of checks) check.result = check.id === "EQ03" ? "Updated" : "Failed";
  rows[1][index] = JSON.stringify(checks);
  rows[1][rows[0].indexOf("Quote UTC")] = "2026-12-28T10:00:00Z";
  rows[1][rows[0].indexOf("Cash")] = "Finish row 4";
  await page.goto("/");
  await page
    .locator("#file")
    .setInputFiles({ name: "warnings.csv", mimeType: "text/csv", buffer: Buffer.from(Papa.unparse(rows)) });
  const note = page.locator("#pending-note");
  await expect(note).toHaveText("Equity · Price warning\nCash · Changes pending\nCrypto · Price warning");
  await expect(page.locator("#total")).toHaveText("£344,849.50");
  await expect(page.locator("#quality-toggle")).toBeHidden();
  await page.locator("#owners").getByText("Sam").click();
  await expect(note).toHaveText("Cash · Changes pending");
  await page.locator("#owners").getByText("Family").click();
  await page.getByRole("button", { name: "Equity", exact: true }).click();
  await page.locator("#quality-toggle").click();
  await expect(page.locator("#quality")).toContainText("using previous price");
  await page.getByRole("button", { name: "Cash", exact: true }).click();
  await expect(note).toContainText("Finish row 4");
  await expect(page.locator("#price-refresh")).toContainText("29 Dec 2026");
});

test("pension switch is shared across Family and the pension owner", async ({ page }) => {
  await page.goto("/");
  const toggle = page.getByRole("switch", { name: "Include Meadow pension" });
  const owner = (name) => page.locator("#owners").getByText(name).click();
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(page.locator("#total")).toHaveText("£344,849.50");
  await expect(page.locator("#cash-panel")).not.toContainText("Meadow pension");
  await expect(page.locator("#cash-panel .ring").first()).toHaveText("4Assets");
  await expect(page.locator(".wealth summary strong")).toHaveText("£344,849.50");
  await owner("Alex");
  await expect(toggle).toHaveCount(0);
  await owner("Robin");
  await expect(toggle).not.toBeChecked();
  await expect(page.locator("#total")).toHaveText("£131,132.50");
  await page.locator("#areas").getByText("Income").click();
  await page.locator("#streams").getByText("Meadow").click();
  await expect(page.locator(".rvf")).toContainText("Excluded from net worth");
  await page.locator("#areas").getByText("Assets").click();
  await toggle.click();
  await owner("Family");
  await expect(toggle).toBeChecked();
  await expect(page.locator("#total")).toHaveText("£444,849.50");
});

test("House sale scenarios follow CSV selection, ownership and privacy", async ({ page }) => {
  const rows = Papa.parse(readFileSync(sample, "utf8"), { skipEmptyLines: true }).data;
  rows[0][25] = "£210,000.00";
  rows[0][65] = "Sale price GBP";
  rows[0][66] = "Scenario equity GBP";
  rows[0][67] = "Selected scenario";
  for (const [i, v] of [190000, 210000, 240000, 260000].entries()) {
    rows[i + 1][65] = v + 140500;
    rows[i + 1][66] = i === 2 ? 240750 : i === 3 ? 259600 : v;
  }
  rows[1][67] = "2.00";
  rows[6][65] = "Local sales checked";
  rows[6][66] = "2026-12-05";
  rows[7].splice(65);
  rows[7][65] = "Sale date";
  for (const [i, v] of [310000, 400000, 370000, 360000].entries()) {
    rows[8 + i] ??= [];
    rows[8 + i][65] = "2026-11-0" + (5 - i);
    rows[8 + i][66] = "Terraced";
    rows[8 + i][67] = v;
  }
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/");
  await page
    .locator("#file")
    .setInputFiles({ name: "Current.csv", mimeType: "text/csv", buffer: Buffer.from(Papa.unparse(rows)) });
  await expect(page.locator("#total")).toHaveText("£314,849.50");
  await page.locator("#sections").getByText("House").click();
  await expect(page.locator("#total")).toHaveText("£210,000.00");
  await expect(page.locator("#house-art")).toBeHidden();
  await expect(page.locator("#halifax h2")).toHaveText("Halifax House Price Index · Estimates");
  await expect(page.locator("#local-sales h2")).toHaveText("HM Land Registry · Real local sales");
  await expect(page.locator("#halifax strong")).toHaveText(["£351k", "£381k", "£401k"]);
  await expect(page.locator("#halifax small")).toHaveText(["£210k", "£241k", "£260k"]);
  await expect(page.locator(".sale-equity").nth(2)).toHaveText("£240,750.00");
  await expect(page.locator("#house-range + #halifax + #local-sales")).toBeVisible();
  const heights = await page
    .locator("#halifax small")
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top));
  expect(new Set(heights).size).toBe(1);
  await expect(page.locator("#house-range")).toContainText("Halifax estimates and local Land Registry sales");
  await expect(page.locator("#house-range")).toContainText("£330.5k scenario");
  await expect(page.locator(".sale-price")).toHaveText(["£330.5k", "£350.5k", "£380.5k", "£400.5k"]);
  await page.locator("#house-range").evaluate((el) => el.ownerDocument.fonts.ready);
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 720 });
    const offsets = await page.locator("#halifax > div > div").evaluateAll((columns) =>
      columns.map((column) => {
        const centre = (selector) => {
          const range = column.ownerDocument.createRange();
          range.selectNodeContents(column.querySelector(selector));
          const rect = range.getBoundingClientRect();
          return rect.left + rect.width / 2;
        };
        return Math.abs(centre("strong") - centre("small"));
      }),
    );
    expect(Math.max(...offsets)).toBeLessThan(1);
  }
  const labels = await page
    .locator(".sale-price")
    .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
  for (const [index, label] of labels.entries()) {
    expect(label.width).toBeGreaterThan(label.height);
    if (index) expect(label.left).toBeGreaterThan(labels[index - 1].right);
  }
  await expect(page.locator(".chosen .sale-equity")).toHaveText("£210,000.00");
  await page.locator("#owners").getByText("Robin").click();
  await expect(page.locator(".chosen .sale-equity")).toHaveText("£105,000.00");
  await expect(page.locator("#halifax small")).toHaveText(["£105k", "£120k", "£130k"]);
  const local = page.locator("#local-sales");
  await expect(local.locator("strong")).toHaveText("£360,000.00");
  await expect(local).toContainText("£365,000.00");
  await expect(local).toContainText("+£9,500.00 (2.7%)");
  await local.locator("summary").click();
  await expect(local.locator("details div")).toHaveCount(4);
  await expect(page.locator("#house-art")).toBeHidden();
  await expect(page.locator(".chosen .sale-price")).toHaveText("£350.5k");
  await page.locator("#privacy").click();
  await expect(local).not.toContainText("£");
  await expect(page.locator("#halifax")).not.toContainText("£");
  await expect(page.locator("#house-range")).not.toContainText("£");
  await page.locator("#owners").getByText("Sam").click();
  await expect(page.locator("#house-range")).toHaveCount(0);
  await expect(local).toHaveCount(0);
  await expect(page.locator("#house-art")).toBeVisible();
  await page.locator("#owners").getByText("Alex").click();
  await expect(page.locator("#house-art")).toBeHidden();
});

test("Cash coverage uses each monthly budget independently and hides blank scenarios", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Cash", exact: true }).click();
  const values = page.locator("#cash-panel .coverage b");
  await expect(values).toHaveText([
    "£2,600.00",
    "17 months",
    "34 months",
    "£2,000.00",
    "22 months",
    "45 months",
    "£1,500.00",
    "30 months",
    "60 months",
  ]);
  const rows = Papa.parse(readFileSync(sample, "utf8")).data;
  rows[4][49] = "";
  rows[4][50] = "£1,800.00";
  await page
    .locator("#file")
    .setInputFiles({ name: "cash.csv", mimeType: "text/csv", buffer: Buffer.from(Papa.unparse(rows)) });
  await expect(values).toHaveText([
    "£2,600.00",
    "17 months",
    "34 months",
    "£1,800.00",
    "25 months",
    "50 months",
  ]);
  await page.locator("#privacy").click();
  await expect(values).toHaveText(["••••••", "•••", "•••", "••••••", "•••", "•••"]);
});
