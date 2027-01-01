import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { annuityHeaders, scenarioHeaders, incomeHeaders, column } from "../shared/current.ts";
import { test, expect } from "@playwright/test";

test("local income uses the DC owner equity total and remembers the asset selection", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  await click("Equity");
  await click("Alex");
  await click("Income");
  await expect(page.locator("#owners")).toBeHidden();
  await expect(page.locator(".hero strong")).toHaveText(["£1,506.80", "£27,306.80"]);
  await expect(page.locator("#total-label")).toHaveText("Annual income");
  await expect(page.locator(".income-heading")).toHaveText([
    "Private pension age (57)",
    "Beacon pension age (68)",
  ]);
  await expect(page.locator("#income-assumptions")).toContainText("if we were these ages today");
  await expect(page.locator("#income-assumptions em")).toHaveText("projection");
  await expect(page.locator("#income-assumptions li")).toHaveCount(5);
  await expect(page.locator(".income-column strong")).toHaveText(["Alex", "Robin", "Robin", "Alex"]);
  await expect(page.locator(".income-chart").last().locator("tbody th")).toHaveText([
    "Beacon pension",
    "Meadow pension",
    "Meridian",
    "Northstar",
  ]);
  await expect(page.locator("#cash-panel details")).toHaveCount(0);
  await expect(page.locator(".income-chart")).toHaveCount(2);
  await expect(page.locator(".income-column b")).toHaveText([
    "£1,506.80",
    "£0.00",
    "£14,600.00",
    "£12,706.80",
  ]);
  await expect(page.locator(".income-bar span")).toHaveCount(7);
  await expect(page.locator(".income-chart").last().locator("tbody td")).toHaveText([
    "£9,600.00",
    "£11,200.00",
    "£5,000.00",
    "—",
    "—",
    "£950.00",
    "—",
    "£556.80",
  ]);
  expect(await page.locator("html").evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(360);
  await page.locator("#privacy").click();
  await expect(page.locator("#cash-panel")).not.toContainText("£");
  await page.locator("#privacy").click();
  await click("ISA");
  await expect(page.locator("h1")).toHaveText("ISA income");
  await expect(page.locator("#total")).toHaveText("£556.80");
  await expect(page.locator("#counts")).toContainText("4% of £13,920.00");
  await expect(page.locator("#cash-panel tbody td:last-child")).toHaveText([
    "£417.60",
    "£487.20",
    "£556.80",
    "£626.40",
  ]);
  await click("Private");
  await expect(page.locator("#counts")).toContainText("4% of £23,750.00");
  await expect(page.locator(".income-heading, #income-assumptions")).toHaveCount(0);
  await expect(page.locator("#total")).toHaveText("£950.00");
  await click("Meadow");
  await expect(page.locator(".rvf td")).toHaveText(["£5,000.00", "× 20", "£100,000.00"]);
  await expect(page.locator(".dc-equivalent td").last()).toHaveText("£123,952.90");
  await expect(page.locator("#total")).toHaveText("£5,000.00");
  await expect(page.locator(".annuity-equivalent td")).toHaveText([
    "£5,000.00",
    "23",
    "5%",
    "1.5%",
    "£100,000.00",
    "× 14.2",
    "£71,003.71",
  ]);
  await click("Beacon");
  await expect(page.locator(".hero strong")).toHaveText(["£11,200.00", "£9,600.00"]);
  await page.locator("#privacy").click();
  await expect(page.locator(".hero strong")).toHaveText(["••••••", "••••••"]);
  await click("Assets");
  await expect(page.locator("#owners [aria-pressed=true]")).toHaveText("Alex");
  await expect(page.locator("#sections [aria-pressed=true]")).toHaveText("Equity");
  await click("Income");
  await expect(page.locator("#streams [aria-pressed=true]")).toHaveText("Beacon");
});

test("Income removes the mobile owner row and keeps desktop tabs aligned", async ({ page }) => {
  await page.goto("/");
  await page.locator("#total").waitFor();
  const layout = async (selector) => {
    const { x, y, height } = await page.locator(selector).boundingBox();
    return { x, y, height, header: await page.locator("header").evaluate((el) => el.offsetHeight) };
  };
  for (const width of [360, 768, 850, 851, 900, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.getByRole("button", { name: "Assets", exact: true }).click();
    const before = await layout("#sections");
    await page.getByRole("button", { name: "Income", exact: true }).click();
    const after = await layout("#streams");
    expect(after).toEqual({
      ...before,
      header: width <= 850 ? before.y + before.height + 1 : before.header,
    });
  }
});

test("imported Income uses accrued amounts, separate forecasts and owner-specific rates", async ({
  page,
}) => {
  const rows = Papa.parse(readFileSync("dashboard/public/sample.csv", "utf8"), { skipEmptyLines: true }).data;
  const upload = () =>
    page
      .locator("#file")
      .setInputFiles({ name: "Current.csv", mimeType: "text/csv", buffer: Buffer.from(Papa.unparse(rows)) });
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  await page.goto("/");
  await click("Income");
  await upload();
  await expect(page.locator("#total")).toHaveText("Unavailable");
  await expect(page.locator("#counts")).toContainText("Income columns missing");
  await expect(page.locator("#price-refresh")).toContainText("Local CSV");
  rows[0].length = rows[1].length = column.end;
  rows[0].push(...incomeHeaders);
  rows[1].push("Alex", "Robin", "1000", "2000", "3000", "4000", "5000", "3.00", "0.50", "4.00");
  await upload();
  await expect(page.locator(".hero strong")).toHaveText(["£1,506.80", "£10,506.80"]);
  await expect(page.locator(".income-heading")).toHaveText([
    "Private pension age (57)",
    "State pension age (68)",
  ]);
  await expect(page.locator("#income-assumptions li")).toContainText([
    "Teachers’ pension",
    "State pension",
    "The Teachers’ pension is not taken early.",
    "The state pension still exists.",
  ]);
  await expect(page.locator("#streams button")).toHaveText(["Total", "ISA", "Private", "Teachers’", "State"]);
  await expect(page.locator("h1")).toHaveText("Total annual income");
  await expect(page.locator(".income-chart").last().locator("tbody th")).toContainText([
    "Teachers’ pension",
    "State pension",
  ]);
  await click("ISA");
  await expect(page.locator("h1")).toHaveText("ISA income");
  await expect(page.locator("#total")).toHaveText("£556.80");
  await expect(page.locator("#counts")).toContainText("4% of £13,920.00");
  await expect(page.locator("#cash-panel tbody td:last-child")).toHaveText([
    "£417.60",
    "£487.20",
    "£556.80",
    "£626.40",
  ]);
  await click("Private");
  await expect(page.locator("#counts")).toContainText("4% of £23,750.00");
  await expect(page.locator(".private-pension-note")).toContainText("defined contribution (DC) pension");
  await expect(page.locator("#cash-panel small")).toHaveText("Total");
  await expect(page.locator("#cash-panel tbody td:last-child")).toHaveText([
    "£712.50",
    "£831.25",
    "£950.00",
    "£1,068.75",
  ]);
  await click("Teachers’");
  await expect(page.locator("h1")).toHaveText("Teachers’ pension");
  await expect(page.locator(".rvf td").last()).toHaveText("£100,000.00");
  await expect(page.locator(".dc-equivalent")).toContainText("Income A9:D9");
  rows[0].push(...scenarioHeaders);
  rows[1].push("10", "0", "20", "5");
  await upload();
  await expect(page.locator(".dc-equivalent td").last()).toHaveText("£125,000.00");
  await expect(page.locator(".annuity-equivalent")).toContainText("A12:B12");
  rows[0].push(...annuityHeaders);
  rows[1].push("4", "0");
  await upload();
  await expect(page.locator(".annuity-equivalent td").last()).toHaveText("£125,000.00");
  rows[1][column.end + 6] = "";
  await upload();
  await expect(page.locator(".rvf td").last()).toHaveText("Unavailable");
  await expect(page.locator(".dc-equivalent td").last()).toHaveText("Unavailable");
  await expect(page.locator(".annuity-equivalent td").last()).toHaveText("Unavailable");
  await click("State");
  await expect(page.locator(".hero + .state-forecast strong")).toHaveText([
    "£2,000.00 / year",
    "£4,000.00 / year",
  ]);
  await expect(page.locator(".state-forecast").first()).toHaveAttribute("data-portfolio", "blue");
  await expect(page.locator(".state-forecast").last()).toHaveAttribute("data-portfolio", "racing-green");
  await page.locator("#privacy").click();
  await expect(page.locator("#overview")).not.toContainText("£");
});

test("Worker Income uses Sheets figures, reloads the selected stream and masks every valuation", async ({
  page,
}, info) => {
  const rows = Papa.parse(readFileSync("dashboard/public/sample.csv", "utf8"), { skipEmptyLines: true }).data;
  rows[0].length = rows[1].length = column.end;
  rows[0].push(...incomeHeaders, ...scenarioHeaders, ...annuityHeaders);
  rows[1].push("Alex", "Robin", 1000, 2000, 3000, 4000, 6000, 3, 0.5, 4, 10, 0, 20, 5, 4, 0);
  await page.route("**/api/portfolio", (route) => route.fulfill({ json: rows }));
  await page.goto(info.config.metadata.worker);
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  await expect(page.locator("#total")).toHaveText("£464,849.50");
  await expect(page.locator("#total-label")).toHaveText("Total net worth*");
  await expect(page.locator("#cash-panel tbody tr").filter({ hasText: "Teachers’ pension*" })).toContainText(
    "£120,000.00",
  );
  await page.locator(".rvf-note button").click();
  await expect(page.locator(".rvf")).toContainText("Used in net worth for Robin and Family.");
  await click("Assets");
  await expect(page.locator("#import")).toHaveCount(0);
  await click("Equity");
  await click("Alex");
  await click("Income");
  await expect(page.locator("#price-refresh")).toContainText("Google Sheets");
  await page.locator("#streams").getByText("Total").click();
  await expect(page.locator(".hero strong")).toHaveText(["£1,506.80", "£11,506.80"]);
  await click("Teachers’");
  await expect(page.locator("h1")).toHaveText("Teachers’ pension");
  await expect(page.locator(".rvf td").last()).toHaveText("£120,000.00");
  await expect(page.locator(".dc-equivalent td").last()).toHaveText("£150,000.00");
  rows[1][column.end + 6] = 6400;
  await click("Reload");
  await expect(page.locator(".dc-equivalent td").last()).toHaveText("£160,000.00");
  await expect(page.locator(".rvf td").last()).toHaveText("£128,000.00");
  await expect(page.locator(".annuity-equivalent td").last()).toHaveText("£160,000.00");
  await page.locator("#privacy").click();
  for (const stream of ["Teachers’", "ISA", "Private", "State", "Total"]) {
    await click(stream);
    await expect(page.locator("#total")).toHaveText("••••••");
    await expect(
      page.locator("#counts, #cash-panel, #second-income, .state-forecast").filter({ hasText: "£" }),
    ).toHaveCount(0);
    await expect(page.locator('.income-bar [title*="£"]')).toHaveCount(0);
  }
  await click("Assets");
  await expect(page.locator("#owners [aria-pressed=true]")).toHaveText("Alex");
  await expect(page.locator("#sections [aria-pressed=true]")).toHaveText("Equity");
});

test("Worker never substitutes sample income when Sheets settings are missing", async ({ page }, info) => {
  const rows = Papa.parse(readFileSync("dashboard/public/sample.csv", "utf8"), { skipEmptyLines: true }).data;
  await page.route("**/api/portfolio", (route) => route.fulfill({ json: rows }));
  await page.goto(info.config.metadata.worker);
  await expect(page.locator("#total")).toHaveText("£344,849.50");
  await expect(page.locator("#counts")).toContainText("Teachers’ pension excluded");
  await page.getByRole("button", { name: "Income", exact: true }).click();
  await expect(page.locator("#total")).toHaveText("Unavailable");
  await expect(page.locator("#counts")).toContainText("Income columns missing");
  await expect(page.locator(".income-chart")).toHaveCount(0);
  await page.getByRole("button", { name: "Assets", exact: true }).click();
  await expect(page.locator("#total")).toHaveText("£344,849.50");
  await expect(page.locator("#counts")).toContainText("Teachers’ pension excluded");
});
