import { currentRange } from "../shared/current.ts";
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from "jose";

import type { SheetRows } from "../shared/types.ts";

interface Bindings {
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  ALLOWED_EMAILS: string;
  GOOGLE_SERVICE_ACCOUNT: string;
  SPREADSHEET_ID: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}
interface ServiceAccount {
  private_key: string;
  private_key_id: string;
  client_email: string;
}

const tokenEndpoint = "https://oauth2.googleapis.com/token";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

let keySet: ReturnType<typeof createRemoteJWKSet>;
let keyIssuer: string;
let googleToken: { key: string; value: string; expires: number } | undefined;

async function authorised(request: Request, env: Bindings) {
  const jwt = request.headers.get("Cf-Access-Jwt-Assertion");
  if (
    !jwt ||
    !env.ACCESS_AUD ||
    !env.ALLOWED_EMAILS ||
    !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_TEAM_DOMAIN)
  )
    return false;

  const issuer = "https://" + env.ACCESS_TEAM_DOMAIN;
  if (issuer !== keyIssuer) {
    keySet = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
    keyIssuer = issuer;
  }
  const { payload } = await jwtVerify(jwt, keySet, {
    algorithms: ["RS256"],
    issuer,
    audience: env.ACCESS_AUD,
    requiredClaims: ["exp", "email", "sub"],
  });
  const allowed = env.ALLOWED_EMAILS.split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return (
    payload.type === "app" &&
    typeof payload.email === "string" &&
    allowed.includes(payload.email.toLowerCase())
  );
}

async function sheetsToken(credentials: ServiceAccount) {
  const now = Math.floor(Date.now() / 1000);
  if (googleToken?.key === credentials.private_key_id && googleToken?.expires > now + 60)
    return googleToken.value;

  const key = await importPKCS8(credentials.private_key, "RS256");
  const assertion = await new SignJWT({
    scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
  })
    .setProtectedHeader({
      alg: "RS256",
      typ: "JWT",
      kid: credentials.private_key_id,
    })
    .setIssuer(credentials.client_email)
    .setAudience(tokenEndpoint)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);

  const response = await fetch(tokenEndpoint, {
    method: "POST",
    redirect: "manual",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok) throw Error("Google authentication failed");
  const token: { access_token: string; expires_in: number } = await response.json();
  if (!token.access_token) throw Error("Missing access token");
  googleToken = {
    key: credentials.private_key_id,
    value: token.access_token,
    expires: now + Number(token.expires_in),
  };
  return googleToken.value;
}

async function portfolio(env: Bindings) {
  const token = await sheetsToken(JSON.parse(env.GOOGLE_SERVICE_ACCOUNT));
  const id = encodeURIComponent(env.SPREADSHEET_ID);
  const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${currentRange}`);
  url.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");
  url.searchParams.set("dateTimeRenderOption", "FORMATTED_STRING");
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + token },
    redirect: "manual",
    cache: "no-store",
  });
  if (!response.ok) throw Error("Unable to read Current");
  const { values }: { values: SheetRows } = await response.json();
  if (!Array.isArray(values)) throw Error("Empty sheet");
  return Response.json(values, { headers });
}

export default {
  async fetch(request: Request, env: Bindings) {
    const denied = () => new Response("Access denied", { status: 403, headers });
    try {
      if (!(await authorised(request, env))) return denied();
    } catch {
      return denied();
    }
    const path = new URL(request.url).pathname;
    if (request.method !== "GET") return new Response(null, { status: 405, headers });
    if (path === "/api/portfolio") {
      if (!env.SPREADSHEET_ID || !env.GOOGLE_SERVICE_ACCOUNT)
        return new Response("Spreadsheet not configured", {
          status: 503,
          headers,
        });
      try {
        return await portfolio(env);
      } catch {
        return new Response("Spreadsheet unavailable", {
          status: 502,
          headers,
        });
      }
    }
    if (
      path !== "/" &&
      path !== "/index.html" &&
      path !== "/apple-touch-icon.png" &&
      !path.startsWith("/assets/")
    )
      return new Response(null, { status: 404, headers });
    const asset = await env.ASSETS.fetch(request);
    const result = new Response(asset.body, asset);
    for (const [key, value] of Object.entries(headers)) result.headers.set(key, value);
    return result;
  },
};
