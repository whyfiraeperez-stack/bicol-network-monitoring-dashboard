const ALIASES = { GNOC: ["GNOC", "GNOC UPDATE"] };
let tokenCache, tokenExpiry = 0, titlesCache, titlesExpiry = 0, cachedSpreadsheet;
let googleKeysCache = null, googleKeysExpiry = 0;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const SESSION_COOKIE = "bicol_noc_session";
const SESSION_SECONDS = 8 * 60 * 60;

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/=/g, "").replaceAll("+", "-").replaceAll("/", "_");
const encodeJson = (value) => b64url(encoder.encode(JSON.stringify(value)));
function decodeBase64Url(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}
function parseAllowlist(value) {
  return String(value || "").split(/[;,\s]+/).map((email) => email.trim().toLowerCase()).filter(Boolean);
}
function authSetup(env) {
  const missing = [];
  if (!env.GOOGLE_OAUTH_CLIENT_ID) missing.push("GOOGLE_OAUTH_CLIENT_ID");
  if (!parseAllowlist(env.ALLOWED_GOOGLE_EMAILS).length) missing.push("ALLOWED_GOOGLE_EMAILS");
  if (!env.AUTH_SESSION_SECRET || String(env.AUTH_SESSION_SECRET).length < 32) missing.push("AUTH_SESSION_SECRET (at least 32 characters)");
  return { enabled: missing.length === 0, missing };
}
function isAllowedEmail(email, env) {
  return parseAllowlist(env.ALLOWED_GOOGLE_EMAILS).includes(String(email || "").trim().toLowerCase());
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
  const response = await fetchRetry("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(signature)}` }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error_description || payload.error || "Google Sheets service-account authentication failed.");
  tokenCache = payload.access_token;
  tokenExpiry = Date.now() + (Number(payload.expires_in) || 3600) * 1000;
  return tokenCache;
}
async function getTitles(env, token) {
  if (cachedSpreadsheet === env.GOOGLE_SPREADSHEET_ID && titlesCache && Date.now() < titlesExpiry) return titlesCache;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SPREADSHEET_ID}?fields=sheets.properties.title`;
  const response = await fetchRetry(url, { headers: { authorization: `Bearer ${token}` } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || "Unable to inspect spreadsheet tabs.");
  titlesCache = (data.sheets || []).map((sheet) => sheet.properties?.title).filter(Boolean);
  cachedSpreadsheet = env.GOOGLE_SPREADSHEET_ID;
  titlesExpiry = Date.now() + 300_000;
  return titlesCache;
}
async function readTab(tab, env, token, titles) {
  const actual = (ALIASES[tab] || [tab]).find((title) => titles.includes(title));
  if (!actual) throw new Error(`Spreadsheet tab not found: ${tab}`);
  const range = `'${actual.replace(/'/g, "''")}'!A:AZ`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SPREADSHEET_ID}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`;
  const response = await fetchRetry(url, { headers: { authorization: `Bearer ${token}` } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `Unable to read ${actual}.`);
  return { tab: actual, values: data.values || [] };
}
const json = (data, status = 200, extraHeaders = {}) => Response.json(data, {
  status,
  headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", ...extraHeaders },
});
function sameOrigin(request) {
  const origin = request.headers.get("origin");
  return Boolean(origin) && origin === new URL(request.url).origin;
}
async function getGoogleJwk(kid, forceRefresh = false) {
  if (!forceRefresh && googleKeysCache && Date.now() < googleKeysExpiry) {
    const cached = googleKeysCache.find((key) => key.kid === kid && key.kty === "RSA");
    if (cached) return cached;
  }
  const response = await fetchRetry("https://www.googleapis.com/oauth2/v3/certs", {}, 2);
  const jwks = await response.json();
  if (!response.ok || !Array.isArray(jwks.keys)) throw new Error("Unable to load Google's sign-in verification keys.");
  googleKeysCache = jwks.keys;
  const maxAge = Number((response.headers.get("cache-control") || "").match(/max-age=(\d+)/i)?.[1] || 3600);
  googleKeysExpiry = Date.now() + Math.max(60, Math.min(maxAge, 86400)) * 1000;
  return googleKeysCache.find((key) => key.kid === kid && key.kty === "RSA") || null;
}
async function verifyGoogleCredential(credential, env) {
  if (!env.GOOGLE_OAUTH_CLIENT_ID) throw new Error("Google sign-in Client ID is not configured.");
  if (typeof credential !== "string" || credential.length > 12000) throw new Error("Google did not return a valid sign-in credential.");
  const parts = credential.split(".");
  if (parts.length !== 3) throw new Error("Google sign-in credential is malformed.");
  const header = JSON.parse(decoder.decode(decodeBase64Url(parts[0])));
  const claims = JSON.parse(decoder.decode(decodeBase64Url(parts[1])));
  if (header.alg !== "RS256" || !header.kid) throw new Error("Unsupported Google sign-in signature.");
  let jwk = await getGoogleJwk(header.kid);
  if (!jwk) jwk = await getGoogleJwk(header.kid, true);
  if (!jwk) throw new Error("Google sign-in key was not found.");
  const publicKey = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, decodeBase64Url(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`));
  if (!valid) throw new Error("Google sign-in signature is invalid.");
  const now = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(env.GOOGLE_OAUTH_CLIENT_ID)) throw new Error("Google sign-in audience does not match this dashboard.");
  if (!["accounts.google.com", "https://accounts.google.com"].includes(claims.iss)) throw new Error("Google sign-in issuer is invalid.");
  if (!Number.isFinite(Number(claims.exp)) || Number(claims.exp) <= now) throw new Error("Google sign-in credential has expired. Please sign in again.");
  if (Number(claims.iat) > now + 120) throw new Error("Google sign-in credential is not yet valid.");
  if (!claims.sub || !claims.email || !(claims.email_verified === true || claims.email_verified === "true")) {
    throw new Error("A verified Google account email is required.");
  }
  if (!isAllowedEmail(claims.email, env)) {
    const error = new Error("This Google account is not on the Bicol NOC access list. Ask the dashboard administrator to add your email.");
    error.status = 403;
    throw error;
  }
  return {
    sub: String(claims.sub),
    email: String(claims.email).trim().toLowerCase(),
    name: String(claims.name || claims.email).slice(0, 120),
    picture: typeof claims.picture === "string" ? claims.picture : "",
  };
}
async function importSessionKey(env) {
  if (!env.AUTH_SESSION_SECRET || String(env.AUTH_SESSION_SECRET).length < 32) throw new Error("AUTH_SESSION_SECRET is not configured (minimum 32 characters).");
  return crypto.subtle.importKey("raw", encoder.encode(env.AUTH_SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function createSession(user, env) {
  const now = Math.floor(Date.now() / 1000);
  const payload = encodeJson({ sub: user.sub, email: user.email, name: user.name, picture: user.picture, iat: now, exp: now + SESSION_SECONDS });
  const signature = await crypto.subtle.sign("HMAC", await importSessionKey(env), encoder.encode(payload));
  return `${payload}.${b64url(signature)}`;
}
function getCookie(request, name) {
  const entry = (request.headers.get("cookie") || "").split(";").map((part) => part.trim()).find((part) => part.startsWith(name + "="));
  return entry ? entry.slice(name.length + 1) : "";
}
async function verifySession(request, env) {
  try {
    const token = getCookie(request, SESSION_COOKIE), parts = token.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const key = await importSessionKey(env);
    const valid = await crypto.subtle.verify("HMAC", key, decodeBase64Url(parts[1]), encoder.encode(parts[0]));
    if (!valid) return null;
    const claims = JSON.parse(decoder.decode(decodeBase64Url(parts[0])));
    const now = Math.floor(Date.now() / 1000);
    if (!claims.sub || !claims.email || !Number.isFinite(Number(claims.exp)) || Number(claims.exp) <= now) return null;
    if (!isAllowedEmail(claims.email, env)) return null;
    return { sub: String(claims.sub), email: String(claims.email), name: String(claims.name || claims.email), picture: String(claims.picture || "") };
  } catch {
    return null;
  }
}
function sessionCookie(value, maxAge = SESSION_SECONDS) {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}
async function handleApi(request, env) {
  const path = new URL(request.url).pathname;

  if (path === "/api/health" && request.method === "GET") {
    const setup = authSetup(env);
    return json({
      ok: true,
      service: "bicol-network-monitoring",
      spreadsheetConfigured: Boolean(env.GOOGLE_SPREADSHEET_ID),
      sheetsCredentialsConfigured: Boolean(env.GOOGLE_SERVICE_ACCOUNT_JSON),
      googleSignInConfigured: Boolean(env.GOOGLE_OAUTH_CLIENT_ID),
      allowedAccountsConfigured: Boolean(parseAllowlist(env.ALLOWED_GOOGLE_EMAILS).length),
      sessionSigningConfigured: Boolean(env.AUTH_SESSION_SECRET && String(env.AUTH_SESSION_SECRET).length >= 32),
      authenticationConfigured: setup.enabled,
      checkedAt: new Date().toISOString(),
    });
  }

  if (path === "/api/auth/config" && request.method === "GET") {
    const setup = authSetup(env);
    return json({ enabled: setup.enabled, clientId: setup.enabled ? env.GOOGLE_OAUTH_CLIENT_ID : "", missing: setup.missing });
  }

  if (path === "/api/auth/me" && request.method === "GET") {
    const setup = authSetup(env);
    if (!setup.enabled) return json({ configured: false, authenticated: false });
    const user = await verifySession(request, env);
    return json({ configured: true, authenticated: Boolean(user), user: user ? { email: user.email, name: user.name, picture: user.picture } : null });
  }

  if (path === "/api/auth/session") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
    if (!sameOrigin(request)) return json({ error: "Sign-in requests must come from this dashboard origin." }, 403);
    const setup = authSetup(env);
    if (!setup.enabled) return json({ error: `Google sign-in is not configured. Missing: ${setup.missing.join(", ")}.` }, 503);
    try {
      const body = await request.json();
      const user = await verifyGoogleCredential(body?.credential, env);
      const session = await createSession(user, env);
      return json({ ok: true, user: { email: user.email, name: user.name, picture: user.picture } }, 200, {
        "set-cookie": sessionCookie(session),
      });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Google sign-in failed." }, Number(error?.status) || 401);
    }
  }

  if (path === "/api/auth/logout") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
    if (!sameOrigin(request)) return json({ error: "Sign-out requests must come from this dashboard origin." }, 403);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
  }

  if (!path.startsWith("/api/")) return json({ error: "API route not found." }, 404);
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405, { allow: "GET" });

  const setup = authSetup(env);
  if (!setup.enabled) return json({ error: `Dashboard data is locked. Configure Google sign-in, the allowed NOC email list, and the session secret. Missing: ${setup.missing.join(", ")}.` }, 503);
  const user = await verifySession(request, env);
  if (!user) return json({ error: "Please sign in with an authorized Google account to view dashboard data." }, 401);
  if (!env.GOOGLE_SPREADSHEET_ID) return json({ error: "GOOGLE_SPREADSHEET_ID is not configured." }, 503);

  try {
    const token = await getToken(env), titles = await getTitles(env, token);
    if (path === "/api/overview") {
      const [database, daily] = await Promise.all([readTab("DATABASE", env, token, titles), readTab("DAILY REPORT", env, token, titles)]);
      const { buildDashboardAnalytics } = await import("./analytics.js");
      return json({
        syncedAt: new Date().toISOString(),
        viewer: { email: user.email, name: user.name },
        analytics: buildDashboardAnalytics(database.values, daily.values, new Date()),
        tabs: { database: database.tab, dailyReport: daily.tab },
      });
    }
    const requested = ({ "/api/database": "DATABASE", "/api/gnoc": "GNOC", "/api/advisory": "OUTAGE ADVISORY" })[path];
    if (!requested) return json({ error: "API route not found." }, 404);
    const data = await readTab(requested, env, token, titles), headers = data.values[0] || [];
    const rows = data.values.slice(1).filter((row) => row.some((cell) => String(cell ?? "").trim() !== ""));
    return json({ syncedAt: new Date().toISOString(), tab: data.tab, headers, rows, rowCount: rows.length });
  } catch (error) {
    console.error(JSON.stringify({ event: "sheet_read_failed", path, email: user.email, message: error instanceof Error ? error.message : String(error) }));
    return json({ error: error instanceof Error ? error.message : "Unable to read Google Sheets." }, 502);
  }
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    return url.pathname.startsWith("/api/") ? handleApi(request, env) : env.ASSETS.fetch(request);
  },
};
