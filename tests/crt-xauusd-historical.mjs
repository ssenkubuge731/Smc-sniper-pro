import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";

const require = createRequire(import.meta.url);
const AdmZip = require("adm-zip");
const { parse } = require("csv-parse/sync");
const { detectCRTSequence } = require("../crt-market-adapter.js");

const ARCHIVE_URL = "https://raw.githubusercontent.com/sepaulresearch/market-datasets/main/data/xauusd/xauusd_raw_spread_multitf.zip";
const FROM = Date.UTC(2025, 0, 1);
const TO = Date.UTC(2026, 0, 1);
const WINDOW = 16;

function parseCsv(text) {
  const rows = parse(text, { columns: true, skip_empty_lines: true, trim: true });
  const candles = rows.map((row, index) => {
    const timestamp = Date.parse(String(row.time).replace(" ", "T") + "Z");
    const open = Number(row.open), high = Number(row.high);
    const low = Number(row.low), close = Number(row.close);
    assert.ok(Number.isFinite(timestamp) && [open, high, low, close].every(Number.isFinite),
      "Invalid CSV candle at row " + (index + 2));
    assert.ok(high >= Math.max(open, close, low) && low <= Math.min(open, close, high),
      "Invalid OHLC geometry at row " + (index + 2));
    return { timestamp, open, high, low, close, completed: true };
  }).filter(c => c.timestamp >= FROM && c.timestamp < TO).sort((a,b) => a.timestamp-b.timestamp);
  for (let i=1;i<candles.length;i++) {
    assert.ok(candles[i].timestamp > candles[i-1].timestamp, "Duplicate timestamps in CSV");
  }
  assert.ok(candles.length > 100, "Historical timeframe has insufficient 2025 candles");
  return candles;
}

function getZipCsv(zip, timeframe) {
  const entry = zip.getEntries().find(e => {
    const name = e.entryName.toLowerCase();
    return name.endsWith(".csv") && new RegExp("xauusd[_-]" + timeframe + "\\.csv$").test(name);
  });
  assert.ok(entry, "Archive missing XAUUSD " + timeframe.toUpperCase() + " CSV");
  return parseCsv(entry.getData().toString("utf8"));
}

function aggregateH4(hourly) {
  const groups = new Map();
  for (const c of hourly) {
    const bucket = Math.floor(c.timestamp / 14400000) * 14400000;
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket).push(c);
  }
  const out = [];
  for (const [timestamp, bars] of groups) {
    if (bars.length !== 4) continue;
    const expected = [0,1,2,3].every(i => bars[i].timestamp === timestamp + i * 3600000);
    if (!expected) continue;
    out.push({ timestamp, open: bars[0].open, high: Math.max(...bars.map(x=>x.high)),
      low: Math.min(...bars.map(x=>x.low)), close: bars[3].close, completed: true });
  }
  return out;
}

function scan(candles, model, mode, htf, ltf) {
  const counts = { referencesChecked: 0, detectedSequences: 0, reasons: {} };
  for (let i=0; i<candles.length-WINDOW; i++) {
    const window = candles.slice(i, i+WINDOW);
    const result = detectCRTSequence({ model, mode, htfTimeframe: htf, ltfTimeframe: ltf,
      reference: window[0], htfCandles: window });
    counts.referencesChecked++;
    if (result.valid) counts.detectedSequences++;
    const reason = result.reason || "UNSPECIFIED";
    counts.reasons[reason] = (counts.reasons[reason] || 0) + 1;
  }
  return counts;
}

console.log("Downloading independent XAUUSD historical archive (CC BY 4.0; raw-spread OTC feed).");
const response = await fetch(ARCHIVE_URL);
assert.ok(response.ok, "Historical archive HTTP " + response.status);
const bytes = Buffer.from(await response.arrayBuffer());
assert.ok(bytes.length > 1000000, "Historical archive unexpectedly small");
const zip = new AdmZip(bytes);
const names = zip.getEntries().map(e=>e.entryName);
console.log("Archive downloaded: " + bytes.length + " bytes; entries: " + names.filter(n=>n.endsWith(".csv")).join(", "));

const m1 = getZipCsv(zip, "m1");
const m15 = getZipCsv(zip, "m15");
const h1 = getZipCsv(zip, "h1");
const h4 = aggregateH4(h1);
assert.ok(h4.length > 500, "Not enough complete H4 candles after aggregation");
for (const [tf,bars] of [["M1",m1],["M15",m15],["H1",h1],["H4 derived from H1",h4]]) {
  console.log(tf + ": " + bars.length + " candles; " + new Date(bars[0].timestamp).toISOString() +
    " to " + new Date(bars.at(-1).timestamp).toISOString());
}

const cases = [
  { model:"CLASSIC_3_CANDLE", mode:"INTRADAY", htf:"H4", ltf:"M15", bars:h4 },
  { model:"TWO_CANDLE", mode:"INTRADAY", htf:"H4", ltf:"M15", bars:h4 },
  { model:"INSIDE_BAR", mode:"INTRADAY", htf:"H4", ltf:"M15", bars:h4 },
  { model:"MULTIPLE_INSIDE_CANDLES", mode:"INTRADAY", htf:"H4", ltf:"M15", bars:h4 },
  { model:"MULTIPLE_CANDLE", mode:"INTRADAY", htf:"H4", ltf:"M15", bars:h4 },
  { model:"CLASSIC_3_CANDLE", mode:"SCALPING", htf:"M15", ltf:"M1", bars:m15 },
  { model:"TWO_CANDLE", mode:"SCALPING", htf:"M15", ltf:"M1", bars:m15 },
  { model:"INSIDE_BAR", mode:"SCALPING", htf:"M15", ltf:"M1", bars:m15 },
  { model:"MULTIPLE_INSIDE_CANDLES", mode:"SCALPING", htf:"M15", ltf:"M1", bars:m15 },
  { model:"MULTIPLE_CANDLE", mode:"SCALPING", htf:"M15", ltf:"M1", bars:m15 }
];
for (const c of cases) {
  const result = scan(c.bars,c.model,c.mode,c.htf,c.ltf);
  console.log(JSON.stringify({instrument:"XAUUSD",model:c.model,mode:c.mode,htf:c.htf,ltf:c.ltf,...result}));
}
console.log("SCOPE LIMIT: historical HTF structure scan only. No LTF MSS/displacement/FVG/OB retest, entry, SL/TP, spread/slippage-adjusted P&L or profitability claims. CRT LTF thresholds remain deliberately unset pending approval.");
