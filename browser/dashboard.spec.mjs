import { test, expect } from "@playwright/test";
import Papa from "papaparse";
import { readFileSync } from "node:fs";
const sample = "dashboard/public/sample.csv";
const total = "£51,874.50";
for (const width of [1280, 390, 844]) {
  test("navigation, totals and price checks at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 844 });
    await page.goto("/");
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
  await expect(page.locator("#total")).toHaveText(total);
  status = 503;
  await page.locator("#refresh").click();
  await expect(page.locator("#error")).toContainText("Unable to load");
  await expect(page.locator("#total")).toHaveText(total);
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
  await expect(page.locator("#quality")).toContainText("No verified price");
  await expect(page.locator("#quality")).toContainText("Stale price");
  await expect(page.locator("#overview")).toBeHidden();
  await page.locator("#owners").getByText("Sam").click();
  await expect(page.locator("#total")).toBeVisible();
  await expect(page.locator("#total")).toHaveText("£3,672.00");
});

test("fee details reopen after changing owner and privacy", async ({ page }) => {
  await page.goto("/");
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
