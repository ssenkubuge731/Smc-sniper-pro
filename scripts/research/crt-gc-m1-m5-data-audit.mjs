import fs from 'node:fs';

const files = {
  M1: process.env.CRT_GC_M1_CSV || '/tmp/crt-gc/GC_2025_M1.csv',
  M5: process.env.CRT_GC_M5_CSV || '/tmp/crt-gc/GC_2025_M5.csv'
};
const EPS = 1e-8;

function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((x, i, a) => x.length || i < a.length - 1);
  if (lines.length < 2) throw new Error('CSV has no data rows');
  function split(line) {
    const out = []; let cur = ''; let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') { cur += '"'; i++; }
        else quoted = !quoted;
      } else if (ch === ',' && !quoted) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    if (quoted) throw new Error('Malformed CSV: unterminated quote');
    out.push(cur); return out;
  }
  const headers = split(lines[0]).map(x => x.trim().toLowerCase());
  const ix = Object.fromEntries(headers.map((h, i) => [h, i]));
  const timeKey = ['datetime_et', 'datetime', 'timestamp', 'date'].find(k => ix[k] !== undefined);
  for (const k of ['open', 'high', 'low', 'close']) if (ix[k] === undefined) throw new Error('Missing required CSV column: ' + k);
  if (!timeKey) throw new Error('Missing datetime/timestamp column');
  const rows = [];
  let malformed = 0;
  for (let line = 1; line < lines.length; line++) {
    if (!lines[line].trim()) continue;
    const cells = split(lines[line]);
    const rawTime = (cells[ix[timeKey]] || '').trim();
    const nums = {};
    let blankNumeric = false;
    for (const k of ['open', 'high', 'low', 'close', 'volume']) {
      if (ix[k] !== undefined) {
        const raw = (cells[ix[k]] || '').trim();
        if (!raw) blankNumeric = true;
        nums[k] = Number(raw);
      }
    }
    const t = parseTime(rawTime);
    if (!t || blankNumeric || !['open','high','low','close'].every(k => Number.isFinite(nums[k]))) { malformed++; continue; }
    if (nums.volume !== undefined && !Number.isFinite(nums.volume)) { malformed++; continue; }
    rows.push({ rawTime, ...t, ...nums, line });
  }
  return { headers, rows, malformed, timeKey };
}

// The source labels timestamps as US Eastern. If the CSV contains an explicit
// UTC offset, honor it. Otherwise use local wall-clock components for ordering
// and M1/M5 bucket comparison; fall-back repeated-hour ambiguity is reported.
function parseTime(s) {
  const explicit = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  let ms, key;
  if (explicit) {
    ms = Date.parse(s);
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    key = Math.floor(ms / 60000);
    return { ms, key, local: d.toISOString(), explicitOffset: true };
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/.exec(s);
  if (!m) {
    ms = Date.parse(s);
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    return { ms, key: Math.floor(ms / 60000), local: s, explicitOffset: false };
  }
  const [, yy, mo, dd, hh, mm, ss='0', frac='0'] = m;
  const parts = [Number(yy), Number(mo), Number(dd), Number(hh), Number(mm), Number(ss)];
  ms = Date.UTC(parts[0], parts[1]-1, parts[2], parts[3], parts[4], parts[5], Number(('0.'+frac)*1000));
  const d = new Date(ms);
  if (d.getUTCFullYear() !== parts[0] || d.getUTCMonth() !== parts[1]-1 || d.getUTCDate() !== parts[2] || d.getUTCHours() !== parts[3] || d.getUTCMinutes() !== parts[4]) return null;
  return { ms, key: Math.floor(ms / 60000), local: s, explicitOffset: false, y: parts[0], mo: parts[1], day: parts[2], hour: parts[3], minute: parts[4] };
}

function wallParts(stamp) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(stamp || '');
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  return { year, month, day, hour, minute, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(), date: `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}` };
}

function isEasternFallBackWallTime(stamp) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):/.exec(stamp || '');
  if (!m) return false;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]), hour = Number(m[4]);
  if (month !== 11 || hour !== 1) return false;
  const firstSunday = 1 + ((7 - new Date(Date.UTC(year, 10, 1)).getUTCDay()) % 7);
  return day === firstSunday;
}

function classifyGap(gap, expectedMinutes) {
  const from = wallParts(gap.from), to = wallParts(gap.to);
  if (from && to) {
    if (from.date === to.date && from.hour === 16 && to.hour === 18 && to.minute === 0) {
      return 'daily_maintenance_break';
    }
    if (from.weekday === 5 && to.weekday === 0) return 'weekend_closure';
  }
  if (gap.minutes <= Math.max(expectedMinutes * 5, expectedMinutes + 1)) return 'unexplained_short_gap';
  return 'unclassified_long_gap';
}

// Guard the calendar classifier against accidental over-classification.
const gapClassifierChecks = [
  [{ minutes: 61, from: '2025-01-02 16:59', to: '2025-01-02 18:00' }, 1, 'daily_maintenance_break'],
  [{ minutes: 2941, from: '2025-01-03 16:59', to: '2025-01-05 18:00' }, 1, 'weekend_closure'],
  [{ minutes: 2, from: '2025-01-02 23:42', to: '2025-01-02 23:44' }, 1, 'unexplained_short_gap'],
  [{ minutes: 120, from: '2025-01-06 10:00', to: '2025-01-06 12:00' }, 1, 'unclassified_long_gap']
];
for (const [gap, interval, expected] of gapClassifierChecks) {
  if (classifyGap(gap, interval) !== expected) throw new Error('Gap classifier self-check failed for ' + expected);
}

function audit(label, path, expectedMinutes) {
  const parsed = parseCsv(fs.readFileSync(path, 'utf8'));
  const rows = parsed.rows;
  const badOhlc = [], negativeVolume = [];
  const exactCounts = new Map();
  let nonMonotonic = 0, dstFallBackTransitions = 0, gaps = [], nonMonotonicExamples = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.high + EPS < Math.max(r.open, r.close, r.low) || r.low - EPS > Math.min(r.open, r.close, r.high) || r.high + EPS < r.low) badOhlc.push(r.line);
    if (r.volume !== undefined && r.volume < 0) negativeVolume.push(r.line);
    exactCounts.set(r.rawTime, (exactCounts.get(r.rawTime) || 0) + 1);
    if (i) {
      const delta = r.key - rows[i-1].key;
      if (delta <= 0) {
        const a = rows[i-1], b = r;
        const fallBackPair = !a.explicitOffset && !b.explicitOffset && isEasternFallBackWallTime(a.rawTime) && isEasternFallBackWallTime(b.rawTime);
        if (fallBackPair) dstFallBackTransitions++;
        else { nonMonotonic++; if (nonMonotonicExamples.length < 100) nonMonotonicExamples.push({ from:a.rawTime, to:b.rawTime, fromLine:a.line, toLine:b.line, deltaMinutes:delta }); }
      }
      else if (delta > expectedMinutes) gaps.push({ minutes: delta, from: rows[i-1].rawTime, to: r.rawTime });
    }
  }
  const dstAmbiguous = [];
  let definiteDuplicates = 0;
  const duplicateExamples = [];
  for (const [stamp, count] of exactCounts) if (count > 1) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):/.exec(stamp);
    const isFallBackHour = isEasternFallBackWallTime(stamp);
    if (isFallBackHour && !rows.find(r => r.rawTime === stamp)?.explicitOffset) dstAmbiguous.push({ timestamp: stamp, occurrences: count });
    else { definiteDuplicates += count - 1; if (duplicateExamples.length < 100) duplicateExamples.push({ timestamp:stamp, occurrences:count, rows:rows.filter(r=>r.rawTime===stamp).map(r=>({line:r.line,open:r.open,high:r.high,low:r.low,close:r.close,volume:r.volume})) }); }
  }
  for (const gap of gaps) gap.classification = classifyGap(gap, expectedMinutes);
  const gapClassificationCounts = Object.fromEntries(
    ['daily_maintenance_break', 'weekend_closure', 'unexplained_short_gap', 'unclassified_long_gap']
      .map(category => [category, gaps.filter(g => g.classification === category).length])
  );
  const sortedGaps = gaps.map(g => g.minutes).sort((a,b)=>a-b);
  const percentile = p => sortedGaps.length ? sortedGaps[Math.min(sortedGaps.length-1, Math.floor((sortedGaps.length-1)*p))] : 0;
  return {
    timeframe: label, rows: rows.length, malformedRows: parsed.malformed,
    headers: parsed.headers, timeColumn: parsed.timeKey,
    firstTimestamp: rows[0]?.rawTime || null, lastTimestamp: rows.at(-1)?.rawTime || null,
    ohlcInvalidRows: badOhlc.length, negativeVolumeRows: negativeVolume.length,
    nonMonotonicTransitions: nonMonotonic, nonMonotonicExamples, dstFallBackAmbiguousTransitions: dstFallBackTransitions, duplicateTimestamps: definiteDuplicates, duplicateExamples,
    dstFallBackAmbiguousDuplicateLabels: dstAmbiguous.length,
    dstAmbiguousExamples: dstAmbiguous.slice(0, 5),
    positiveGaps: gaps.length,
    gapClassificationCounts,
    classifiedGapDetails: gaps,
    gapMinutes: { p50: percentile(.5), p90: percentile(.9), p99: percentile(.99), max: sortedGaps.at(-1) || 0 },
    gapExamples: gaps.slice(0, 10),
    rowsForComparison: rows
  };
}

const m1 = audit('M1', files.M1, 1);
const m5 = audit('M5', files.M5, 5);
function bucketBars(rows, closeStamped) {
  const map = new Map();
  for (const r of rows) {
    const key = Math.floor((r.key - (closeStamped ? 1 : 0)) / 5) * 5;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(r);
  }
  return map;
}
const alignments = [];
for (const m1CloseStamped of [false, true]) {
  for (const m5CloseStamped of [false, true]) {
    const groups = bucketBars(m1.rowsForComparison, m1CloseStamped);
    const targets = bucketBars(m5.rowsForComparison, m5CloseStamped);
    let complete = 0, matched = 0, incomplete = 0, missing = 0, mismatches = [];
    for (const [bucket, bars] of groups) {
      if (bars.length !== 5 || new Set(bars.map(x => x.key)).size !== 5) { incomplete++; continue; }
      complete++;
      const targetBars = targets.get(bucket) || [];
      if (targetBars.length !== 1) { missing++; continue; }
      const target = targetBars[0];
      bars.sort((a,b)=>a.key-b.key);
      const agg = {
        open: bars[0].open, high: Math.max(...bars.map(x=>x.high)),
        low: Math.min(...bars.map(x=>x.low)), close: bars.at(-1).close,
        volume: bars.every(x=>x.volume !== undefined) ? bars.reduce((sum,x)=>sum+x.volume,0) : undefined
      };
      matched++;
      const fields = ['open','high','low','close'].filter(k => Math.abs(agg[k] - target[k]) > EPS);
      if (agg.volume !== undefined && target.volume !== undefined && Math.abs(agg.volume-target.volume) > EPS) fields.push('volume');
      if (fields.length) mismatches.push({ bucket: new Date(bucket*60000).toISOString(), fields });
    }
    alignments.push({ m1TimestampConvention: m1CloseStamped ? 'bar-close' : 'bar-open', m5TimestampConvention: m5CloseStamped ? 'bar-close' : 'bar-open', completeM1Buckets: complete, matchedM5Buckets: matched, incompleteM1Buckets: incomplete, missingM5Buckets: missing, mismatches });
  }
}
alignments.sort((a,b) => b.matchedM5Buckets-a.matchedM5Buckets || a.mismatches.length-b.mismatches.length);
const best = alignments[0];
const compared = best.matchedM5Buckets;
const incompleteM1Buckets = best.incompleteM1Buckets;
const missingM5Buckets = best.missingM5Buckets;
const mismatches = best.mismatches;
// Cross-check only the 264 unexplained short-gap events. Do not count normal
// daily maintenance, weekend closures, or holiday/long closures as missing M1 bars.
// This measures M5 bucket coverage; it cannot reconstruct missing M1 OHLC.
const m5Coverage = bucketBars(m5.rowsForComparison, best.m5TimestampConvention === 'bar-close');
const unexplainedGaps = m1.classifiedGapDetails.filter(g => g.classification === 'unexplained_short_gap');
const missingM1Minutes = [];
for (const gap of unexplainedGaps) {
  const fromKey = parseTime(gap.from).key;
  for (let offset = 1; offset < gap.minutes; offset++) {
    const key = fromKey + offset;
    const bucket = Math.floor((key - (best.m5TimestampConvention === 'bar-close' ? 1 : 0)) / 5) * 5;
    const coveringM5 = m5Coverage.get(bucket) || [];
    missingM1Minutes.push({
      missingMinute: new Date(key * 60000).toISOString(),
      gapFrom: gap.from, gapTo: gap.to,
      m5Bucket: new Date(bucket * 60000).toISOString(),
      m5BarsInBucket: coveringM5.length,
      classification: coveringM5.length === 1 ? 'M1_MISSING_M5_BUCKET_PRESENT' : coveringM5.length === 0 ? 'M1_MISSING_M5_BUCKET_ABSENT' : 'M1_MISSING_M5_BUCKET_AMBIGUOUS'
    });
  }
}
const m1MissingM5Coverage = {
  unexplainedShortGapEvents: unexplainedGaps.length,
  missingM1Minutes: missingM1Minutes.length,
  withOneM5Bar: missingM1Minutes.filter(x => x.classification === 'M1_MISSING_M5_BUCKET_PRESENT').length,
  withoutM5Bar: missingM1Minutes.filter(x => x.classification === 'M1_MISSING_M5_BUCKET_ABSENT').length,
  ambiguousM5Buckets: missingM1Minutes.filter(x => x.classification === 'M1_MISSING_M5_BUCKET_AMBIGUOUS').length,
  examples: missingM1Minutes.slice(0, 100),
  interpretation: 'Only unexplained short gaps are counted. M5 coverage does not establish missing M1 OHLC or prove a no-trade minute; no bars are synthesized.'
};


const duplicateGroups = new Map();
for (const row of m1.rowsForComparison) {
  if (!duplicateGroups.has(row.rawTime)) duplicateGroups.set(row.rawTime, []);
  duplicateGroups.get(row.rawTime).push(row);
}
const candidateRows = [];
let candidateRemovedZeroVolumeFlatRows = 0;
const candidatePatternGroups = [...duplicateGroups.values()].filter(group => group.length === 2 &&
  group.filter(x => x.volume === 0 && x.open === x.high && x.high === x.low && x.low === x.close).length === 1 &&
  group.filter(x => x.volume > 0).length === 1).length;
const nonCandidateDuplicateGroups = [...duplicateGroups.values()].filter(group => group.length > 1 &&
  !(group.length === 2 &&
    group.filter(x => x.volume === 0 && x.open === x.high && x.high === x.low && x.low === x.close).length === 1 &&
    group.filter(x => x.volume > 0).length === 1)).length;
for (const row of m1.rowsForComparison) {
  const group = duplicateGroups.get(row.rawTime);
  if (group.length <= 1) { candidateRows.push(row); continue; }
  const zeroFlat = group.filter(x => x.volume === 0 && x.open === x.high && x.high === x.low && x.low === x.close);
  const traded = group.filter(x => x.volume > 0);
  if (group.length === 2 && zeroFlat.length === 1 && traded.length === 1) {
    if (row === zeroFlat[0]) { candidateRemovedZeroVolumeFlatRows++; continue; }
  } else if (row === group[0]) {
    nonCandidateDuplicateGroups++;
  }
  candidateRows.push(row);
}
function evaluateM1Alignment(rows, m1CloseStamped, m5CloseStamped) {
  const groups = bucketBars(rows, m1CloseStamped);
  const targets = bucketBars(m5.rowsForComparison, m5CloseStamped);
  let complete = 0, matched = 0, incomplete = 0, missing = 0, mismatches = 0, mismatchExamples = [];
  for (const [bucket, bars] of groups) {
    if (bars.length !== 5 || new Set(bars.map(x => x.key)).size !== 5) { incomplete++; continue; }
    complete++;
    const targetBars = targets.get(bucket) || [];
    if (targetBars.length !== 1) { missing++; continue; }
    const target = targetBars[0];
    bars.sort((a,b)=>a.key-b.key);
    const agg = {
      open: bars[0].open, high: Math.max(...bars.map(x=>x.high)),
      low: Math.min(...bars.map(x=>x.low)), close: bars.at(-1).close,
      volume: bars.every(x=>x.volume !== undefined) ? bars.reduce((sum,x)=>sum+x.volume,0) : undefined
    };
    matched++;
    const fields = ['open','high','low','close'].filter(k=>Math.abs(agg[k]-target[k])>EPS);
    if (agg.volume!==undefined && target.volume!==undefined && Math.abs(agg.volume-target.volume)>EPS) fields.push('volume');
    if (fields.length) {
      mismatches++;
      if (mismatchExamples.length < 20) mismatchExamples.push({bucket:new Date(bucket*60000).toISOString(),fields,aggregate:agg,target:{open:target.open,high:target.high,low:target.low,close:target.close,volume:target.volume},m1Rows:bars.map(x=>({time:x.rawTime,open:x.open,high:x.high,low:x.low,close:x.close,volume:x.volume}))});
    }
  }
  return { completeM1Buckets:complete, matchedM5Buckets:matched, incompleteM1Buckets:incomplete, missingM5Buckets:missing, aggregateMismatchBuckets:mismatches, mismatchExamples };
}
const duplicateResolutionDiagnostics = {
  duplicateTimestampGroups: [...duplicateGroups.values()].filter(g=>g.length>1).length,
  groupsWithExactlyOneZeroVolumeFlatAndOnePositiveVolumeRow: candidatePatternGroups,
  otherDuplicateGroups: nonCandidateDuplicateGroups,
  candidateRowsRemoved: candidateRemovedZeroVolumeFlatRows,
  candidatePolicy: 'Diagnostic only: for duplicate timestamp groups containing exactly two rows, remove the zero-volume flat OHLC row and retain the positive-volume row. No source CSV is changed and this is not yet an accepted cleaning rule.',
  candidateAlignment: evaluateM1Alignment(candidateRows, best.m1TimestampConvention === 'bar-close', best.m5TimestampConvention === 'bar-close'),
  originalAlignment: evaluateM1Alignment(m1.rowsForComparison, best.m1TimestampConvention === 'bar-close', best.m5TimestampConvention === 'bar-close')
};

const structuralFailures = [m1,m5].some(x => x.malformedRows || x.ohlcInvalidRows || x.negativeVolumeRows || x.nonMonotonicTransitions || x.duplicateTimestamps);
const report = {
  status: structuralFailures ? 'AUDIT_FAILED_STRUCTURAL_DATA_ISSUES' : (mismatches.length || incompleteM1Buckets || missingM5Buckets ? 'AUDIT_COMPLETED_WITH_ALIGNMENT_WARNINGS' : 'AUDIT_PASSED'),
  market: 'COMEX GC continuous front-month intraday series (provider-described roll-adjusted)',
  period: process.env.CRT_GC_PERIOD_LABEL || '2025-01-01 through 2025-12-31', sourceTimezone: 'US Eastern',
  timestampPolicy: 'Explicit offsets honored; offset-free datetime_et compared as local wall-clock. Repeated 01:xx labels on 2025-11-02 are flagged as DST-ambiguous, not assumed corrupt.',
  noInterpolation: true, rawCsvPersisted: false, rawCsvUploaded: false,
  timeframeAudits: [((({rowsForComparison,...rest})=>rest)(m1)), ((({rowsForComparison,...rest})=>rest)(m5))],
  duplicateResolutionDiagnostics,
  m1ToM5: {
    selectedTimestampConvention: { M1: best.m1TimestampConvention, M5: best.m5TimestampConvention },
    completeM1BucketsCompared: compared, incompleteM1Buckets,
    completeM1BucketsWithoutM5: missingM5Buckets, aggregateMismatchBuckets: mismatches.length,
    mismatchExamples: mismatches.slice(0, 20),
    alternativeAlignments: alignments.map(({mismatches: _m, ...rest}) => ({...rest, aggregateMismatchBuckets:_m.length})),
    method: 'Tests bar-open and bar-close timestamp conventions independently for M1 and M5, then selects the alignment with the most complete matches. Aggregates first open, max high, min low, last close, and summed volume when present.'
  },
  m1MissingM5Coverage,
  limitations: [
    'Daily maintenance and Friday-to-Sunday closures are classified from US Eastern timestamps. Holiday and shortened-session gaps remain unclassified because this audit does not embed a verified product-specific historical session calendar.',
    'Short gaps are not assumed to be no-trade intervals or provider errors; they remain unexplained until source trade/no-trade semantics or official session evidence is available.',
    'Offset-free local timestamps cannot uniquely distinguish both occurrences of the US Eastern fall-back hour; inspect provider timezone semantics before execution-level use.',
    'M1/M5 consistency is a data integrity check, not proof of tradable raw-contract prices.',
    'This audit does not calculate CRT signals, win rate, PnL, or execution quality.'
  ]
};
fs.writeFileSync('crt-gc-m1-m5-data-audit.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (structuralFailures) process.exitCode = 2;
