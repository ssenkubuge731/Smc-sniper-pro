# CRT website integration contract

Status: review-only interface specification. This document does not connect CRT to the scanner or create trade signals.

## Operating boundary

- CRT is an independent strategy engine. It must not reuse APA, SMC, or ICT signal state.
- Supported modes are `SCALPING` and `INTRADAY`; `SWING` is rejected.
- The engine is signal-only demo analysis. No broker orders, position management, or execution.
- Missing or ambiguous evidence produces `WAIT`. The adapter must never infer candle roles, MSS, displacement, or a retest from incomplete data.

## Approved timeframe pairs

| Mode | HTF | LTF |
|---|---|---|
| Scalping | M15 | M1 |
| Scalping | H1 | M5 |
| Intraday | H4 | M15 or M5 |
| Intraday | D1 | H1 or M15 |

The selected pair must be passed to `evaluateCRT` as `mode`, `htfTimeframe`, and `ltfTimeframe`. Any other pair is rejected by `validateCRTTimeframePair`.

## Candle representation

Website market candles use normalized OHLC records with an `epoch` timestamp. The independent adapter maps:

- `open`, `high`, `low`, `close` → same numeric fields
- `epoch` → `timestamp` (preserve the source unit; the engine accepts epoch seconds, milliseconds, ISO strings, and Date values)

Never substitute a candle's arrival/receive time for its market timestamp. All role-assigned candles must be completed candles, not an updating live candle.

## Automatic session reference candle

When the caller does not explicitly provide `reference`, the adapter selects Candle 1 from `htfCandles`:

- Use the selected New York session list from `options.sessions`; if absent, use legacy `sessionNames`; if neither is supplied, default to London Open and New York AM.
- Consider only candles explicitly marked `completed: true`.
- A candle qualifies when its market OPEN timestamp falls within the selected session's New York wall-clock window.
- Select the earliest qualifying completed candle in the latest available session date. The caller may pin a date with `sessionDate` in `YYYY-MM-DD` New York local date format.
- Preserve the original market timestamp and OHLC. Never use receive time or an unfinished candle.
- If no eligible candle exists, return `WAIT` with `CRT_SESSION_REFERENCE_CANDLE_NOT_FOUND`.

Session windows use the engine's `America/New_York` definitions and automatically follow EST/EDT. An explicitly supplied `reference` remains authoritative; the adapter does not replace it.

## Required model evidence

Every model supplies `reference` and `sweep`, plus the model-specific sequence below:

| Model | Additional HTF evidence |
|---|---|
| `CLASSIC_3_CANDLE` | `distributionCandle` — completed directional Candle 3 |
| `TWO_CANDLE` | No third HTF candle; sweep candle closes strictly back inside |
| `INSIDE_BAR` | `insideBar` — completed candle contained within the reference range |
| `MULTIPLE_INSIDE_CANDLES` | `insideCandles` — at least two completed candles, each inside the original reference range |
| `MULTIPLE_CANDLE` | `distributionCandles` — at least two completed distribution candles after the sweep |
| `TIME_BASED_SESSION` | `distributionCandle` for `SESSION_SWEEP`; automatically detected completed Monday HTF range, Tuesday selected-session sweep, and Wednesday/Thursday directional distribution for `TUESDAY_REVERSAL` |

For Time-Based/Session, `options.sessions` is the canonical selected session list. Valid New York wall-clock names are `ASIAN`, `LONDON_OPEN`, `NEW_YORK_AM`, and `LONDON_CLOSE`. The default is London Open and New York AM. Session selection is a timing filter, not a standalone entry signal. Use IANA timezone `America/New_York` through the engine's session helpers.

## LTF confirmation payload

The CRT-only `crt-ltf-detector.js` can derive this evidence from completed LTF OHLC candles when `evaluateCRTFromCandles` receives `ltfCandles` and explicit `ltfOptions`. A caller may instead provide a precomputed `ltf` evidence object. The detector is independent of SMC/APA/ICT state and never treats an unfinished candle as evidence.

The detector requires explicit `pivotLeft`, `pivotRight`, and `minimumDisplacementBodyRatio` settings. It does not silently choose swing-pivot widths or displacement thresholds. It identifies MSS as a completed close through the most recent confirmed opposite swing using those pivot settings; displacement as a later directional candle meeting the configured body/range ratio; FVG using a three-candle non-overlap; and OB as a conservative heuristic (nearest opposing candle before displacement). A later completed candle must overlap the candidate zone to establish a retest. These are explicit implementation definitions, not claims that every source video uses identical definitions. Missing settings or evidence return WAIT.

The LTF detector provides the following evidence fields to the engine:

- `mss`: `BULLISH` or `BEARISH`
- `brokenSwingHigh` for bullish MSS or `brokenSwingLow` for bearish MSS
- `close`: completed LTF close beyond the broken swing
- `displacement`: boolean confirmation
- `mssTimestamp`, `displacementTimestamp`, `retestTimestamp`: market timestamps in chronological order after the model's HTF confirmation anchor
- Optional `entryZone`: `{ type: "FVG" | "OB", low, high, retested: true }`. FVG and OB are optional confluence, not universal CRT requirements.
- `entryPrice` is required when no valid FVG/OB retest zone is supplied. Without a zone, the caller must provide an independently confirmed entry price from the selected entry method.
- Optional `currentPrice`, `mssSwingLow`, and `mssSwingHigh`

The engine always validates direction, MSS/displacement chronology, entry/stop geometry, targets, and minimum RR. If a valid FVG/OB zone is supplied, its retest and price location are checked. If no zone is supplied, an explicit entry price is mandatory and the zone-retest timestamp is not required. Missing entry confirmation remains WAIT.

**Important:** This change does not invent MPS or Model #1 triggers. The video-aligned adapter keeps both methods independent and returns WAIT until their exact source-specific entry rules are documented and implemented. The current candle-based LTF detector still derives FVG/OB retest evidence only; a method-specific detector must supply the explicit entry price when a setup uses neither zone.

## Optional context and risk settings

The caller may provide `nextBuySideLiquidity`, `nextSellSideLiquidity`, `dailyBias`, `weeklyContext`, `highImpactNews`, `rangeQuality`, and the explicit options already supported by `evaluateCRT`. Optional filters stay off unless selected; do not silently make daily/weekly bias or Tuesday reversal mandatory.

## Signal result and UI mapping

Render `signal` (`BUY`, `SELL`, or `WAIT`), `reason`, `setup`, `entry`, `stopLoss`, `targets.tp1/tp2/tp3`, `rr`, and `entryZone` exactly as returned. Clearly label output as demo analysis / signal-only. Do not translate WAIT into a trade.

## Integration gate

Before wiring the website selector, implement and test a separate adapter that:
1. Maps website candle timestamps without changing their meaning.
2. Uses only completed candles and explicitly assigned candle roles.
3. Validates the selected mode/timeframe pair.
4. Calls the CRT engine with the correct model-specific evidence.
5. Publishes CRT results in a separate state namespace.
6. Has synthetic tests for each of the six models, missing data, invalid chronology, invalid timeframe pairs, and BUY/SELL/WAIT outcomes.

The independent HTF sequence detector, CRT-only LTF evidence detector, browser-compatible engine/adapter exports, website CRT selector, and isolated demo signal panel now exist on the review branch. When enabled, the scanner requests the selected CRT HTF/LTF feeds; only completed candles are passed to the adapter, and the panel requires exactly one explicitly selected market. Pivot widths and displacement body/range ratio must be entered explicitly; missing values return WAIT. The panel remains separate from APA/SMC/ICT. No MT5 EA wiring, merge, or deployment is included.
