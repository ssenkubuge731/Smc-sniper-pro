"use strict";

/**
 * Derive complete 4-hour COMEX GC candles from 15-minute candles.
 * Session anchor: 18:00 America/New_York wall-clock time.
 * Full 4-hour windows only; the final shortened session window is excluded.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
const fs = require("node:fs");

const input = "data/GC_2025_M15.csv";
const output = "data/GC_2025_H4_derived.csv";

function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const headers = lines.shift().split(",").map(x => x.trim());
  const needed = ["datetime_et", "open", "high", "low", "close", "volume"];
  for (const key of needed) {
    if (!headers.includes(key)) throw new Error("Missing M15 column: " + key);
  }
  const ix = Object.fromEntries(headers.map((h, i) => [h, i]));
  return lines.map((line, i) => {
    const c = line.split(",");
    if (c.length !== headers.length) throw new Error("Malformed M15 CSV row " + (i + 2));
    const t = c[ix.datetime_et].trim();
    if (!/^2025-\d{2}-\d{2} \d{2}:\d{2}$/.test(t)) throw new Error("Bad datetime_et: " + t);
    const [date, clock] = t.split(" ");
    const [hour, minute] = clock.split(":").map(Number);
    if (minute % 15 !== 0) throw new Error("M15 timestamp is not on a 15-minute boundary: " + t);
    const row = { datetime_et: t };
    for (const k of ["open", "high", "low", "close", "volume"]) {
      row[k] = Number(c[ix[k]]);
      if (!Number.isFinite(row[k])) throw new Error("Invalid " + k + " at " + t);
    }
    if (row.high < Math.max(row.open, row.close, row.low) ||
        row.low > Math.min(row.open, row.close, row.high) || row.volume < 0) {
      throw new Error("Invalid OHLCV at " + t);
    }
    return { ...row, sessionDate: date, hour, minute };
  });
}
function shiftDate(date, days) {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}
function plusMinutes(date, minutes) {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 18, minutes));
  const pad = n => String(n).padStart(2, "0");
  return dt.getUTCFullYear() + "-" + pad(dt.getUTCMonth() + 1) + "-" +
    pad(dt.getUTCDate()) + " " + pad(dt.getUTCHours()) + ":" + pad(dt.getUTCMinutes());
}
function csvCell(v) { return String(v); }

try {
  if (!fs.existsSync(input)) throw new Error("Missing source file " + input);
  const rows = parseCsv(fs.readFileSync(input, "utf8"));
  if (!rows.length) throw new Error("M15 source has no rows");
  const seen = new Set();
  for (let i = 0; i < rows.length; i++) {
    const t = rows[i].datetime_et;
    if (seen.has(t)) throw new Error("Duplicate M15 timestamp: " + t);
    seen.add(t);
    if (i && t <= rows[i - 1].datetime_et) throw new Error("M15 timestamps are not strictly chronological at " + t);
  }

  const sessions = new Map();
  for (const row of rows) {
    let sessionDate, minutesFromOpen;
    if (row.hour >= 18) {
      sessionDate = row.sessionDate;
      minutesFromOpen = (row.hour - 18) * 60 + row.minute;
    } else if (row.hour < 17) {
      sessionDate = shiftDate(row.sessionDate, -1);
      minutesFromOpen = (row.hour + 6) * 60 + row.minute;
    } else {
      throw new Error("Unexpected candle during the 17:00-18:00 ET session break: " + row.datetime_et);
    }
    const slot = Math.floor(minutesFromOpen / 240);
    const key = sessionDate + "|" + slot;
    if (!sessions.has(sessionDate)) sessions.set(sessionDate, new Map());
    const bucket = sessions.get(sessionDate);
    if (!bucket.has(slot)) bucket.set(slot, []);
    bucket.get(slot).push(row);
  }

  const h4 = [];
  let incompleteFinalWindows = 0;
  const partialWindowsSkipped = [];
  const emptyWindowsSkipped = [];
  const skippedByReason = {};
  function recordSkipped(item) {
    partialWindowsSkipped.push(item);
    skippedByReason[item.reason] = (skippedByReason[item.reason] || 0) + 1;
  }
  function isExpectedShortFinalSession(group, sessionDate, slot) {
    if (slot !== 5 || group.length !== 12) return false;
    const start = plusMinutes(sessionDate, slot * 240);
    return group.every((row, i) =>
      row.datetime_et === plusMinutes(sessionDate, slot * 240 + i * 15)
    ) && group[0].datetime_et === start;
  }
  for (const [sessionDate, slots] of [...sessions.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const slotNumbers = [...slots.keys()].sort((a, b) => a - b);
    const maxSlot = slotNumbers[slotNumbers.length - 1];
    for (let slot = 0; slot <= maxSlot; slot++) {
      const group = slots.get(slot) || [];
      if (group.length === 0) {
        // No M15 bars means this 4-hour interval was not represented in the source.
        // Record it explicitly; do not fabricate a flat/zero-volume H4 candle.
        emptyWindowsSkipped.push({
          sessionDate,
          slot,
          start: plusMinutes(sessionDate, slot * 240),
          end: plusMinutes(sessionDate, (slot + 1) * 240),
          reason: "EMPTY_WINDOW"
        });
        continue;
      }
      if (group.length !== 16) {
        incompleteFinalWindows++;
        const shortened = isExpectedShortFinalSession(group, sessionDate, slot);
        recordSkipped({
          sessionDate,
          slot,
          start: plusMinutes(sessionDate, slot * 240),
          end: plusMinutes(sessionDate, (slot + 1) * 240),
          foundM15: group.length,
          expectedM15: 16,
          first: group[0]?.datetime_et || null,
          last: group[group.length - 1]?.datetime_et || null,
          reason: shortened ? "SCHEDULED_3H_FINAL_SESSION" : "UNCLASSIFIED_PARTIAL",
          classificationNote: shortened
            ? "Exactly 12 contiguous M15 bars cover 14:00-17:00 ET; not a standard 4-hour candle."
            : "Not classified as the regular shortened final session; inspect exchange holiday/early-close schedule or source-data gap."
        });
        continue;
      }
      const start = plusMinutes(sessionDate, slot * 240);
      for (let i = 0; i < 16; i++) {
        const expected = plusMinutes(sessionDate, slot * 240 + i * 15);
        if (group[i].datetime_et !== expected) {
          throw new Error("M15 gap/misalignment in H4 window " + start +
            ": expected " + expected + ", found " + group[i].datetime_et);
        }
      }
      h4.push({
        datetime_et: start,
        open: group[0].open,
        high: Math.max(...group.map(x => x.high)),
        low: Math.min(...group.map(x => x.low)),
        close: group[15].close,
        volume: group.reduce((sum, x) => sum + x.volume, 0)
      });
    }
  }
  if (!h4.length) throw new Error("No complete H4 windows could be derived");
  const header = "datetime_et,open,high,low,close,volume";
  const body = h4.map(r => [r.datetime_et, r.open, r.high, r.low, r.close, r.volume].map(csvCell).join(","));
  fs.writeFileSync(output, [header, ...body].join("\n") + "\n");
  const report = {
    reportVersion: 2,
    status: partialWindowsSkipped.length || emptyWindowsSkipped.length ? "DERIVED_WITH_GAPS_PENDING_VALIDATION" : "DERIVED_COMPLETE_PENDING_VALIDATION",
    source: input,
    output,
    sessionAnchor: "18:00 America/New_York wall-clock time",
    timestampHandling: "Eastern wall-clock timestamps are grouped as supplied; they are not converted to UTC.",
    construction: "Only exact 16-bar H4 windows are emitted. The regular 14:00-17:00 ET final session is recorded as a 3-hour shortened window and is never mislabeled as H4.",
    m15Rows: rows.length,
    h4Rows: h4.length,
    firstH4: h4[0].datetime_et,
    lastH4: h4[h4.length - 1].datetime_et,
    incompleteWindowsSkipped: incompleteFinalWindows,
    partialWindowsSkipped,
    emptyWindowsSkipped,
    skippedWindowTotals: {
      partial: partialWindowsSkipped.length,
      empty: emptyWindowsSkipped.length,
      byReason: {
        ...skippedByReason,
        EMPTY_WINDOW: emptyWindowsSkipped.length
      }
    },
    skippedWindowsByMonth: [...partialWindowsSkipped, ...emptyWindowsSkipped].reduce((acc, item) => {
      const month = item.sessionDate.slice(0, 7);
      if (!acc[month]) acc[month] = {};
      acc[month][item.reason] = (acc[month][item.reason] || 0) + 1;
      return acc;
    }, {}),
    note: "The complete skip ledger is included. SCHEDULED_3H_FINAL_SESSION is a 3-hour session segment, not an H4 candle. UNCLASSIFIED_PARTIAL and EMPTY_WINDOW require schedule/source review. Run tests/crt-gc-2025-data-validation.cjs next; derivation status is not a validation PASS."
  };
  fs.writeFileSync("crt-gc-h4-derivation-report.json", JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error("H4 DERIVATION FAILED:", error.message);
  process.exitCode = 1;
}
