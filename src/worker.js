const ALIASES = { GNOC: ["GNOC", "GNOC UPDATE"] };
let tokenCache, tokenExpiry = 0, titlesCache, titlesExpiry = 0, cachedSpreadsheet;
let accessKeysCache = null, accessKeysExpiry = 0;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g, "").replaceAll("+", "-").replaceAll("/", "_");
const encodeJson = (value) => b64url(encoder.encode(JSON.stringify(value)));
function decodeBase64Url(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}
async function fetchRetry(url, options = {}, attempts = 3) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetch(url, options);
      if (![429, 500, 502, 503, 504].includes(response.status) || attempt === attempts - 1) return response;
      const retry = Number(response.headers.get("retry-after"));
      await new Promise((resolve) => setTimeout(resolve, retry > 0 ? Math.min(retry * 1000, 5000) : 250 * (2 ** attempt)));
    } catch (error) {
      lastError = error;
      if (attempt === attempts - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * (2 ** attempt)));
    }
  }
  throw lastError || new Error("Upstream request failed.");
}
function pemBytes(pem) {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----/g, "").replace(/-----END PRIVATE KEY-----/g, "").replace(/\s/g, "");
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}
async function getToken(env) {
  if (tokenCache && Date.now() < tokenExpiry - 60_000) return tokenCache;
  if (!env.GOOGLE_SERVICE_ACCOUNT_JSON) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not configured on this Worker.");
  const service = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON), now = Math.floor(Date.now() / 1000);
  const unsigned = `${encodeJson({ alg: "RS256", typ: "JWT" })}.${encodeJson({ iss: service.client_email, scope: "https://www.googleapis.com/auth/spreadsheets.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const key = await crypto.subtle.importKey("pkcs8", pemBytes(service.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(unsigned));
  const response = await fetchRetry("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(signature)}` }) });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error_description || payload.error || "Google authentication failed.");
  tokenCache = payload.access_token; tokenExpiry = Date.now() + (Number(payload.expires_in) || 3600) * 1000;
  return tokenCache;
}
async function getTitles(env, token) {
  if (cachedSpreadsheet === env.GOOGLE_SPREADSHEET_ID && titlesCache && Date.now() < titlesExpiry) return titlesCache;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SPREADSHEET_ID}?fields=sheets.properties.title`;
  const response = await fetchRetry(url, { headers: { authorization: `Bearer ${token}` } });
  const data = await response.json(); if (!response.ok) throw new Error(data.error?.message || "Unable to inspect spreadsheet tabs.");
  titlesCache = (data.sheets || []).map((s) => s.properties?.title).filter(Boolean); cachedSpreadsheet = env.GOOGLE_SPREADSHEET_ID; titlesExpiry = Date.now() + 300_000;
  return titlesCache;
}
async function readTab(tab, env, token, titles) {
  const actual = (ALIASES[tab] || [tab]).find((title) => titles.includes(title));
  if (!actual) throw new Error(`Spreadsheet tab not found: ${tab}`);
  const range = `'${actual.replace(/'/g, "''")}'!A:AZ`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SPREADSHEET_ID}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`;
  const response = await fetchRetry(url, { headers: { authorization: `Bearer ${token}` } });
  const data = await response.json(); if (!response.ok) throw new Error(data.error?.message || `Unable to read ${actual}.`);
  return { tab: actual, values: data.values || [] };
}
const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });

async function verifyCloudflareAccess(request, env) {
  const teamDomain = String(env.CF_ACCESS_TEAM_DOMAIN || "").trim().replace(/^https?:\/\//i, "").replace(/\/$/, "");
  const audience = String(env.CF_ACCESS_AUD || "").trim();
  if (!teamDomain || !audience) return { ok: false, status: 503, error: "Dashboard data is locked. Configure Cloudflare Access team domain and application AUD before enabling spreadsheet access." };
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) return { ok: false, status: 401, error: "Sign in through the Cloudflare Access-protected dashboard to view ticket data." };
  try {
    const parts = token.split(".");
    if (parts.length !== 3) throw new Error("Malformed Access token.");
    const header = JSON.parse(decoder.decode(decodeBase64Url(parts[0])));
    const claims = JSON.parse(decoder.decode(decodeBase64Url(parts[1])));
    if (header.alg !== "RS256" || !header.kid) throw new Error("Unsupported Access token signature.");
    if (claims.iss !== `https://${teamDomain}` && claims.iss !== `https://${teamDomain}/`) throw new Error("Access token issuer mismatch.");
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(audience)) throw new Error("Access token audience mismatch.");
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(claims.exp) || claims.exp <= now || (claims.nbf && claims.nbf > now + 60)) throw new Error("Access token is expired or not yet valid.");
    if (!accessKeysCache || Date.now() > accessKeysExpiry) {
      const response = await fetchRetry(`https://${teamDomain}/cdn-cgi/access/certs`, {}, 2);
      const jwks = await response.json();
      if (!response.ok || !Array.isArray(jwks.keys)) throw new Error("Unable to load Cloudflare Access signing keys.");
      accessKeysCache = jwks.keys;
      accessKeysExpiry = Date.now() + 5 * 60_000;
    }
    const jwk = accessKeysCache.find((key) => key.kid === header.kid && key.kty === "RSA");
    if (!jwk) { accessKeysCache = null; throw new Error("Access signing key was not found."); }
    const publicKey = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, decodeBase64Url(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`));
    if (!valid) throw new Error("Access token signature is invalid.");
    return { ok: true };
  } catch (error) {
    return { ok: false, status: 401, error: error instanceof Error ? error.message : "Cloudflare Access verification failed." };
  }
}
async function handleApi(request, env) {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  const path = new URL(request.url).pathname;
  if (path === "/api/health") return json({ ok: true, service: "bicol-network-monitoring", spreadsheetConfigured: Boolean(env.GOOGLE_SPREADSHEET_ID), credentialsConfigured: Boolean(env.GOOGLE_SERVICE_ACCOUNT_JSON), accessConfigured: Boolean(env.CF_ACCESS_TEAM_DOMAIN && env.CF_ACCESS_AUD), checkedAt: new Date().toISOString() });
  if (!env.GOOGLE_SPREADSHEET_ID) return json({ error: "GOOGLE_SPREADSHEET_ID is not configured." }, 503);
  const access = await verifyCloudflareAccess(request, env);
  if (!access.ok) return json({ error: access.error }, access.status);
  try {
    const token = await getToken(env), titles = await getTitles(env, token);
    if (path === "/api/overview") {
      const [database, daily] = await Promise.all([readTab("DATABASE", env, token, titles), readTab("DAILY REPORT", env, token, titles)]);
      const { buildDashboardAnalytics } = await import("./lib/analytics.js");
      return json({ syncedAt: new Date().toISOString(), analytics: buildDashboardAnalytics(database.values, daily.values, new Date()), tabs: { database: database.tab, dailyReport: daily.tab } });
    }
    const requested = ({ "/api/database": "DATABASE", "/api/gnoc": "GNOC", "/api/advisory": "OUTAGE ADVISORY" })[path];
    if (!requested) return json({ error: "API route not found." }, 404);
    const data = await readTab(requested, env, token, titles), headers = data.values[0] || [];
    const rows = data.values.slice(1).filter((row) => row.some((cell) => String(cell ?? "").trim() !== ""));
    return json({ syncedAt: new Date().toISOString(), tab: data.tab, headers, rows, rowCount: rows.length });
  } catch (error) {
    console.error(JSON.stringify({ event: "sheet_read_failed", path, message: error instanceof Error ? error.message : String(error) }));
    return json({ error: error instanceof Error ? error.message : "Unable to read Google Sheets." }, 502);
  }
}
export default { async fetch(request, env) { const url = new URL(request.url); return url.pathname.startsWith("/api/") ? handleApi(request, env) : env.ASSETS.fetch(request); } };
