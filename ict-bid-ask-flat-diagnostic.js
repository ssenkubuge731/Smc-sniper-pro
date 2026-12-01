/**
 * Paired BID/ASK flat-candle, repeated-price and spread diagnostics for mirrored XAUUSD M1.
 * Read-only research; no filtering or trade execution.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs = require("node:fs");

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) throw new Error("CSV_EMPTY");
  const header = lines[0].split(",").map(x => x.trim().toLowerCase());
  const ix = Object.fromEntries(["timestamp", "open", "high", "low", "close"].map(k => [k, header.indexOf(k)]));
  if (Object.values(ix).some(v => v < 0)) throw new Error("CSV_SCHEMA_INVALID");
  return lines.slice(1).map(line => {
    const cells = line.split(",");
    return Object.fromEntries(Object.entries(ix).map(([k, i]) => [k, Number(cells[i])]));
  });
}
function isFlat(c) { return c.open === c.high && c.open === c.low && c.open === c.close; }
function sameOHLC(a, b) { return a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close; }
function percentile(values, p) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}
function analyzePairs(bidRows, askRows) {
  const bidByTime = new Map(), askByTime = new Map();
  let bidDuplicateRows = 0, askDuplicateRows = 0, bidOutOfOrderRows = 0, askOutOfOrderRows = 0;
  let prev = -Infinity;
  for (const r of bidRows) {
    if (r.timestamp <= prev) bidOutOfOrderRows++;
    prev = r.timestamp;
    if (bidByTime.has(r.timestamp)) bidDuplicateRows++;
    else bidByTime.set(r.timestamp, r);
  }
  prev = -Infinity;
  for (const r of askRows) {
    if (r.timestamp <= prev) askOutOfOrderRows++;
    prev = r.timestamp;
    if (askByTime.has(r.timestamp)) askDuplicateRows++;
    else askByTime.set(r.timestamp, r);
  }
  const pairs = [];
  for (const [timestamp, bid] of bidByTime) {
    const ask = askByTime.get(timestamp);
    if (ask) pairs.push({ timestamp, bid, ask });
  }
  pairs.sort((a, b) => a.timestamp - b.timestamp);
  const spreads = [];
  const byDay = Array.from({length: 7}, () => ({
    matched: 0, bidFlat: 0, askFlat: 0, bothFlat: 0,
    consecutivePairs: 0, bidSameOHLCAsPrevious: 0, askSameOHLCAsPrevious: 0,
    bothSameOHLCAsPrevious: 0, bidSameCloseAsPrevious: 0, askSameCloseAsPrevious: 0
  }));
  const buckets = { bothFlat: 0, bidOnlyFlat: 0, askOnlyFlat: 0, neitherFlat: 0 };
  let zeroSpread = 0, negativeSpread = 0, positiveSpread = 0;
  let consecutiveMinutePairs = 0, bidSameOHLC = 0, askSameOHLC = 0, bothSameOHLC = 0;
  let bidSameClose = 0, askSameClose = 0, bothSameClose = 0;
  let previous = null;
  for (const pair of pairs) {
    const {timestamp, bid, ask} = pair;
    const bf = isFlat(bid), af = isFlat(ask);
    const day = byDay[new Date(timestamp).getUTCDay()];
    day.matched++;
    if (bf) day.bidFlat++;
    if (af) day.askFlat++;
    if (bf && af) { buckets.bothFlat++; day.bothFlat++; }
    else if (bf) buckets.bidOnlyFlat++;
    else if (af) buckets.askOnlyFlat++;
    else buckets.neitherFlat++;
    const spread = ask.close - bid.close;
    spreads.push(spread);
    if (spread === 0) zeroSpread++;
    else if (spread < 0) negativeSpread++;
    else positiveSpread++;
    if (previous && timestamp - previous.timestamp === 60000) {
      consecutiveMinutePairs++;
      day.consecutivePairs++;
      const bs = sameOHLC(bid, previous.bid), as = sameOHLC(ask, previous.ask);
      const bc = bid.close === previous.bid.close, ac = ask.close === previous.ask.close;
      if (bs) { bidSameOHLC++; day.bidSameOHLCAsPrevious++; }
      if (as) { askSameOHLC++; day.askSameOHLCAsPrevious++; }
      if (bs && as) { bothSameOHLC++; day.bothSameOHLCAsPrevious++; }
      if (bc) { bidSameClose++; day.bidSameCloseAsPrevious++; }
      if (ac) { askSameClose++; day.askSameCloseAsPrevious++; }
      if (bc && ac) bothSameClose++;
    }
    previous = pair;
  }
  const matched = pairs.length;
  const unmatchedBid = [...bidByTime.keys()].filter(t => !askByTime.has(t)).length;
  const unmatchedAsk = [...askByTime.keys()].filter(t => !bidByTime.has(t)).length;
  const pct = (n, d) => d ? +(n / d * 100).toFixed(4) : null;
  const dayNames = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
  return {
    bidRows: bidRows.length, askRows: askRows.length, matchedTimestamps: matched,
    unmatchedBidTimestamps: unmatchedBid, unmatchedAskTimestamps: unmatchedAsk,
    bidDuplicateRows, askDuplicateRows, bidOutOfOrderRows, askOutOfOrderRows,
    flatClassification: buckets,
    bidFlatPct: pct(buckets.bothFlat + buckets.bidOnlyFlat, matched),
    askFlatPct: pct(buckets.bothFlat + buckets.askOnlyFlat, matched),
    bothFlatPct: pct(buckets.bothFlat, matched),
    repeatedPriceAcrossConsecutiveMinutes: {
      consecutiveMinutePairs,
      bidSameOHLC: {count: bidSameOHLC, pct: pct(bidSameOHLC, consecutiveMinutePairs)},
      askSameOHLC: {count: askSameOHLC, pct: pct(askSameOHLC, consecutiveMinutePairs)},
      bothSameOHLC: {count: bothSameOHLC, pct: pct(bothSameOHLC, consecutiveMinutePairs)},
      bidSameClose: {count: bidSameClose, pct: pct(bidSameClose, consecutiveMinutePairs)},
      askSameClose: {count: askSameClose, pct: pct(askSameClose, consecutiveMinutePairs)},
      bothSameClose: {count: bothSameClose, pct: pct(bothSameClose, consecutiveMinutePairs)}
    },
    closeSpread: {
      zeroCount: zeroSpread, zeroPct: pct(zeroSpread, matched),
      negativeCount: negativeSpread, positiveCount: positiveSpread,
      min: matched ? Math.min(...spreads) : null,
      median: percentile(spreads, 0.5), p95: percentile(spreads, 0.95),
      max: matched ? Math.max(...spreads) : null
    },
    weekday: Object.fromEntries(byDay.map((v, i) => [dayNames[i], {
      matched: v.matched, bidFlatPct: pct(v.bidFlat, v.matched),
      askFlatPct: pct(v.askFlat, v.matched), bothFlatPct: pct(v.bothFlat, v.matched),
      consecutiveMinutePairs: v.consecutivePairs,
      bidSameOHLCAsPreviousPct: pct(v.bidSameOHLCAsPrevious, v.consecutivePairs),
      askSameOHLCAsPreviousPct: pct(v.askSameOHLCAsPrevious, v.consecutivePairs),
      bothSameOHLCAsPreviousPct: pct(v.bothSameOHLCAsPrevious, v.consecutivePairs),
      bidSameCloseAsPreviousPct: pct(v.bidSameCloseAsPrevious, v.consecutivePairs),
      askSameCloseAsPreviousPct: pct(v.askSameCloseAsPrevious, v.consecutivePairs)
    }]))
  };
}
if (require.main === module) {
  const files = process.argv.slice(2);
  if (!files.length || files.length % 2 !== 0) {
    console.error("EXPECTED_PAIRS: BID_CSV ASK_CSV [BID_CSV ASK_CSV ...]");
    process.exit(2);
  }
  const months = [];
  for (let i = 0; i < files.length; i += 2) {
    const bidFile = files[i], askFile = files[i + 1];
    if (!fs.existsSync(bidFile) || !fs.existsSync(askFile)) throw new Error("MISSING_PAIRED_CSV");
    months.push({ month: bidFile.match(/(2025_\\d{2})/)?.[1] || bidFile,
      bidFile, askFile,
      diagnostics: analyzePairs(parseCsv(fs.readFileSync(bidFile, "utf8")), parseCsv(fs.readFileSync(askFile, "utf8"))) });
  }
  console.log(JSON.stringify({
    ok: true, instrument: "XAUUSD", timeframe: "M1",
    source: "Dukascopy-labelled mirrored BID/ASK CSV; provider data not independently authenticated",
    policy: "Diagnostics only. No flat candles are deleted or altered. Pairing uses exact timestamp inner join.",
    months
  }, null, 2));
}
module.exports = { parseCsv, analyzePairs, isFlat, sameOHLC };
