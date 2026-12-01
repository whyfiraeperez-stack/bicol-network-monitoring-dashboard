# Bicol Network Monitoring

A desktop-first network operations dashboard for outage visibility, monthly ticket reporting, service availability summaries, SLA monitoring, and operational registers.

## Architecture

- **Frontend:** React 18 + Vite with a custom dark NOC interface.
- **Backend:** Cloudflare Worker serving static assets and same-origin JSON APIs.
- **User authentication:** Google Identity Services, verified by the Worker using Google's rotating public signing keys.
- **Authorization:** Exact email allowlist in the Worker variable `ALLOWED_GOOGLE_EMAILS`.
- **Session:** Eight-hour signed, HttpOnly, Secure, SameSite=Lax cookie. Signing key stays in a Cloudflare Worker Secret.
- **Data source:** Google Sheets API using a separate server-side service account.
- **Analytics:** `src/analytics.js` normalizes source fields, groups monthly activity by province, calculates SLA status, reads the DAILY REPORT matrix, and surfaces data-quality exceptions.

Google sign-in and Google Sheets access are separate identities. Dashboard users do not receive the spreadsheet service-account credentials. No spreadsheet export or ticket records are committed to this repository.

## Workbook tabs used

- `DATABASE` — ticket history and monthly/SLA calculations.
- `DAILY REPORT` — BB, OLT, LCP and NAP UP/DOWN/TOTAL/province summary matrix.
- `GNOC` (or `GNOC UPDATE`) — GNOC register.
- `OUTAGE ADVISORY` — advisory register.

The current database mapping supports the documented source columns: A ticket, B status, E province, F municipality, G barangay, H type, I ticket type, J affected nodes/links, K OLT port, L downtime, M ETR, N date restored, O RFO, P RFO remarks, Q action taken, R affected clients, S ageing days, T ageing hours, U SLA, V month completed, and X year completed.

## Reporting rules

- Running tickets are assigned to their **downtime month**.
- Completed tickets use **MONTH COMPLETED + YEAR COMPLETED**; when empty or malformed, restoration date is the fallback.
- Province is selected from source data rather than hard-coded.
- BB SLA: **8 hours**.
- OLT SLA: **12 hours**.
- LCP SLA: **24 hours**.
- NAP SLA: **24 hours**.
- Completed elapsed time = `DATE RESTORED - DOWNTIME`.
- Running elapsed time = current time minus `DOWNTIME`.
- Invalid, missing, or negative elapsed periods are marked unknown and surfaced as data-quality exceptions.
- UP/DOWN/TOTAL equipment counts come from `DAILY REPORT`; they are not estimated from the outage-ticket list.

## Google sign-in setup (no Cloudflare Access dependency)

Create a Google OAuth **Web application** client ID. Follow Google's [official setup guide](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid):

1. Open Google Cloud Console → Google Auth Platform → Clients.
2. Create a client with application type **Web application**.
3. Add the exact dashboard origin under **Authorized JavaScript origins**. For the currently used live dashboard, this may be `https://regional-network-monitoring.almasorupdate.workers.dev`; use the exact hostname that operators open in their browser. Do not add a path or trailing slash.
4. Copy the Web client ID. This is a public client identifier, not a client secret.
5. Add authorized NOC Google account email addresses to the Worker allowlist. Only listed accounts can obtain a dashboard session.

For temporary OAuth consent-screen testing, add each NOC user as a test user if the app remains in Testing. For wider rollout, review the Google Auth Platform publishing status and applicable verification requirements.

## Cloudflare Worker configuration

This project does **not** require Cloudflare Zero Trust or Cloudflare Access for its sign-in flow. Configure the following under **Workers & Pages → bicol-network-monitoring → Settings → Variables and Secrets**.

### Plain-text variables

- `GOOGLE_SPREADSHEET_ID` — the spreadsheet ID.
- `GOOGLE_OAUTH_CLIENT_ID` — the Google OAuth Web application client ID.
- `ALLOWED_GOOGLE_EMAILS` — comma-, semicolon-, or whitespace-separated exact account emails, for example `noc1@gmail.com,noc2@gmail.com`.

### Secrets

- `GOOGLE_SERVICE_ACCOUNT_JSON` — complete Google service-account JSON key.
- `AUTH_SESSION_SECRET` — random secret of at least 32 characters, used to sign dashboard sessions.

Generate a session secret locally with:

```bash
openssl rand -base64 48
```

Paste its output directly into the Cloudflare Secret field. Do not commit it, send it in chat, or add it to `.env` files that are committed to GitHub.

Share the spreadsheet with the service-account email as **Viewer** and ensure the Google Sheets API is enabled in its Google Cloud project. The Worker uses the read-only Sheets OAuth scope.

## Authentication behavior

- `GET /api/auth/config` exposes only the public Google Web client ID and whether setup is complete.
- Google Identity Services returns an ID token to the browser after sign-in.
- The Worker verifies Google's token signature using the rotating Google JWKS, then checks issuer, audience, expiry, verified email, and the exact email allowlist.
- The Worker issues an eight-hour HttpOnly, Secure, SameSite=Lax signed session cookie.
- All ticket-data API routes require a valid session and re-check the allowlist.
- `POST /api/auth/logout` expires the session cookie.
- `GET /api/health` reports configuration flags only; it does not return credentials or spreadsheet data.

Do not disable these checks or expose data endpoints without authentication. If a NOC account is removed from `ALLOWED_GOOGLE_EMAILS`, its existing session will no longer authorize data requests.

## Local development

Requirements: Node.js 20+ and npm.

```bash
npm install
npm test
npm run build
```

Run `npm run dev` for the Vite frontend and `npm run dev:worker` for the Worker. Configure the same variables/secrets in the local Wrangler environment before testing sign-in. Add `http://localhost:5173` to Authorized JavaScript origins for local sign-in tests.

## Deployment

This project uses Cloudflare Workers Static Assets (not Pages).

```bash
npm install
npm test
npm run build
npx wrangler deploy
```

After deployment, verify:

1. `/api/health` reports `authenticationConfigured: true`, `spreadsheetConfigured: true`, and `sheetsCredentialsConfigured: true`.
2. `/api/auth/config` reports `enabled: true`.
3. The sign-in page displays Google's sign-in button.
4. An allowlisted Google account can sign in and load `/api/overview`.
5. An account not in the allowlist is rejected with HTTP 403.
6. Signing out expires the session and protected data APIs return HTTP 401.

## API routes

- `GET /api/health` — configuration flags only.
- `GET /api/auth/config` — Google sign-in setup status and public client ID.
- `GET /api/auth/me` — current session status.
- `POST /api/auth/session` — verify Google ID token and issue the signed session cookie.
- `POST /api/auth/logout` — clear the session.
- `GET /api/overview` — analytics based on DATABASE and DAILY REPORT.
- `GET /api/database` — full DATABASE headers and rows.
- `GET /api/gnoc` — GNOC rows.
- `GET /api/advisory` — OUTAGE ADVISORY rows.

The dashboard refreshes the overview every 30 seconds while signed in and the browser tab is visible. Large source tables are fetched on demand. The database view supports search, status/type/province filters, column sorting, paging, and CSV export.

## First-release scope

This release is **read-only**. The Outage Advisory and GNOC sheets are presented for viewing/export; write-back stays disabled until editable cell addresses, ownership, and write permissions are confirmed.

## Tests

```bash
npm test
npm run build
```
