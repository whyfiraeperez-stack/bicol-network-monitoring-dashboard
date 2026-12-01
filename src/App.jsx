import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SERVICE_TYPES, SLA_HOURS, csvFromGrid, formatDateTime, monthName } from "./analytics.js";

const NAV = [
  ["overview", "Overview", "◫"], ["services", "Service summary", "◈"],
  ["monthly", "Monthly reports", "▥"], ["database", "Database", "▤"],
  ["gnoc", "GNOC update", "⌁"], ["advisory", "Outage advisory", "⚑"], ["settings", "Settings", "⚙"],
];
const TONE = { BB: "coral", OLT: "amber", LCP: "blue", NAP: "mint" };
const MONTHS = Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: monthName(i + 1) }));
const fmt = (v) => new Intl.NumberFormat("en-PH").format(Number(v || 0));
const pct = (v) => v == null ? "—" : `${Number(v).toFixed(Number(v) % 1 ? 1 : 0)}%`;
const phDate = (v) => v && v !== "—" ? formatDateTime(v) : "—";

async function getJson(path, signal) {
  const response = await fetch(path, { cache: "no-store", signal, headers: { accept: "application/json" } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `${path} failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}
function download(headers, rows, filename) {
  const blob = new Blob(["\ufeff", csvFromGrid(headers, rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob); const a = document.createElement("a");
  a.href = url; a.download = filename; a.click(); URL.revokeObjectURL(url);
}
function Chip({ children, tone = "neutral" }) { return <span className={`chip ${tone}`}>{children}</span>; }
function Empty({ title = "No records to display", note = "No matching source records were returned." }) { return <div className="empty"><b>—</b><strong>{title}</strong><span>{note}</span></div>; }
function Heading({ eyebrow, title, note, action }) { return <div className="section-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1>{note && <p>{note}</p>}</div>{action}</div>; }
function Stat({ label, value, note, tone }) { return <article className={`stat-card ${tone}`}><div className="stat-label">{label}<i /></div><strong>{typeof value === "number" ? fmt(value) : value ?? "—"}</strong><div className="stat-note">{note}</div></article>; }
function Table({ columns, rows, emptyTitle, maxHeight = 480 }) {
  if (!rows?.length) return <Empty title={emptyTitle || "No matching records"} />;
  return <div className="table-wrap" style={{ maxHeight }}><table><thead><tr>{columns.map((c) => <th key={c.key} className={c.numeric ? "numeric" : ""}>{c.label}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={row._key || row.ticket || row.id || i}>{columns.map((c) => <td key={c.key} className={c.numeric ? "numeric" : ""}>{c.render ? c.render(row[c.key], row) : String(row[c.key] ?? "—")}</td>)}</tr>)}</tbody></table></div>;
}
function Chart({ months }) {
  if (!months.length) return <Empty title="No monthly activity" note="Ticket totals will appear when valid reporting dates are available." />;
  const peak = Math.max(1, ...months.map((m) => m.total));
  return <div className="chart-area"><div className="chart-axis"><span>{fmt(peak)}</span><span>{fmt(Math.round(peak / 2))}</span><span>0</span></div><div className="chart-bars">
    {months.map((m) => <div className="chart-month" key={m.month} title={`${monthName(m.month)}: ${m.completed} completed, ${m.running} running`}>
      <div className="bar-space"><div className="stacked-bar" style={{ height: `${Math.max(2, m.total / peak * 100)}%` }}><i className="bar-complete" style={{ height: `${m.total ? m.completed / m.total * 100 : 0}%` }} /><i className="bar-running" style={{ height: `${m.total ? m.running / m.total * 100 : 0}%` }} /></div></div><span>{monthName(m.month).slice(0, 3)}</span><b>{fmt(m.total)}</b>
    </div>)}
  </div><div className="legend"><span><i className="legend-complete" />Completed</span><span><i className="legend-running" />Running</span></div></div>;
}
function ServiceCard({ type, source, selected, onSelect }) {
  const item = source?.services?.[type], total = item?.totals;
  const downPct = total?.total ? Math.max(0, Math.min(100, Number(total.down || 0) / Number(total.total) * 100)) : 0;
  return <button className={`service-card ${TONE[type]} ${selected ? "selected" : ""}`} onClick={() => onSelect(type)}>
    <div className="service-top"><span className="service-code">{type}</span><small>{item ? "DAILY REPORT" : "REPORT NOT FOUND"}</small></div>
    <strong>{total ? fmt(total.down) : "—"}</strong><span className="service-caption">DOWN / AFFECTED</span>
    <div className="service-bottom"><span>{fmt(total?.up)} UP</span><span>{fmt(total?.total)} TOTAL</span></div><div className="service-track"><i style={{ width: `${downPct}%` }} /></div>
  </button>;
}
function SlaCard({ item }) {
  return <div className={`sla-card ${TONE[item.type]}`}><div className="sla-top"><strong>{item.type}</strong><span>{item.thresholdHours}H TARGET</span></div>
    <div className="sla-percent">{pct(item.compliance)}</div><div className="sla-label">ON-TIME RESTORATION</div><div className="sla-track"><i style={{ width: `${Math.max(0, Math.min(100, item.compliance || 0))}%` }} /></div>
    <div className="sla-bottom"><span><b>{fmt(item.within)}</b> within</span><span><b>{fmt(item.breached)}</b> breach</span><span><b>{fmt(item.unknown)}</b> unknown</span></div></div>;
}
function overallSla(items = []) { const within = items.reduce((n, x) => n + x.within, 0), breach = items.reduce((n, x) => n + x.breached, 0); return within + breach ? Math.round(within / (within + breach) * 100) : 0; }
function RawSheet({ data, loading }) {
  if (loading && !data) return <div className="panel loading">Reading worksheet from Google Sheets…</div>;
  if (!data) return <div className="panel"><Empty title="Worksheet not loaded" /></div>;
  const columns = data.headers.map((h, i) => ({ key: String(i), label: h || `Column ${i + 1}` }));
  const rows = data.rows.slice(0, 500).map((row, i) => Object.fromEntries([...data.headers.map((_, c) => [String(c), row[c] ?? ""]), ["_key", `${row[0]}-${i}`]]));
  return <section className="panel"><div className="panel-heading"><div><div className="eyebrow">{data.tab}</div><h3>{fmt(data.rowCount)} SOURCE ROWS</h3></div><span className="muted">Synced {new Date(data.syncedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</span></div><Table columns={columns} rows={rows} maxHeight={660} />{data.rowCount > 500 && <div className="table-foot">Showing first 500 of {fmt(data.rowCount)} records.</div>}</section>;
}


function GoogleSignInButton({ clientId, onCredential }) {
  const host = useRef(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    let timer;
    let attempts = 0;
    const mount = () => {
      const identity = window.google?.accounts?.id;
      if (!identity || !host.current) {
        if (active && attempts++ < 40) timer = window.setTimeout(mount, 250);
        return;
      }
      identity.initialize({
        client_id: clientId,
        callback: (response) => {
          if (active && response?.credential) onCredential(response.credential);
        },
        auto_select: false,
        cancel_on_tap_outside: true,
      });
      host.current.replaceChildren();
      identity.renderButton(host.current, {
        type: "standard", theme: "filled_black", size: "large",
        shape: "pill", text: "signin_with", logo_alignment: "left", width: 280,
      });
      setReady(true);
    };
    mount();
    return () => { active = false; if (timer) window.clearTimeout(timer); };
  }, [clientId, onCredential]);
  return <div className="google-signin-slot" ref={host}>
    {!ready && <span className="google-loading">Loading Google sign-in…</span>}
  </div>;
}

function AuthenticationGate({ status, clientId, missing, error, busy, onCredential }) {
  return <div className="auth-screen">
    <section className="auth-card">
      <div className="auth-brand"><div className="brand-icon">B<i /></div><div><b>BICOL<span>MONITOR</span></b><small>NETWORK OPERATIONS</small></div></div>
      <div className="auth-eyebrow">REGIONAL NETWORK OPERATIONS CENTER</div>
      <h1>{status === "loading" ? "Checking secure access" : status === "setup" ? "Sign-in setup required" : "Welcome to Bicol Monitor"}</h1>
      <p className="auth-description">
        {status === "loading"
          ? "Checking dashboard authentication and session status."
          : status === "setup"
            ? "Google sign-in is not configured yet. The dashboard will remain locked until the required Worker settings are added."
            : "Sign in with an authorized Google account to view network tickets, service status, and restoration reports."}
      </p>
      {status === "loading" && <div className="auth-progress"><i /></div>}
      {status === "setup" && <div className="auth-setup">
        <b>Worker configuration still needed</b>
        <span>{(missing || []).join(" · ") || "GOOGLE_OAUTH_CLIENT_ID · ALLOWED_GOOGLE_EMAILS · AUTH_SESSION_SECRET"}</span>
        <small>These settings are added in Cloudflare Worker Settings → Variables and Secrets. Keep AUTH_SESSION_SECRET as a Secret.</small>
      </div>}
      {status !== "loading" && status !== "setup" && <>
        <GoogleSignInButton clientId={clientId} onCredential={onCredential} />
        {busy && <div className="auth-progress"><i /></div>}
        {error && <div className="auth-error">{error}</div>}
      </>}
      <div className="auth-footnote"><span>AUTHORIZED NOC ACCOUNTS ONLY</span><span>GOOGLE SIGN-IN · SERVER-VERIFIED</span></div>
    </section>
  </div>;
}

export default function App() {
  const [page, setPage] = useState("overview"), [analytics, setAnalytics] = useState(null), [syncedAt, setSyncedAt] = useState(null);
  const [connection, setConnection] = useState("connecting"), [error, setError] = useState(""), [lastError, setLastError] = useState("");
  const [authStatus, setAuthStatus] = useState("loading"), [googleClientId, setGoogleClientId] = useState(""), [authMissing, setAuthMissing] = useState([]), [authError, setAuthError] = useState(""), [authBusy, setAuthBusy] = useState(false), [user, setUser] = useState(null);
  const [autoSync, setAutoSync] = useState(true), [clock, setClock] = useState(new Date());
  const [selectedService, setSelectedService] = useState("BB"), [year, setYear] = useState(""), [province, setProvince] = useState("ALL"), [month, setMonth] = useState("ALL");
  const [sheetData, setSheetData] = useState({}), [loadingSheet, setLoadingSheet] = useState(false);
  const [query, setQuery] = useState(""), [statusFilter, setStatusFilter] = useState("ALL"), [typeFilter, setTypeFilter] = useState("ALL"), [provinceFilter, setProvinceFilter] = useState("ALL");
  const [pageNo, setPageNo] = useState(1), [pageSize, setPageSize] = useState(50), [sortIndex, setSortIndex] = useState(0), [sortDir, setSortDir] = useState("desc");
  const busy = useRef(false), controller = useRef(null);

  const refresh = useCallback(async (quiet = false) => {
    if (!user || busy.current || document.visibilityState === "hidden") return;
    busy.current = true; if (!quiet || !analytics) setConnection("syncing");
    controller.current?.abort(); const aborter = new AbortController(); controller.current = aborter;
    try {
      const result = await getJson("/api/overview", aborter.signal);
      setAnalytics(result.analytics); setSyncedAt(result.syncedAt || new Date().toISOString()); setConnection("online"); setError(""); setLastError("");
      setYear((old) => old || String(result.analytics?.years?.[0] || ""));
    } catch (e) {
      if (e.name !== "AbortError") {
        if (e.status === 401) {
          setUser(null); setAnalytics(null); setSheetData({}); setAuthStatus("signed-out");
          setAuthError("Your sign-in session expired. Please sign in again.");
        }
        setConnection("error"); setError(e.message); setLastError(e.message);
      }
    }
    finally { busy.current = false; }
  }, [analytics, user]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const config = await getJson("/api/auth/config");
        if (cancelled) return;
        setGoogleClientId(config.clientId || "");
        setAuthMissing(config.missing || []);
        if (!config.enabled) { setAuthStatus("setup"); return; }
        const session = await getJson("/api/auth/me");
        if (cancelled) return;
        if (session.authenticated) {
          setUser(session.user);
          setAuthStatus("signed-in");
        } else {
          setAuthStatus("signed-out");
        }
      } catch (e) {
        if (!cancelled) { setAuthError(e.message || "Unable to check dashboard sign-in."); setAuthStatus("error"); }
      }
    })();
    return () => { cancelled = true; };
  }, []);
  useEffect(() => { if (authStatus === "signed-in" && user) refresh(); }, [authStatus, user]);
  useEffect(() => {
    if (!autoSync || authStatus !== "signed-in" || !user) return undefined;
    const id = setInterval(() => refresh(true), 30_000);
    const visibility = () => { if (document.visibilityState === "visible") refresh(true); };
    document.addEventListener("visibilitychange", visibility);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", visibility); };
  }, [autoSync, authStatus, user, refresh]);
  useEffect(() => { const id = setInterval(() => setClock(new Date()), 15_000); return () => clearInterval(id); }, []);

  const loadSheet = useCallback(async (key) => {
    const paths = { database: "/api/database", gnoc: "/api/gnoc", advisory: "/api/advisory" };
    if (!user || !paths[key] || sheetData[key]) return;
    setLoadingSheet(true); setError("");
    try { const data = await getJson(paths[key]); setSheetData((old) => ({ ...old, [key]: data })); }
    catch (e) { setError(e.message); } finally { setLoadingSheet(false); }
  }, [sheetData, user]);
  useEffect(() => { if (authStatus === "signed-in" && user && ["database", "gnoc", "advisory"].includes(page)) loadSheet(page); }, [page, loadSheet, authStatus, user]);

  const years = analytics?.years || [], provinces = analytics?.provinces || [];
  const currentYear = year || String(years[0] || "");
  const monthlyRows = useMemo(() => (analytics?.monthly || []).filter((r) => String(r.year) === currentYear && (province === "ALL" || r.province === province) && (month === "ALL" || r.month === Number(month))), [analytics, currentYear, province, month]);
  const monthBuckets = useMemo(() => {
    const map = new Map(Array.from({ length: 12 }, (_, i) => [i + 1, { year: Number(currentYear), month: i + 1, running: 0, completed: 0, total: 0 }]));
    (analytics?.monthly || []).filter((r) => String(r.year) === currentYear && (province === "ALL" || r.province === province)).forEach((r) => {
      const item = map.get(r.month); if (!item) return;
      item.running += r.running; item.completed += r.completed; item.total += r.total;
    });
    return [...map.values()];
  }, [analytics, currentYear, province]);
  const provinceMonthly = useMemo(() => monthlyRows.slice().sort((a, b) => a.province.localeCompare(b.province)), [monthlyRows]);

  const db = sheetData.database, headers = db?.headers || [], rawRows = db?.rows || [];
  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    return rawRows.filter((row) => {
      if (statusFilter !== "ALL" && String(row[1] || "").toUpperCase() !== statusFilter) return false;
      if (typeFilter !== "ALL" && String(row[7] || "").toUpperCase() !== typeFilter) return false;
      if (provinceFilter !== "ALL" && String(row[4] || "").toUpperCase() !== provinceFilter) return false;
      return !q || row.join(" ").toLowerCase().includes(q);
    }).slice().sort((a, b) => String(a[sortIndex] || "").localeCompare(String(b[sortIndex] || ""), undefined, { numeric: true }) * (sortDir === "asc" ? 1 : -1));
  }, [rawRows, query, statusFilter, typeFilter, provinceFilter, sortIndex, sortDir]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const shownRows = filtered.slice((pageNo - 1) * pageSize, pageNo * pageSize);
  useEffect(() => setPageNo(1), [query, statusFilter, typeFilter, provinceFilter, pageSize]);

  const running = analytics?.runningTickets || [], report = analytics?.dailyReport;
  const selectedReport = report?.services?.[selectedService];
  const selectedRunning = running.filter((r) => r.type === selectedService);
  const phTime = clock.toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });
  const statusText = connection === "online" ? "SHEETS CONNECTED" : connection === "error" ? "CONNECTION ISSUE" : "SYNC IN PROGRESS";
  const completeGoogleSignIn = useCallback(async (credential) => {
    setAuthBusy(true); setAuthError("");
    try {
      const response = await fetch("/api/auth/session", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ credential }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Google sign-in was not accepted.");
      setUser(result.user); setAuthStatus("signed-in"); setConnection("connecting"); setAuthError("");
    } catch (e) {
      setAuthError(e.message || "Google sign-in failed.");
    } finally {
      setAuthBusy(false);
    }
  }, []);
  const signOut = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    } finally {
      setUser(null); setAnalytics(null); setSheetData({}); setSyncedAt(null);
      setAuthStatus("signed-out"); setConnection("connecting"); setError(""); setLastError(""); setAuthError("");
    }
  }, []);
  const exportMonthly = () => download(["Year", "Month", "Province", "Running", "Completed", "Total"], monthlyRows.map((r) => [r.year, monthName(r.month), r.province, r.running, r.completed, r.total]), `bicol-monthly-tickets-${currentYear || "all"}.csv`);
  const exportRunning = () => download(["Ticket", "Type", "Ticket Type", "Province", "Municipality", "Barangay", "Impact Type", "Affected Nodes/Links", "OLT Port", "Downtime", "ETR", "Ageing", "SLA Hours", "SLA State"], running.map((r) => [r.ticket, r.type, r.ticketType, r.province, r.municipality, r.barangay, r.impactType, r.affectedNodes, r.oltPort, r.downtime, r.etr, r.ageing, r.slaHours, r.slaState]), "bicol-running-tickets.csv");

  if (authStatus !== "signed-in" || !user) {
    return <AuthenticationGate status={authStatus} clientId={googleClientId} missing={authMissing} error={authError} busy={authBusy} onCredential={completeGoogleSignIn} />;
  }

  return <div className="app-shell">
    <aside className="sidebar"><div className="brand"><div className="brand-icon">B<i /></div><div><b>BICOL<span>MONITOR</span></b><small>NETWORK OPERATIONS</small></div></div>
      <div className="nav-caption">WORKSPACE</div><nav>{NAV.map(([id, label, glyph]) => <button key={id} onClick={() => setPage(id)} className={page === id ? "active" : ""}><span className="nav-glyph">{glyph}</span>{label}{page === id && <i />}</button>)}</nav>
      <div className="sidebar-bottom"><div className={`mini-state ${connection}`}><i />{statusText}</div><small>REGIONAL NOC · BICOL REGION</small><small>OPERATIONS CONSOLE / 01</small></div>
    </aside>
    <div className="main-column"><header className="topbar"><div className="breadcrumb"><span>NETWORK OPERATIONS</span><b>/</b><strong>{NAV.find((x) => x[0] === page)?.[1].toUpperCase()}</strong></div><div className="top-actions"><span className="top-clock">{phTime} <small>PHT</small></span><span className={`status-chip ${connection}`}><i />{statusText}</span><span className="signed-in-email" title={user.email}>{user.email}</span><button className="refresh" onClick={() => refresh()} title="Refresh spreadsheet data">↻</button><button className="sign-out" onClick={signOut}>SIGN OUT</button></div></header>
      <main className="content">
        {error && <div className="error-banner"><b>Spreadsheet synchronization notice</b><span>{error}</span><button onClick={() => refresh()}>RETRY</button></div>}

        {page === "overview" && <>
          <Heading eyebrow="REGIONAL NETWORK CONTROL" title="Operations overview" note="Live ticket status, service availability, and restoration performance across the Bicol region." action={<div className="freshness"><i />{syncedAt ? `UPDATED ${new Date(syncedAt).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit" })}` : "WAITING FOR SOURCE"}</div>} />
          <div className="stats-grid"><Stat label="RUNNING TICKETS" value={analytics?.counts.running} note="DATABASE · ACTIVE RECORDS" tone="running" />{SERVICE_TYPES.map((type) => <Stat key={type} label={`${type} DOWN`} value={analytics ? running.filter((row) => row.type === type).length : "—"} note="DATABASE · RUNNING TICKETS" tone={type.toLowerCase()} />)}</div>
          <div className="summary-strip"><div><span>TOTAL TICKETS</span><b>{fmt(analytics?.counts.total)}</b></div><div><span>COMPLETED TICKETS</span><b className="completed-number">{fmt(analytics?.counts.completed)}</b></div><div><span>SLA COMPLIANCE</span><b className="sla-number">{analytics ? `${overallSla(analytics.sla)}%` : "—"}</b></div><div><span>DATA QUALITY FLAGS</span><b className="quality-number">{fmt(analytics?.dataIssues)}</b></div></div>
          <div className="section-line"><div><span className="eyebrow">NETWORK AVAILABILITY</span><h2>Service status summary</h2></div><button className="text-action" onClick={() => setPage("services")}>OPEN SERVICE DETAILS ↗</button></div>
          <div className="services-grid">{SERVICE_TYPES.map((type) => <ServiceCard key={type} type={type} source={report} selected={selectedService === type} onSelect={(value) => { setSelectedService(value); setPage("services"); }} />)}</div>
          <div className="two-panels incident-panels">{["BB", "OLT"].map((type) => {
            const items = running.filter((row) => row.type === type);
            return <section className="panel" key={type}><div className="panel-heading"><div><span className="eyebrow">DATABASE · RUNNING RECORDS</span><h3>{type} DOWN</h3></div><b className="panel-count">{items.length}</b></div><Table columns={[{ key: "ticket", label: "TICKET NUMBER" }, { key: "location", label: "TYPE / PROVINCE", render: (_, row) => type === "BB" ? row.ticketType : row.province }]} rows={items} /></section>;
          })}</div>
          <div className="two-panels">
            <section className="panel"><div className="panel-heading"><div><span className="eyebrow">TICKET VOLUME</span><h3>Monthly ticket movement</h3></div><button className="text-action" onClick={() => setPage("monthly")}>VIEW REPORT ↗</button></div>
              <div className="controls compact"><label>YEAR<select value={currentYear} onChange={(e) => setYear(e.target.value)}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label><label>PROVINCE<select value={province} onChange={(e) => setProvince(e.target.value)}><option value="ALL">All provinces</option>{provinces.map((p) => <option key={p}>{p}</option>)}</select></label></div><Chart months={monthBuckets} />
            </section>
            <section className="panel"><div className="panel-heading"><div><span className="eyebrow">RESTORATION PERFORMANCE</span><h3>SLA by service type</h3></div><Chip>TARGET HOURS</Chip></div><div className="sla-list">{(analytics?.sla || []).map((item) => <SlaCard key={item.type} item={item} />)}</div></section>
          </div>
          <section className="panel"><div className="panel-heading"><div><span className="eyebrow">ACTIVE INCIDENT QUEUE</span><h3>Running tickets</h3></div><div className="panel-actions"><Chip tone={running.some((r) => r.slaState === "BREACHED") ? "danger" : "success"}>{fmt(running.length)} OPEN</Chip><button className="small-button" onClick={exportRunning}>EXPORT CSV</button><button className="text-action" onClick={() => setPage("database")}>DATABASE ↗</button></div></div>
            <Table columns={[
              { key: "ticket", label: "TICKET NUMBER" }, { key: "type", label: "TYPE", render: (v) => <Chip tone={TONE[v]}>{v}</Chip> },
              { key: "province", label: "PROVINCE" }, { key: "municipality", label: "MUNICIPALITY" }, { key: "affectedNodes", label: "AFFECTED NODES / LINKS" },
              { key: "downtime", label: "DOWNTIME", render: phDate }, { key: "ageing", label: "AGEING" },
              { key: "slaState", label: "SLA STATUS", render: (v) => <Chip tone={v === "BREACHED" ? "danger" : v === "WITHIN SLA" ? "success" : "neutral"}>{v}</Chip> },
            ]} rows={running.slice(0, 12)} />
          </section>
          <div className="source-note"><span>DATA SOURCE · DATABASE + DAILY REPORT</span><span>SYNC CYCLE · 30 SECONDS</span></div>
        </>}

        {page === "services" && <>
          <Heading eyebrow="SERVICE ASSURANCE" title="Network service summary" note={`UP / DOWN / TOTAL counts come from DAILY REPORT${report?.asOf ? ` · ${report.asOf}` : ""}. Ticket history comes from DATABASE.`} action={<Chip>BB · OLT · LCP · NAP</Chip>} />
          <div className="services-grid large">{SERVICE_TYPES.map((type) => <ServiceCard key={type} type={type} source={report} selected={selectedService === type} onSelect={setSelectedService} />)}</div>
          <div className="two-panels service-detail">
            <section className="panel"><div className="panel-heading"><div><span className="eyebrow">SOURCE · DAILY REPORT</span><h3>{selectedService} / {selectedService === "BB" ? "Ticket type breakdown" : "Province breakdown"}</h3></div><Chip tone={TONE[selectedService]}>{selectedReport?.percentLabel || "SUMMARY"}</Chip></div>
              {selectedReport ? <Table columns={[{ key: "label", label: selectedReport.categoryLabel }, { key: "up", label: "UP", numeric: true }, { key: "down", label: "DOWN", numeric: true }, { key: "total", label: "TOTAL", numeric: true }, { key: "percent", label: selectedReport.percentLabel || "RATE", numeric: true }]} rows={[...(selectedReport.rows || []), ...(selectedReport.totals ? [selectedReport.totals] : [])]} /> : <Empty title="Daily report not found" note="Review the DAILY REPORT worksheet's summary matrix." />}
            </section>
            <section className="panel"><div className="panel-heading"><div><span className="eyebrow">SOURCE · DATABASE</span><h3>{selectedService} / Running tickets</h3></div><Chip tone={selectedRunning.some((r) => r.slaState === "BREACHED") ? "danger" : "success"}>{selectedRunning.length} ACTIVE</Chip></div>
              <Table columns={[{ key: "ticket", label: "TICKET" }, { key: "province", label: "PROVINCE" }, { key: "ticketType", label: "TICKET TYPE" }, { key: "ageing", label: "AGEING" }, { key: "slaState", label: "SLA", render: (v) => <Chip tone={v === "BREACHED" ? "danger" : v === "WITHIN SLA" ? "success" : "neutral"}>{v}</Chip> }]} rows={selectedRunning} />
            </section>
          </div>
          {selectedReport?.totals && !selectedReport.totals.reconciles && <div className="source-warning"><b>SOURCE TOTAL CHECK</b><span>{selectedService} totals in DAILY REPORT do not reconcile to UP + DOWN. The dashboard preserves the worksheet values without silently adjusting them.</span></div>}
          <section className="panel"><div className="panel-heading"><div><span className="eyebrow">SOURCE · DAILY REPORT DETAIL</span><h3>{selectedService} / Down-ticket detail</h3></div><Chip>{selectedReport?.details?.length || 0} SOURCE ROWS</Chip></div>
            <Table columns={[
              { key: "group", label: selectedService === "BB" ? "TYPE / GROUP" : "PROVINCE" },
              { key: "ticket", label: "TICKET" },
              { key: "impactType", label: "IMPACT TYPE" },
              { key: "nodesLinks", label: "NODES / LINKS" },
              { key: "oltPort", label: "OLT PORT" },
              { key: "downtime", label: "DOWNTIME", render: phDate },
            ]} rows={selectedReport?.details || []} emptyTitle="No down-ticket details in this service report" />
          </section>
          <section className="panel"><div className="panel-heading"><div><span className="eyebrow">SERVICE RESTORATION TARGETS</span><h3>SLA rules</h3></div></div><div className="targets">{SERVICE_TYPES.map((type) => <div key={type}><Chip tone={TONE[type]}>{type}</Chip><b>{SLA_HOURS[type]} <small>HOURS</small></b><span>Maximum outage duration before SLA breach</span></div>)}</div></section>
        </>}

        {page === "monthly" && <>
          <Heading eyebrow="TICKET TREND ANALYSIS" title="Monthly ticket reports" note="Running tickets are grouped by downtime month. Completed tickets use MONTH COMPLETED and YEAR COMPLETED, falling back to the restoration date." action={<button className="primary-button" onClick={exportMonthly}>DOWNLOAD CSV ↓</button>} />
          <section className="panel"><div className="controls"><label>YEAR<select value={currentYear} onChange={(e) => setYear(e.target.value)}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label><label>PROVINCE<select value={province} onChange={(e) => setProvince(e.target.value)}><option value="ALL">All provinces</option>{provinces.map((p) => <option key={p}>{p}</option>)}</select></label><label>MONTH<select value={month} onChange={(e) => setMonth(e.target.value)}><option value="ALL">All months</option>{MONTHS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></label></div>
            <div className="monthly-totals"><div><span>REPORTING PERIOD</span><b>{month === "ALL" ? `FULL YEAR ${currentYear}` : `${monthName(Number(month)).toUpperCase()} ${currentYear}`}</b></div><div><span>RUNNING</span><b className="running-number">{fmt(monthlyRows.reduce((n, r) => n + r.running, 0))}</b></div><div><span>COMPLETED</span><b className="completed-number">{fmt(monthlyRows.reduce((n, r) => n + r.completed, 0))}</b></div><div><span>TOTAL</span><b>{fmt(monthlyRows.reduce((n, r) => n + r.total, 0))}</b></div></div>
            <Chart months={month === "ALL" ? monthBuckets : monthBuckets.filter((m) => m.month === Number(month))} />
          </section>
          <section className="panel"><div className="panel-heading"><div><span className="eyebrow">PROVINCE DISTRIBUTION</span><h3>{month === "ALL" ? `Year ${currentYear}` : `${monthName(Number(month))} ${currentYear}`} / Running vs completed</h3></div><Chip>{provinceMonthly.length} GROUPS</Chip></div>
            <Table columns={[{ key: "province", label: "PROVINCE" }, { key: "running", label: "RUNNING", numeric: true, render: (v) => <b className="running-number">{fmt(v)}</b> }, { key: "completed", label: "COMPLETED", numeric: true, render: (v) => <b className="completed-number">{fmt(v)}</b> }, { key: "total", label: "TOTAL", numeric: true }]} rows={provinceMonthly} />
          </section>
          <section className="panel"><div className="panel-heading"><div><span className="eyebrow">MONTHLY TIME SERIES</span><h3>Month-by-month detail</h3></div></div><Table columns={[{ key: "month", label: "MONTH", render: (v) => monthName(v) }, { key: "running", label: "RUNNING", numeric: true }, { key: "completed", label: "COMPLETED", numeric: true }, { key: "total", label: "TOTAL", numeric: true }]} rows={monthBuckets} /></section>
        </>}

        {page === "database" && <>
          <Heading eyebrow="SOURCE RECORDS" title="Ticket database" note="The full DATABASE worksheet is shown in source-column order. Search, sort, and filter before exporting." action={<button className="primary-button" disabled={!db} onClick={() => download(headers, filtered, "bicol-network-database.csv")}>EXPORT FILTERED CSV ↓</button>} />
          <section className="panel database-panel"><div className="database-meta"><div><b>{fmt(filtered.length)}</b><span>MATCHING RECORDS</span></div><div><b>{fmt(rawRows.length)}</b><span>SOURCE ROWS</span></div><div><b>{headers.length}</b><span>SOURCE COLUMNS</span></div><div className="muted">{db ? `Loaded ${new Date(db.syncedAt).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila" })}` : "Waiting for source"}</div></div>
            <div className="filters"><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search ticket, municipality, node, RFO…"/><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="ALL">All statuses</option><option>RUNNING</option><option>COMPLETED</option><option>ON HOLD</option></select><select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}><option value="ALL">All service types</option>{SERVICE_TYPES.map((t) => <option key={t}>{t}</option>)}</select><select value={provinceFilter} onChange={(e) => setProvinceFilter(e.target.value)}><option value="ALL">All provinces</option>{provinces.map((p) => <option key={p}>{p}</option>)}</select></div>
            {!db && <div className="loading">Reading DATABASE worksheet…</div>}
            {db && <><div className="database-table"><table><thead><tr>{headers.map((h, i) => <th key={`${h}-${i}`} onClick={() => { setSortDir(sortIndex === i && sortDir === "asc" ? "desc" : "asc"); setSortIndex(i); }} title="Click to sort">{String.fromCharCode(65 + i)} · {h} <small>↕</small></th>)}</tr></thead><tbody>{shownRows.map((row, i) => <tr key={`${row[0]}-${i}`}>{headers.map((h, j) => <td key={`${h}-${j}`} title={String(row[j] ?? "")}>{j === 1 ? <Chip tone={String(row[j]).toUpperCase() === "RUNNING" ? "warning" : String(row[j]).toUpperCase() === "COMPLETED" ? "success" : "neutral"}>{row[j] || "—"}</Chip> : String(row[j] ?? "—")}</td>)}</tr>)}</tbody></table></div>
              <div className="table-pagination"><span>Showing {fmt(filtered.length ? (pageNo - 1) * pageSize + 1 : 0)}–{fmt(Math.min(pageNo * pageSize, filtered.length))} of {fmt(filtered.length)}</span><div><select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}><option value={25}>25 / page</option><option value={50}>50 / page</option><option value={100}>100 / page</option><option value={250}>250 / page</option></select><button disabled={pageNo <= 1} onClick={() => setPageNo((n) => n - 1)}>‹</button><b>{pageNo} / {pages}</b><button disabled={pageNo >= pages} onClick={() => setPageNo((n) => n + 1)}>›</button></div></div>
            </>}
          </section>
        </>}

        {page === "gnoc" && <><Heading eyebrow="GNOC COORDINATION" title="GNOC update register" note="Read-only synchronized view of the GNOC worksheet." action={<button className="primary-button" disabled={!sheetData.gnoc} onClick={() => download(sheetData.gnoc.headers, sheetData.gnoc.rows, "bicol-gnoc-update.csv")}>EXPORT CSV ↓</button>} /><RawSheet data={sheetData.gnoc} loading={loadingSheet} /></>}
        {page === "advisory" && <><Heading eyebrow="FIELD COMMUNICATIONS" title="Outage advisory" note="Synchronized advisory register. This first build is read-only; write-back stays disabled until editable cells and permissions are confirmed." action={<button className="primary-button" disabled={!sheetData.advisory} onClick={() => download(sheetData.advisory.headers, sheetData.advisory.rows, "bicol-outage-advisory.csv")}>EXPORT CSV ↓</button>} /><RawSheet data={sheetData.advisory} loading={loadingSheet} /></>}
        {page === "settings" && <>
          <Heading eyebrow="SYSTEM CONFIGURATION" title="Connection & reporting rules" note="Server-side Google Sheets access and dashboard calculations." />
          <div className="two-panels"><section className="panel"><div className="panel-heading"><h3>SPREADSHEET CONNECTION</h3><Chip tone={connection === "online" ? "success" : connection === "error" ? "danger" : "warning"}>{statusText}</Chip></div>
            <Setting label="Source" value="Google Sheets API · server-side"/><Setting label="Spreadsheet ID" value="Configured on Cloudflare Worker"/><Setting label="Tabs read" value="DATABASE · DAILY REPORT · GNOC · OUTAGE ADVISORY"/><Setting label="Last successful sync" value={syncedAt ? new Date(syncedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" }) : "Not connected"}/><Setting label="Polling" value="30 seconds · pauses in inactive tabs"/><Setting label="Last error" value={lastError || "None"}/><button className="secondary-button" onClick={() => refresh()}>TEST / REFRESH CONNECTION</button>
          </section><section className="panel"><div className="panel-heading"><h3>RESTORATION SLA TARGETS</h3><Chip>ACTIVE</Chip></div>{SERVICE_TYPES.map((t) => <div className="rule" key={t}><Chip tone={TONE[t]}>{t}</Chip><b>{SLA_HOURS[t]} HOURS</b><span>Downtime to restoration / current time</span></div>)}<Setting label="Completed month" value="MONTH COMPLETED + YEAR COMPLETED; restored-date fallback"/><Setting label="Running month" value="DOWNTIME timestamp"/><Setting label="Province list" value="Derived from source ticket records"/></section></div>
          <section className="panel"><div className="panel-heading"><h3>SECURITY & DATA QUALITY</h3></div><p className="settings-copy">Dashboard users sign in with Google. The Worker verifies the Google ID token signature, issuer, audience, expiry, and verified email, then checks the email against <code>ALLOWED_GOOGLE_EMAILS</code>. Session cookies are HttpOnly, Secure, and signed server-side. Google Sheets service-account credentials remain server-side and use read-only spreadsheet scope.</p>
            <Setting label="Authentication" value="Google Identity Services · authorized email allowlist"/>
            <Setting label="Allowed accounts" value="Cloudflare Worker variable: ALLOWED_GOOGLE_EMAILS"/>
            <Setting label="Session lifetime" value="8 hours · signed HttpOnly cookie"/>
            <div className="quality-grid">{Object.entries(analytics?.quality || {}).map(([key, value]) => <div key={key}><b>{fmt(value)}</b><span>{key.replace(/([A-Z])/g, " $1").toUpperCase()}</span></div>)}</div>
          </section>
        </>}
        <footer className="footer"><span>BICOL NETWORK MONITORING <i>·</i> REGIONAL NOC</span><span>{syncedAt ? `SOURCE SYNCED ${new Date(syncedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" })}` : "SOURCE NOT CONNECTED"}</span></footer>
      </main>
    </div>
  </div>;
}
function Setting({ label, value }) { return <div className="setting-row"><span>{label}</span><b>{value}</b></div>; }
