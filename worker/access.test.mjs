import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK, exportPKCS8, SignJWT } from "jose";
import { parseSnapshotRows, cashForOwner, cashCoverage, sum } from "../dashboard/portfolio.ts";
import { incomeEstimate } from "../dashboard/income.ts";
import { column, incomeHeaders, scenarioHeaders, annuityHeaders } from "../shared/current.ts";
import worker from "./index.ts";

test("Access protects every route and only the Current range is read", async (t) => {
  const { publicKey, privateKey } = await generateKeyPair("RS256", {
    extractable: true,
  });
  const signingKey = {
    ...(await exportJWK(publicKey)),
    kid: "local-test",
    alg: "RS256",
  };
  const env = {
    ACCESS_TEAM_DOMAIN: "test.cloudflareaccess.com",
    ACCESS_AUD: "test-portfolio",
    ALLOWED_EMAILS: "reader@example.org",
    SPREADSHEET_ID: "fixture",
    GOOGLE_SERVICE_ACCOUNT: JSON.stringify({
      private_key: await exportPKCS8(privateKey),
      private_key_id: "test-key",
      client_email: "test@example.org",
    }),
    ASSETS: { fetch: () => new Response("dashboard") },
  };
  const issuer = "https://" + env.ACCESS_TEAM_DOMAIN;
  const calls = [];
  // Sheets omits trailing empty cells and returns unformatted amounts as numbers.
  const values = [
    ["Total value", 10, "As of", "2024-02-29", ...Array(18).fill(""), "Base expenses GBP/month", 100],
    [
      "Provider",
      "Account",
      "Portfolio",
      "Investment",
      "Units",
      "Price date",
      "Unit price",
      "Value",
      "Status",
      "Owner",
      "Theme",
      "Display order",
      ...Array(10).fill(""),
      "Cash ID",
      "Cash account",
      "Cash owner",
      "Effective date",
      "Balance GBP",
      "Cash colour",
    ],
    [
      "Example",
      "ISA",
      "",
      "EQ",
      2,
      "2026-01-01",
      5,
      10,
      "Current",
      "Alex",
      "blue",
      1,
      ...Array(10).fill(""),
      "C1",
      "Savings",
      "Alex",
      "2026-01-02",
      150,
      "#12877e",
    ],
    [...Array(22).fill(""), "C2", "Shared", "Family", "2026-01-03", 50],
  ];
  for (const row of values.slice(0, 2)) while (row.length < column.end) row.push("");
  values[0].push(...incomeHeaders, ...scenarioHeaders, ...annuityHeaders);
  values[1].push("Alex", "Robin", 100, 200, 300, 400, 800, 3, 0.5, 4, 10, 0, 20, 5, 4, 0);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const target = new URL(url);
    if (target.href === issuer + "/cdn-cgi/access/certs") return Response.json({ keys: [signingKey] });
    assert.equal(options.redirect, "manual");
    calls.push(target.origin + target.pathname);
    if (target.origin === "https://oauth2.googleapis.com")
      return Response.json({ access_token: "fixture", expires_in: 3600 });
    assert.equal(target.searchParams.get("valueRenderOption"), "UNFORMATTED_VALUE");
    assert.equal(target.searchParams.get("dateTimeRenderOption"), "FORMATTED_STRING");
    return Response.json({ values });
  });
  function token(overrides = {}) {
    return new SignJWT({
      email: env.ALLOWED_EMAILS,
      sub: "user",
      type: "app",
      iss: issuer,
      aud: env.ACCESS_AUD,
      exp: Math.floor(Date.now() / 1000) + 120,
      ...overrides,
    })
      .setProtectedHeader({ alg: "RS256", kid: signingKey.kid })
      .sign(privateKey);
  }
  function request(path, jwt, settings = env) {
    const headers = jwt ? { "Cf-Access-Jwt-Assertion": jwt } : {};
    return worker.fetch(new Request("https://example.org" + path, { headers }), settings);
  }
  const credentials = [
    undefined,
    "invalid",
    await token({ email: "other@example.org" }),
    await token({ aud: "different-app" }),
    await token({ exp: 1 }),
    await token({ iss: "https://other.cloudflareaccess.com" }),
    await token({ type: "org" }),
  ];
  for (const jwt of credentials) {
    for (const path of ["/", "/assets/index.js", "/apple-touch-icon.png", "/api/portfolio"]) {
      const response = await request(path, jwt);
      assert.equal(response.status, 403);
      assert.match(response.headers.get("cache-control"), /no-store/);
    }
  }
  const approved = await token();
  assert.equal((await request("/", approved, {})).status, 403);
  assert.equal(await (await request("/", approved)).text(), "dashboard");
  assert.equal(await (await request("/apple-touch-icon.png", approved)).text(), "dashboard");
  assert.equal((await request("/sample.csv", approved)).status, 404);
  assert.deepEqual(calls, []);
  const response = await request("/api/portfolio?range=Accounts", approved);
  const data = await response.json();
  assert.deepEqual(data, values);
  const snapshot = parseSnapshotRows(data);
  const { rows, cash, monthlyExpenses } = snapshot;
  const estimate = incomeEstimate(snapshot);
  assert.equal(estimate.totals.annual, 1200.4);
  assert.equal(estimate.annuity.today, 20000);
  assert.equal(estimate.dc.today.toFixed(2), "20000.00");
  assert.equal(sum(rows), 10);
  assert.equal(sum(cash), 200);
  assert.deepEqual(cashCoverage(sum(cashForOwner(cash, "Alex")), monthlyExpenses), { full: 1, half: 3 });
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.deepEqual(calls, [
    "https://oauth2.googleapis.com/token",
    "https://sheets.googleapis.com/v4/spreadsheets/fixture/values/Current!A:BP",
  ]);
});
