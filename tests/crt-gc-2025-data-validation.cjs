"use strict";

/**
 * CRT GC 2025 data connection gate.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 *
 * Validates the user's COMEX Gold M15 archive and its supplied H4 aggregation.
 * Timestamps remain America/New_York wall-clock strings; they are never
 * silently reinterpreted as UTC. This is a data-integrity gate, not a trade
 * signal generator or a performance backtest.
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const M15_PATH = path.join(ROOT, "data", "GC_2025_M15.csv");
const H4_PATH = path.join(ROOT, "data", "GC_2025_H4_derived.csv");
const REPORT_PATH = path.join(ROOT, "crt-gc-2025-data-validation.json");

function fail(message) {
  console.error("GC DATA VALIDATION FAILED:", message);
  process.exitCode = 1;
}
function parseCsv(file) {
  if (!fs.existsSync(file)) throw new Error("Required dataset missing: " + path.relative(ROOT, file));
  const lines = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  if (lines.length < 2) throw new Error("CSV is empty: " + file);
  const headers = lines.shift().split(",").map(x => x.trim());
  const required = ["datetime_et", "open", "high", "low", "close", "volume"];
  for (const key of required) if (!headers.includes(key)) throw new Error("Missing column " + key + " in " + file);
  const ix = Object.fromEntries(headers.map((name, i) => [name, i]));
  return lines.map((line, index) => {
    const cols = line.split(",");
    if (cols.length !== headers.length) throw new Error("Malformed CSV row " + (index + 2) + " in " + file);
    const datetime_et = cols[ix.datetime_et].trim();
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(datetime_et)) {
      throw new Error("Invalid datetime_et at row " + (index + 2) + ": " + datetime_et);
    }
    const row = { datetime_et };
    for (const key of ["open", "high", "low", "close", "volume"]) {
      row[key] = Number(cols[ix[key]]);
      if (!Number.isFinite(row[key])) throw new Error("Invalid " + key + " at row " + (index + 2));
    }
    if (row.high < Math.max(row.open, row.close, row.low) ||
        row.low > Math.min(row.open, row.close, row.high) || row.volume < 0) {
      throw new Error("Invalid OHLCV at row " + (index + 2) + ": " + datetime_et);
    }
    if (!datetime_et.startsWith("2025-")) throw new Error("Out-of-year candle: " + datetime_et);
    return row;
  });
}
function addMinutes(datetime, minutes) {
  const [date, clock] = datetime.split(" ");
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = clock.split(":").map(Number);
  const d = new Date(Date.UTC(year, month - 1, day, hour, minute + minutes));
  const pad = n => String(n).padStart(2, "0");
  return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" +
    pad(d.getUTCDate()) + " " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
}
function validateOrder(rows, label) {
  const seen = new Set();
  for (let i = 0; i < rows.length; i++) {
    const t = rows[i].datetime_et;
    if (seen.has(t)) throw new Error(label + " duplicate timestamp: " + t);
    seen.add(t);
    if (i && t <= rows[i - 1].datetime_et) throw new Error(label + " is not strictly chronological at " + t);
  }
}
function monthlyCounts(rows) {
  const out = {};
  for (const row of rows) {
    const month = row.datetime_et.slice(0, 7);
    out[month] = (out[month] || 0) + 1;
  }
  return out;
}
function near(a, b) { return Math.abs(a - b) < 1e-8; }

try {
  const m15 = parseCsv(M15_PATH);
  const h4 = parseCsv(H4_PATH);
  validateOrder(m15, "M15");
  validateOrder(h4, "H4");

  const m15Index = new Map(m15.map((row, index) => [row.datetime_et, index]));
  let matchedH4 = 0;
  const mismatches = [];
  for (const bar of h4) {
    const start = m15Index.get(bar.datetime_et);
    if (start === undefined || start + 16 > m15.length) {
      mismatches.push({ datetime_et: bar.datetime_et, reason: "MISSING_16_BAR_M15_WINDOW" });
      continue;
    }
    const group = m15.slice(start, start + 16);
    const contiguous = group.every((row, i) => row.datetime_et === addMinutes(bar.datetime_et, i * 15));
    const same = near(bar.open, group[0].open) &&
      near(bar.high, Math.max(...group.map(x => x.high))) &&
      near(bar.low, Math.min(...group.map(x => x.low))) &&
      near(bar.close, group[15].close) &&
      near(bar.volume, group.reduce((sum, x) => sum + x.volume, 0));
    if (!contiguous || !same) {
      mismatches.push({ datetime_et: bar.datetime_et, reason: !contiguous ? "NON_CONTIGUOUS_M15_WINDOW" : "H4_OHLCV_MISMATCH" });
    } else matchedH4++;
  }

  const report = {
    dataset: "COMEX Gold futures (GC), user-supplied archive",
    period: { start: m15[0].datetime_et, end: m15[m15.length - 1].datetime_et, year: 2025 },
    timestampConvention: "datetime_et is preserved as America/New_York wall-clock time; no UTC reinterpretation.",
    m15: { rows: m15.length, first: m15[0].datetime_et, last: m15[m15.length - 1].datetime_et, monthlyRows: monthlyCounts(m15) },
    h4: { rows: h4.length, first: h4[0].datetime_et, last: h4[h4.length - 1].datetime_et, monthlyRows: monthlyCounts(h4) },
    h4CrossCheck: { matched: matchedH4, mismatches: mismatches.length, examples: mismatches.slice(0, 20), rule: "Each H4 candle must equal exactly 16 contiguous M15 candles, including OHLCV." },
    status: mismatches.length === 0 ? "PASS" : "FAIL",
    limitations: [
      "GC futures are not XAUUSD spot; results must not be mixed.",
      "H4 is a supplied derived series and is checked against the M15 source.",
      "Only H4→M15 is supported by these two files; no M1, M5, H1 or native D1 history is included.",
      "This validation does not create human-verified HTF reference, direction, pullback, POI or MSS annotations.",
      "No win rate, expectancy or profit factor is calculated by a data-integrity check.",
      "DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED"
    ]
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
  if (mismatches.length) process.exitCode = 1;
} catch (error) {
  fail(error.message);
}
