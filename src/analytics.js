export const SERVICE_TYPES = ["BB", "OLT", "LCP", "NAP"];

export const SLA_HOURS = Object.freeze({
  BB: 8,
  OLT: 12,
  LCP: 24,
  NAP: 24,
});

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const PROVINCES = [
  "ALBAY", "CAMARINES NORTE", "CAMARINES SUR", "CATANDUANES", "MASBATE", "SORSOGON",
];

const FIELD_ALIASES = {
  ticket: ["TICKET", "TICKET NUMBER", "TICKET NO", "TICKET ID", "ID"],
  status: ["STATUS", "TICKET STATUS"],
  impactType: ["IMPACT TYPE", "IMPACT"],
  subject: ["SUBJECT", "DESCRIPTION"],
  province: ["PROVINCE", "TYPE/PROVINCE", "TYPE / PROVINCE", "AREA", "REGION"],
  municipality: ["MUNICIPALITY", "CITY/MUNICIPALITY", "CITY"],
  barangay: ["BARANGAY", "VILLAGE"],
  type: ["TYPE", "SERVICE TYPE", "NETWORK TYPE", "OUTAGE TYPE"],
  ticketType: ["TICKET TYPE", "TICKET CLASS", "BACKBONE TYPE", "BB TYPE"],
  affectedNodes: ["AFFECTED NODES/LINKS", "AFFECTED NODES", "NODES/LINKS", "NODES / LINKS"],
  oltPort: ["OLT PORT", "OLT PORTS", "PON PORT"],
  downtime: ["DOWNTIME", "DOWN TIME", "DATE DOWN", "START TIME"],
  etr: ["ETR", "ESTIMATED TIME OF RESTORATION"],
  restored: ["DATE RESTORED", "DATE RESTORE", "RESTORED DATE", "UPTIME", "DATE UP"],
  rfo: ["RFO", "ROOT CAUSE"],
  rfoRemarks: ["RFO REMARKS", "REMARKS", "ROOT CAUSE REMARKS"],
  actionTaken: ["ACTION TAKEN", "RESTORATION ACTION"],
  affectedClients: ["AFFECTED CLIENTS", "CLIENTS AFFECTED", "AFFECTED SUBSCRIBERS"],
  ageingDays: ["AGEING DAYS", "AGING DAYS"],
  ageingHours: ["AGEING HOURS", "AGING HOURS"],
  sla: ["SLA", "SLA STATUS"],
  completedMonth: ["MONTH COMPLETED", "COMPLETED MONTH"],
  completedYear: ["YEAR COMPLETED", "COMPLETED YEAR"],
};

const normalizeHeader = (value) => String(value ?? "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
const text = (value) => String(value ?? "").trim();
const number = (value) => {
  const clean = String(value ?? "").trim().replace(/,/g, "").replace(/%/g, "");
  if (!clean) return null;
  const parsed = Number(clean);
  return Number.isFinite(parsed) ? parsed : null;
};

function buildHeaderMap(headers = []) {
  const normalized = headers.map(normalizeHeader);
  const map = {};
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    for (const alias of aliases) {
      const index = normalized.indexOf(normalizeHeader(alias));
      if (index >= 0) {
        map[field] = index;
        break;
      }
    }
  }
  return map;
}

function getCell(row, index) {
  if (index === undefined || index === null) return "";
  return text(Array.isArray(row) ? row[index] : "");
}

function validPHDate(date) {
  if (!date || Number.isNaN(date.getTime())) return false;
  const local = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return local.getUTCFullYear() >= 2000 && local.getUTCFullYear() <= 2100;
}

function parsePHDate(value) {
  const raw = text(value);
  if (!raw) return null;

  // Google Sheets may return either US-formatted local dates or ISO timestamps.
  // Unzoned sheet date/times are interpreted as Philippine Standard Time (+08:00).
  let match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (match) {
    const [, month, day, year, hourRaw, minute, secondRaw, ampm] = match;
    let hour = Number(hourRaw);
    if (ampm) hour = (hour % 12) + (ampm.toUpperCase() === "PM" ? 12 : 0);
    const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${minute}:${String(secondRaw || "00").padStart(2, "0")}+08:00`;
    const parsed = new Date(iso);
    return validPHDate(parsed) ? parsed : null;
  }

  match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?(Z|[+-]\d{2}:?\d{2})?$/i);
  if (match) {
    const [, year, month, day, hour = "00", minute = "00", second = "00", zone] = match;
    let suffix = "+08:00";
    if (zone) suffix = zone === "Z" ? "Z" : zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
    const parsed = new Date(`${year}-${month}-${day}T${String(hour).padStart(2, "0")}:${minute}:${String(second).padStart(2, "0")}${suffix}`);
    return validPHDate(parsed) ? parsed : null;
  }

  // Last-resort parsing supports recognizable values such as "14 Nov 2026 12:43 PM".
  const fallback = new Date(raw);
  return validPHDate(fallback) ? fallback : null;
}

function parseMonth(value) {
  const raw = text(value).toLowerCase();
  if (!raw) return null;
  const named = MONTHS.findIndex((month) => month.toLowerCase() === raw);
  if (named >= 0) return named + 1;
  const numeric = Number(raw);
  return Number.isInteger(numeric) && numeric >= 1 && numeric <= 12 ? numeric : null;
}

function monthYearFromFields(monthValue, yearValue) {
  const month = parseMonth(monthValue);
  const yearMatch = text(yearValue).match(/^(20|21)\d{2}$/);
  if (!month || !yearMatch) return null;
  return { year: Number(yearMatch[0]), month };
}

function classifyStatus(value) {
  const raw = text(value).toUpperCase().replace(/\s+/g, " ");
  if (["RUNNING", "OPEN", "PENDING", "ONGOING", "IN PROGRESS", "ACTIVE"].includes(raw)) return "RUNNING";
  if (["COMPLETED", "RESTORED", "CLOSED", "RESOLVED"].includes(raw)) return "COMPLETED";
  if (["ON HOLD", "HOLD"].includes(raw)) return "ON HOLD";
  return raw || "UNSPECIFIED";
}

function inferTicketType(rawTicketType, provinceField, subject, serviceType) {
  const explicit = text(rawTicketType);
  if (explicit) return explicit.toUpperCase();
  const legacy = text(provinceField).toUpperCase();
  if (serviceType === "BB" && /^(IPBB|TXBB|NBB|SLZ\s*RBB|RBB|METRO)$/.test(legacy)) return legacy.replace(/\s+/g, " ");
  const source = `${subject} ${legacy}`.toUpperCase();
  const match = source.match(/SLZ\s*RBB|IPBB|TXBB|NBB|METRO|\bRBB\b/);
  return match ? match[0].replace(/\s+/g, " ") : "";
}

function inferProvince(rawProvince, subject, serviceType) {
  const raw = text(rawProvince).toUpperCase();
  const bbClasses = /^(IPBB|TXBB|NBB|SLZ\s*RBB|RBB|METRO)$/;
  const upperSubject = text(subject).toUpperCase();
  const matches = PROVINCES.filter((province) => upperSubject.includes(province));
  const isTicketClass = bbClasses.test(raw) && (serviceType === "BB" || matches.length > 0 || /IPBB|TXBB|NBB|SLZ\s*RBB|\bRBB\b|METRO DWDM/.test(upperSubject));
  if (raw && !isTicketClass) return raw;
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) return "MULTI-PROVINCE";
  return "BICOL REGION";
}

function recordFromRow(row, index, headerMap) {
  const field = (name) => getCell(row, headerMap[name]);
  const type = field("type").toUpperCase();
  const status = classifyStatus(field("status"));
  const subject = field("subject");
  const provinceRaw = field("province");
  const ticket = field("ticket");
  const downtime = field("downtime");
  const restored = field("restored");
  const startedAt = parsePHDate(downtime);
  const restoredAt = parsePHDate(restored);
  const completedFields = monthYearFromFields(field("completedMonth"), field("completedYear"));
  let reportingPeriod = null;
  if (status === "COMPLETED") {
    reportingPeriod = completedFields || periodFromDate(restoredAt) || periodFromDate(startedAt);
  } else {
    reportingPeriod = periodFromDate(startedAt);
  }

  return {
    rowIndex: index,
    ticket,
    status,
    originalStatus: field("status"),
    impactType: field("impactType"),
    subject,
    province: inferProvince(provinceRaw, subject, type),
    municipality: field("municipality"),
    barangay: field("barangay"),
    type,
    ticketType: inferTicketType(field("ticketType"), provinceRaw, subject, type),
    affectedNodes: field("affectedNodes"),
    oltPort: field("oltPort"),
    downtime,
    etr: field("etr"),
    restored,
    rfo: field("rfo"),
    rfoRemarks: field("rfoRemarks"),
    actionTaken: field("actionTaken"),
    affectedClients: field("affectedClients"),
    sourceAgeingDays: field("ageingDays"),
    sourceAgeingHours: field("ageingHours"),
    sourceSla: field("sla"),
    startedAt,
    restoredAt,
    reportingPeriod,
  };
}

function periodFromDate(date) {
  if (!date || Number.isNaN(date.getTime())) return null;
  // Group source timestamps by Philippine local calendar month regardless of
  // the runtime timezone used by Cloudflare Workers or the browser.
  const phDate = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return { year: phDate.getUTCFullYear(), month: phDate.getUTCMonth() + 1 };
}

function formatDuration(hours) {
  if (!Number.isFinite(hours) || hours < 0) return "N/A";
  const minutes = Math.floor(hours * 60);
  const days = Math.floor(minutes / 1440);
  const remaining = minutes % 1440;
  const wholeHours = Math.floor(remaining / 60);
  const mins = remaining % 60;
  return `${days}d ${wholeHours}h ${mins}m`;
}

function parseDailyReport(grid = []) {
  if (!Array.isArray(grid) || !grid.length) return { available: false, asOf: "", services: {} };
  const normalizedGrid = grid.map((row) => Array.isArray(row) ? row.map((value) => text(value)) : []);
  let titleRow = -1;
  let headingRow = -1;
  let serviceColumns = {};

  for (let rowIndex = 0; rowIndex < normalizedGrid.length; rowIndex++) {
    const row = normalizedGrid[rowIndex].map((value) => value.toUpperCase());
    const found = {};
    for (let column = 0; column < row.length; column++) {
      if (SERVICE_TYPES.includes(row[column])) found[row[column]] = column;
    }
    if (SERVICE_TYPES.every((service) => found[service] !== undefined)) {
      const candidateHeader = normalizedGrid[rowIndex + 1] || [];
      const hasMetrics = candidateHeader.some((value) => value.toUpperCase() === "UP") && candidateHeader.some((value) => value.toUpperCase() === "DOWN");
      if (hasMetrics) {
        titleRow = rowIndex;
        headingRow = rowIndex + 1;
        serviceColumns = found;
        break;
      }
    }
  }

  const asOfText = normalizedGrid.flat().find((value) => /NETWORK FAULT SUMMARY REPORT AS OF/i.test(value)) || "";
  const explicitAsOf = asOfText.replace(/^.*?AS OF\s*/i, "").trim();
  const asOf = explicitAsOf || [normalizedGrid[1]?.[0], normalizedGrid[2]?.[0]].map(text).filter(Boolean).join(" ");
  if (titleRow < 0) return { available: false, asOf, services: {} };

  const header = normalizedGrid[headingRow] || [];
  const findMetric = (metric, startAt) => header.findIndex((value, index) => index >= startAt && value.toUpperCase().trim() === metric);
  const services = {};

  for (const service of SERVICE_TYPES) {
    const labelColumn = serviceColumns[service];
    const upColumn = findMetric("UP", labelColumn + 1);
    const downColumn = findMetric("DOWN", labelColumn + 1);
    const totalColumn = findMetric("TOTAL", labelColumn + 1);
    const percentColumn = header.findIndex((value, index) => index > labelColumn && /%\s*(RESTORED|DOWN)/i.test(value));
    if (upColumn < 0 || downColumn < 0 || totalColumn < 0 || percentColumn < 0) continue;

    const rows = [];
    let totals = null;
    for (let r = headingRow + 1; r < normalizedGrid.length; r++) {
      const row = normalizedGrid[r] || [];
      const label = getCell(row, labelColumn);
      const up = number(row[upColumn]);
      const down = number(row[downColumn]);
      const total = number(row[totalColumn]);
      const percent = text(row[percentColumn]);
      if (label.toUpperCase() === "TOTAL") {
        totals = { label: "TOTAL", up, down, total, percent };
        break;
      }
      if (!label) {
        if (rows.length) break;
        continue;
      }
      if (up === null && down === null && total === null && !percent) continue;
      rows.push({ label, up, down, total, percent });
    }

    services[service] = {
      service,
      categoryLabel: service === "BB" ? "TICKET TYPE" : "PROVINCE",
      percentLabel: header[percentColumn] || "%",
      rows,
      totals: totals ? { ...totals, reconciles: Number(totals.up || 0) + Number(totals.down || 0) === Number(totals.total || 0) } : null,
      details: [],
    };
  }

  // The lower report section has a separate, multi-row header for down-ticket
  // details. Find each service's Ticket column rather than relying on fixed
  // spreadsheet coordinates, then retain the source's group label verbatim.
  let detailHeaderRow = -1;
  let detailColumns = {};
  for (let r = headingRow + 1; r < normalizedGrid.length; r++) {
    const candidate = (normalizedGrid[r] || []).map((value) => value.toUpperCase().trim());
    const columns = {};
    for (const service of SERVICE_TYPES) {
      const start = serviceColumns[service];
      const nextService = SERVICE_TYPES.map((name) => serviceColumns[name]).filter((index) => index > start).sort((a, b) => a - b)[0];
      const limit = nextService === undefined ? candidate.length : nextService;
      const ticketColumn = candidate.findIndex((value, index) => index > start && index < limit && value === "TICKET");
      if (ticketColumn < 0) continue;
      const findNext = (label) => candidate.findIndex((value, index) => index > start && index < limit && value === label);
      columns[service] = {
        group: start,
        ticket: ticketColumn,
        impactType: findNext("IMPACT TYPE"),
        nodesLinks: findNext("NODES/LINKS"),
        oltPort: findNext("OLT PORT"),
        downtime: findNext("DOWNTIME"),
      };
    }
    if (SERVICE_TYPES.every((service) => columns[service]?.ticket >= 0)) {
      detailHeaderRow = r;
      detailColumns = columns;
      break;
    }
  }
  if (detailHeaderRow >= 0) {
    for (const service of SERVICE_TYPES) {
      const columns = detailColumns[service];
      for (let r = detailHeaderRow + 1; r < normalizedGrid.length; r++) {
        const row = normalizedGrid[r] || [];
        const ticket = getCell(row, columns.ticket);
        if (!/^TT-/i.test(ticket)) continue;
        services[service].details.push({
          group: getCell(row, columns.group),
          ticket,
          impactType: getCell(row, columns.impactType),
          nodesLinks: getCell(row, columns.nodesLinks),
          oltPort: getCell(row, columns.oltPort),
          downtime: getCell(row, columns.downtime),
        });
      }
    }
  }

  return { available: Object.keys(services).length > 0, asOf, services };
}

export function buildDashboardAnalytics(databaseGrid, dailyReportGrid, now = new Date()) {
  const headers = Array.isArray(databaseGrid?.[0]) ? databaseGrid[0].map((value) => text(value)) : [];
  const sourceRows = Array.isArray(databaseGrid) ? databaseGrid.slice(1).filter((row) => Array.isArray(row) && row.some((cell) => text(cell) !== "")) : [];
  const headerMap = buildHeaderMap(headers);
  const records = sourceRows.map((row, index) => recordFromRow(row, index + 2, headerMap)).filter((record) => record.ticket);
  const counts = {
    total: records.length,
    running: 0,
    completed: 0,
    other: 0,
    unspecified: 0,
  };
  const duplicateTickets = new Set();
  const seenTickets = new Set();
  const sla = Object.fromEntries(SERVICE_TYPES.map((type) => [type, {
    type,
    thresholdHours: SLA_HOURS[type],
    total: 0,
    running: 0,
    completed: 0,
    within: 0,
    breached: 0,
    unknown: 0,
    compliance: null,
    averageResolutionHours: null,
  }]));
  const resolutionDurations = Object.fromEntries(SERVICE_TYPES.map((type) => [type, []]));
  const monthlyMap = new Map();
  const runningTickets = [];
  const topRfo = new Map();
  let missingDowntime = 0;
  let missingRestoration = 0;
  let invalidDates = 0;
  let negativeDurations = 0;
  let unassignedMonth = 0;

  const nowDate = now instanceof Date ? now : new Date(now);

  for (const record of records) {
    if (seenTickets.has(record.ticket)) duplicateTickets.add(record.ticket);
    seenTickets.add(record.ticket);

    if (record.status === "RUNNING") counts.running++;
    else if (record.status === "COMPLETED") counts.completed++;
    else {
      counts.other++;
      if (record.status === "UNSPECIFIED") counts.unspecified++;
    }

    if (!record.startedAt) missingDowntime++;
    if (record.status === "COMPLETED" && !record.restoredAt) missingRestoration++;

    if (["RUNNING", "COMPLETED"].includes(record.status)) {
      if (record.reportingPeriod) {
        const { year, month } = record.reportingPeriod;
        const province = record.province || "UNASSIGNED";
        const key = `${year}-${String(month).padStart(2, "0")}\u001f${province}`;
        if (!monthlyMap.has(key)) monthlyMap.set(key, { year, month, monthName: MONTHS[month - 1], province, running: 0, completed: 0, total: 0 });
        const group = monthlyMap.get(key);
        group[record.status.toLowerCase()]++;
        group.total++;
      } else {
        unassignedMonth++;
      }
    }

    const slaEntry = sla[record.type];
    if (slaEntry) {
      slaEntry.total++;
      if (record.status === "RUNNING") slaEntry.running++;
      if (record.status === "COMPLETED") slaEntry.completed++;
      let elapsedHours = null;
      if (record.startedAt) {
        const endpoint = record.status === "COMPLETED" ? record.restoredAt : record.status === "RUNNING" ? nowDate : null;
        if (endpoint) elapsedHours = (endpoint.getTime() - record.startedAt.getTime()) / 3600000;
      }
      if (elapsedHours === null || !Number.isFinite(elapsedHours)) {
        slaEntry.unknown++;
        if (record.status === "COMPLETED" && record.restored && !record.restoredAt) invalidDates++;
      } else if (elapsedHours < 0) {
        slaEntry.unknown++;
        negativeDurations++;
      } else {
        const state = elapsedHours <= SLA_HOURS[record.type] ? "within" : "breached";
        slaEntry[state]++;
        if (record.status === "COMPLETED") resolutionDurations[record.type].push(elapsedHours);
        record.elapsedHours = elapsedHours;
        record.slaState = state;
      }
    }

    if (record.status === "RUNNING") {
      const elapsedHours = record.startedAt ? (nowDate.getTime() - record.startedAt.getTime()) / 3600000 : null;
      const validElapsed = Number.isFinite(elapsedHours) && elapsedHours >= 0;
      const typeSla = SLA_HOURS[record.type];
      const overdue = validElapsed && typeSla !== undefined && elapsedHours > typeSla;
      runningTickets.push({
        ticket: record.ticket,
        type: record.type || "—",
        ticketType: record.ticketType || "—",
        province: record.province || "UNASSIGNED",
        municipality: record.municipality || "—",
        barangay: record.barangay || "—",
        impactType: record.impactType || "—",
        subject: record.subject || "—",
        affectedNodes: record.affectedNodes || "—",
        oltPort: record.oltPort || "—",
        downtime: record.downtime || "—",
        etr: record.etr || "—",
        ageing: validElapsed ? formatDuration(elapsedHours) : "N/A",
        elapsedHours: validElapsed ? elapsedHours : null,
        slaHours: typeSla ?? null,
        slaState: overdue ? "BREACHED" : validElapsed && typeSla !== undefined ? "WITHIN SLA" : "UNKNOWN",
      });
    }

    if (record.status === "COMPLETED" && record.rfo) {
      topRfo.set(record.rfo, (topRfo.get(record.rfo) || 0) + 1);
    }
  }

  for (const type of SERVICE_TYPES) {
    const item = sla[type];
    const classified = item.within + item.breached;
    item.compliance = classified ? Math.round((item.within / classified) * 1000) / 10 : null;
    const durations = resolutionDurations[type];
    item.averageResolutionHours = durations.length ? Math.round((durations.reduce((sum, value) => sum + value, 0) / durations.length) * 10) / 10 : null;
  }

  runningTickets.sort((a, b) => {
    if (a.slaState !== b.slaState) return a.slaState === "BREACHED" ? -1 : 1;
    return (b.elapsedHours ?? -1) - (a.elapsedHours ?? -1);
  });

  const provinces = [...new Set([...monthlyMap.values()].map((row) => row.province))].sort((a, b) => a.localeCompare(b));
  const years = [...new Set([...monthlyMap.values()].map((row) => row.year))].sort((a, b) => b - a);
  const monthly = [...monthlyMap.values()].sort((a, b) => a.year - b.year || a.month - b.month || a.province.localeCompare(b.province));
  const rfoSummary = [...topRfo.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, 6);
  const dailyReport = parseDailyReport(dailyReportGrid);
  const dataIssues = counts.other + duplicateTickets.size + missingDowntime + missingRestoration + invalidDates + negativeDurations + unassignedMonth;

  return {
    syncedAt: nowDate.toISOString(),
    sourceRows: records.length,
    headers,
    counts,
    duplicateTicketCount: duplicateTickets.size,
    dataIssues,
    quality: {
      duplicateTicketCount: duplicateTickets.size,
      missingDowntime,
      missingRestoration,
      invalidDates,
      negativeDurations,
      unassignedMonth,
      unspecifiedStatus: counts.unspecified,
      otherStatus: counts.other,
    },
    years,
    provinces,
    monthly,
    sla: SERVICE_TYPES.map((type) => sla[type]),
    runningTickets,
    topRfo: rfoSummary,
    dailyReport,
  };
}

export function csvFromGrid(headers, rows) {
  const escape = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  return [headers, ...rows].map((row) => row.map(escape).join(",")).join("\r\n");
}

export function formatDateTime(value) {
  const date = parsePHDate(value);
  if (!date) return value ? "Invalid date" : "—";
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    month: "short", day: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: true,
  }).format(date);
}

export function formatDurationHours(hours) {
  return formatDuration(hours);
}

export function monthName(month) {
  return MONTHS[month - 1] || "—";
}
