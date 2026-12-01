# Bicol Network Monitoring

A desktop-first network operations dashboard for regional outage visibility, monthly ticket reporting, service availability summaries, SLA monitoring, and operational registers.

## Architecture

- **Frontend:** React 18 + Vite, custom dark NOC interface.
- **Backend:** Cloudflare Worker serving static assets and same-origin JSON APIs.
- **Data source:** Google Sheets API using a server-side service account.
- **Analytics:** `src/analytics.js` normalizes source fields, groups monthly activity by province, calculates SLA status, reads the DAILY REPORT matrix, and surfaces data-quality exceptions.

Google credentials never enter the browser bundle. The Worker uses the read-only Sheets OAuth scope. No spreadsheet export or source records are committed to this repository.

## Workbook tabs used

- `DATABASE` — ticket history and the monthly/SLA calculations.
- `DAILY REPORT` — BB, OLT, LCP and NAP UP/DOWN/TOTAL/province summary matrix.
- `GNOC` (or `GNOC UPDATE`) — GNOC register.
- `OUTAGE ADVISORY` — advisory register.

The database is read dynamically by header names where possible. Source column positions in the current operating guide are also used by the full database page (A: ticket, B: status, E: province, H: type). Legacy source labels such as `TYPE/PROVINCE` are supported. Database display preserves the source header order.

## Reporting rules

- Running tickets are assigned to their **downtime month**.
- Completed tickets use **MONTH COMPLETED + YEAR COMPLETED**; when these fields are empty or malformed, the restoration date is used as the fallback.
- Province is selected from source data. No fixed three-province assumption is used; the current cached historical export contains Albay, Camarines Norte, Camarines Sur, Masbate and Sorsogon.
- BB SLA: **8 hours**.
- OLT SLA: **12 hours**.
- LCP SLA: **24 hours**.
- NAP SLA: **24 hours**.
- Completed ticket elapsed time = `DATE RESTORED - DOWNTIME`.
- Running ticket elapsed time = current time minus `DOWNTIME`.
- Invalid, missing, or negative elapsed periods are marked **unknown** and reported as data-quality exceptions rather than counted as compliant.
- UP/DOWN/TOTAL equipment counts are read from `DAILY REPORT`. They are not estimated from the outage-ticket list.

## Local development

Requirements: Node.js 20+ and npm.

```bash
npm install
npm test
npm run build
```

For Vite frontend development, run `npm run dev`. Its `/api` proxy expects a Worker dev server at `127.0.0.1:8787`; run `npm run dev:worker` in a second terminal after building `dist`. Local data API access remains protected by the same Cloudflare Access verification, so use the protected deployed hostname for live data validation. No fake ticket data is bundled.

## Cloudflare Worker deployment

This project uses Cloudflare Workers Static Assets (not Pages).

1. Confirm the Google Sheets API is enabled in the Google Cloud project.
2. Share the workbook with the service account email as **Viewer**.
3. Set the Worker variable `GOOGLE_SPREADSHEET_ID` to the workbook ID.
4. Enable Cloudflare Access on the Worker's `workers.dev` hostname (or protect the custom hostname with a Cloudflare Access self-hosted application). In Cloudflare, go to **Workers & Pages > bicol-network-monitoring > Settings > Domains & Routes** and select **Enable Cloudflare Access** beside the `workers.dev` route. Use **Manage Cloudflare Access** to configure the NOC users who are allowed in. See the [Cloudflare Workers Access instructions](https://developers.cloudflare.com/changelog/post/2025-10-03-one-click-access-for-workers/).

   Copy the Cloudflare Zero Trust team domain (for example, `your-team.cloudflareaccess.com`, hostname only) and the application's **Application Audience (AUD) Tag** from **Zero Trust > Access controls > Applications > your application > Edit > Additional settings**. The AUD is unique to that Access application; do not generate or guess it. Set both as non-secret Worker variables:
   - `CF_ACCESS_TEAM_DOMAIN` — team domain hostname, without `https://`.
   - `CF_ACCESS_AUD` — exact Application Audience (AUD) Tag.

   Configure them under **Workers & Pages > bicol-network-monitoring > Settings > Variables and Secrets**. The Worker validates the `Cf-Access-Jwt-Assertion` signature, issuer, audience and expiry on data endpoints. `/api/health` only reports whether the settings are present.
5. Set the Worker secret without committing the key:

   ```bash
   npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_JSON
   ```

   Paste the complete JSON key when prompted.
6. Build and deploy:

   ```bash
   npm install
   npm run build
   npx wrangler deploy
   ```
7. Verify `/api/health` reports `ok: true` and `accessConfigured: true`. Sign in through Cloudflare Access before testing `/api/overview` and confirm it returns live analytics. Data APIs return 401/503 when Access is absent or not configured.

The known workbook ID used by the existing Bicol NOC installation is configured in `wrangler.toml`. Replace it there if the new workbook has a different ID. The `.env.example` is documentation only; secrets belong in Cloudflare. Do not expose this dashboard on an unrestricted public hostname because ticket details include operational network and location information.

## API routes

- `GET /api/health` — Worker and workbook connection details (never returns credentials).
- `GET /api/overview` — analytics based on DATABASE and DAILY REPORT.
- `GET /api/database` — full DATABASE header/rows.
- `GET /api/gnoc` — GNOC rows.
- `GET /api/advisory` — OUTAGE ADVISORY rows.

The dashboard refreshes the overview every 30 seconds while the browser tab is visible. Large source tables are fetched on demand when their pages are opened. The database view supports search, status/type/province filters, column sorting, paging, and CSV export.

## First-release scope

This release is **read-only**. The Outage Advisory and GNOC sheets are presented for viewing/export; no write-back is enabled because editable cell addresses, ownership, and write permissions must be confirmed before any change is made to operational records.

## Create the new GitHub repository

The intended repository name is `bicol-network-monitoring-dashboard`. After extracting this source package and signing in with GitHub CLI (`gh auth login`), run:

```bash
git init -b main
git add .
git commit -m "Initial Bicol Network Monitoring dashboard"
gh repo create bicol-network-monitoring-dashboard --private --source=. --remote=origin --push
```

It is private by default because ticket records contain operational network details. The project does not include the 8 MB historical spreadsheet export or any service-account credential.

## Tests

```bash
npm test
npm run build
```
