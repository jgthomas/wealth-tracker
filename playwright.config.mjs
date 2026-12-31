import { existsSync } from "node:fs";
const chromiumPath =
  process.env.CHROMIUM_PATH ||
  (!process.env.CI && existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
import { defineConfig } from "@playwright/test";
const preview = (port, dir) => ({
  command:
    "vite preview dashboard --bypass-lock --host 127.0.0.1 --strictPort --port " + port + " --outDir " + dir,
  url: "http://127.0.0.1:" + port,
});
const local = preview(4281, "dist");
const worker = preview(4282, "../.cloudflare-dist");
export default defineConfig({
  testDir: "browser",
  testIgnore: process.env.CI ? "**/visual.spec.mjs" : undefined,
  webServer: [local, worker],
  workers: 2,
  reporter: "list",
  use: {
    baseURL: local.url,
    launchOptions: chromiumPath ? { executablePath: chromiumPath } : {},
  },
  metadata: { worker: worker.url },
  projects: [
    { name: "chromium" },
    { name: "firefox", use: { browserName: "firefox", launchOptions: {} } },
    { name: "webkit", use: { browserName: "webkit", launchOptions: {} } },
  ],
});
