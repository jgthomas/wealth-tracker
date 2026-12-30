import { spawnSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";

if (!process.env.CLOUDFLARE_API_TOKEN || !process.env.CLOUDFLARE_ACCOUNT_ID)
  throw Error("Missing Cloudflare production credentials. No deployment attempted.");

// Keep the account-specific workers.dev hostname out of public Actions logs.
const result = spawnSync("node_modules/.bin/wrangler", ["deploy"], {
  encoding: "utf8",
  env: { ...process.env, NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" },
});
if (result.status !== 0) {
  const code = /\[code: (\d+)\]/.exec(result.stdout + result.stderr)?.[1];
  throw Error("Wrangler deployment failed" + (code ? " with API code " + code : ""));
}
const url = result.stdout.match(/https:\/\/wealth-tracker\.[a-z0-9-]+\.workers\.dev\b/i)?.[0];
if (!url) throw Error("Published, but Wrangler did not report the expected Worker URL.");
console.log("Published. Checking Cloudflare Access.");

for (const path of ["/", "/api/portfolio"]) {
  let protectedRoute = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await wait(5000);
    try {
      const response = await fetch(url + path, {
        redirect: "manual", signal: AbortSignal.timeout(10000),
        headers: { "User-Agent": "WealthTrackerDeploymentCheck/1.0" },
      });
      await response.body?.cancel();
      const login = new URL(response.headers.get("location"));
      protectedRoute = response.status === 302 && login.protocol === "https:" &&
        login.hostname.endsWith(".cloudflareaccess.com") &&
        login.pathname === "/cdn-cgi/access/login/" + new URL(url).hostname;
      if (protectedRoute) break;
    } catch {
      // Never expose the hostname, login query or response data in public logs.
    }
  }
  if (!protectedRoute) throw Error("Published, but Access redirect verification failed for " + path);
  console.log("Access login required for " + path);
}
