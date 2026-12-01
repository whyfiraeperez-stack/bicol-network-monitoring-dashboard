import test from "node:test";
import assert from "node:assert/strict";
import { buildDashboardAnalytics, SLA_HOURS } from "../src/lib/analytics.js";

const database = [
  ["TICKET", "STATUS", "TYPE", "PROVINCE", "DOWNTIME", "DATE RESTORED", "MONTH COMPLETED", "YEAR COMPLETED"],
  ["TT-001", "Completed", "OLT", "ALBAY", "11/01/2026 8:00:00 AM", "11/01/2026 7:00:00 PM", "November", "2026"],
  ["TT-002", "Running", "LCP", "CAMARINES SUR", "11/02/2026 8:00:00 AM", "", "", ""],
  ["TT-003", "Completed", "BB", "SORSOGON", "11/03/2026 8:00:00 AM", "11/03/2026 3:00:00 PM", "November", "2026"],
  ["TT-004", "Completed", "NAP", "MASBATE", "invalid", "", "November", "2026"],
  ["TT-004", "Completed", "NAP", "MASBATE", "invalid", "", "November", "2026"],
  ["TT-005", "On Hold", "LCP", "ALBAY", "11/03/2026 8:00:00 AM", "", "", ""],
];

const dailyReport = [
  ["NETWORK FAULT SUMMARY REPORT as of November 30, 2026"],
  ["", "", "", "BB", "", "", "", "", "", "OLT", "", "", "", "", "", "LCP", "", "", "", "", "", "", "NAP"],
  ["", "", "", "", "UP", "DOWN", "TOTAL", "% Restored", "", "", "UP", "DOWN", "TOTAL", "% Restored", "", "", "UP", "", "DOWN", "TOTAL", "% Down", "", "", "UP", "DOWN", "TOTAL", "% Down"],
  ["", "", "", "NBB", "8", "1", "9", "89%", "", "ALBAY", "4", "1", "5", "80%", "", "ALBAY", "10", "", "1", "11", "9%", "", "ALBAY", "20", "0", "20", "0%"],
  ["", "", "", "TOTAL", "8", "1", "9", "89%", "", "TOTAL", "4", "1", "5", "80%", "", "TOTAL", "10", "", "1", "11", "9%", "", "TOTAL", "20", "0", "20", "0%"],
];

test("uses the requested SLA thresholds", () => {
  assert.deepEqual(SLA_HOURS, { BB: 8, OLT: 12, LCP: 24, NAP: 24 });
});

test("classifies completed and running SLA using downtime and restoration/current time", () => {
  const result = buildDashboardAnalytics(database, dailyReport, new Date("2026-11-03T07:00:00+08:00"));
  const olt = result.sla.find((item) => item.type === "OLT");
  const bb = result.sla.find((item) => item.type === "BB");
  const lcp = result.sla.find((item) => item.type === "LCP");
  assert.equal(olt.within, 1);
  assert.equal(bb.within, 1);
  assert.equal(lcp.within, 1);
  assert.equal(result.counts.running, 1);
  assert.equal(result.counts.completed, 4);
});

test("groups completed by completion month and running by downtime month", () => {
  const result = buildDashboardAnalytics(database, dailyReport, new Date("2026-11-03T07:00:00+08:00"));
  const provinceRows = result.monthly.filter((row) => row.year === 2026 && row.month === 11);
  assert.ok(provinceRows.some((row) => row.province === "ALBAY" && row.completed === 1));
  assert.ok(provinceRows.some((row) => row.province === "CAMARINES SUR" && row.running === 1));
});

test("reads the four-service daily report matrix", () => {
  const result = buildDashboardAnalytics(database, dailyReport, new Date("2026-11-03T07:00:00+08:00"));
  assert.equal(result.dailyReport.available, true);
  assert.equal(result.dailyReport.services.BB.totals.total, 9);
  assert.equal(result.dailyReport.services.OLT.rows[0].label, "ALBAY");
  assert.equal(result.dailyReport.services.LCP.totals.down, 1);
  assert.equal(result.dailyReport.services.NAP.totals.up, 20);
});

test("flags duplicate ticket IDs and source statuses outside running/completed", () => {
  const result = buildDashboardAnalytics(database, dailyReport, new Date("2026-11-03T07:00:00+08:00"));
  assert.equal(result.duplicateTicketCount, 1);
  assert.equal(result.counts.other, 1);
  assert.ok(result.dataIssues > 0);
});

test("reads ticket-level report details for each service from the lower report matrix", () => {
  const header = Array(27).fill("");
  const row = Array(27).fill("");
  for (const [start, labels] of [
    [3, ["Type", "Ticket", "Impact Type", "Nodes/Links", "Downtime"]],
    [9, ["Province", "Ticket", "Impact Type", "Nodes/Links", "Downtime"]],
    [15, ["Province", "Ticket", "Impact Type", "Nodes/Links", "OLT Port", "Downtime"]],
    [22, ["Province", "Ticket", "Impact Type", "Nodes/Links", "Downtime"]],
  ]) labels.forEach((value, index) => { header[start + index] = value; });
  Object.assign(row, { 3: "TXBB", 4: "TT-BB-01", 5: "NSA", 6: "CORE-01", 7: "11/01/2026 08:00:00", 9: "ALBAY", 10: "TT-OLT-01", 11: "SA", 12: "OLT-01", 13: "11/01/2026 09:00:00", 15: "MASBATE", 16: "TT-LCP-01", 17: "SA", 18: "MAS-OLT-01 LP1", 19: "MAS-OLT-01 GPON1", 20: "11/01/2026 10:00:00" });
  const result = buildDashboardAnalytics(database, [...dailyReport, header, row], new Date("2026-11-03T07:00:00+08:00"));
  assert.equal(result.dailyReport.services.BB.details[0].ticket, "TT-BB-01");
  assert.equal(result.dailyReport.services.OLT.details[0].group, "ALBAY");
  assert.equal(result.dailyReport.services.LCP.details[0].oltPort, "MAS-OLT-01 GPON1");
  assert.equal(result.dailyReport.services.NAP.details.length, 0);
});

test("ignores 1899 spreadsheet date placeholders and falls back to downtime month", () => {
  const grid = [
    ["TICKET", "STATUS", "TYPE", "PROVINCE", "DOWNTIME", "DATE RESTORED", "MONTH COMPLETED", "YEAR COMPLETED"],
    ["TT-1899", "Completed", "NAP", "ALBAY", "03/01/2026 8:00:00 AM", "1899-12-30 12:39:45", "December", "1899"],
  ];
  const result = buildDashboardAnalytics(grid, [], new Date("2026-03-02T08:00:00+08:00"));
  assert.equal(result.monthly[0].year, 2026);
  assert.equal(result.monthly[0].month, 3);
  assert.equal(result.quality.missingRestoration, 1);
});
