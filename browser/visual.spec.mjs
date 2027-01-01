/* global document */
import { test, expect } from "@playwright/test";
test.skip(
  ({ browserName }) => browserName !== "chromium" || process.platform !== "linux",
  "Linux Chromium reference images",
);
test.use({ locale: "en-GB", timezoneId: "Europe/London", colorScheme: "light" });
for (const [width, height] of [
  [1280, 860],
  [390, 844],
]) {
  test("sample visual baseline " + width, async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-12-29T12:00:00Z"));
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page.getByRole("button", { name: "Equity", exact: true }).click();
    await expect(page.locator("#total")).toHaveText("£51,874.50");
    if (width === 390) await page.locator("#theme").click();
    for (const section of [
      "Net Worth",
      "Equity",
      "Cash",
      "House",
      "Crypto",
      "Income",
      "ISA",
      "Private",
      "Meadow",
    ]) {
      await page
        .getByRole("button", { name: section === "Net Worth" ? "Total" : section, exact: true })
        .click();
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(section + "-" + width + ".png", {
        animations: "disabled",
        fullPage: true,
        timeout: 8000,
      });
    }
  });
}
