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

Website market candles currently use normalized OHLC records with an `epoch` timestamp. Before passing a candle to CRT, the future adapter must map:

- `open`, `high`, `low`, `close` → same numeric fields
- `epoch` → `timestamp` (preserve the source unit; the engine accepts epoch seconds, milliseconds, ISO strings, and Date values)

Never substitute a candle's arrival/receive time for its market timestamp. All role-assigned candles must be completed candles, not an updating live candle.

## Required model evidence

Every model supplies `reference` and `sweep`, plus the model-specific sequence below:

| Model | Additional HTF evidence |
|---|---|
| `CLASSIC_3_CANDLE` | `distributionCandle` — completed directional Candle 3 |
| `TWO_CANDLE` | No third HTF candle; sweep candle closes strictly back inside |
| `INSIDE_BAR` | `insideBar` — completed candle contained within the reference range |
| `MULTIPLE_INSIDE_CANDLES` | `insideCandles` — at least two completed candles, each inside the original reference range |
| `MULTIPLE_CANDLE` | `distributionCandles` — at least two completed distribution candles after the sweep |
| `TIME_BASED_SESSION` | `distributionCandle` for `SESSION_SWEEP`; Monday reference, Tuesday sweep, and Wednesday/Thursday distribution for `TUESDAY_REVERSAL` |

For Time-Based/Session, `options.sessions` is the canonical selected session list. Valid New York wall-clock names are `ASIAN`, `LONDON_OPEN`, `NEW_YORK_AM`, and `LONDON_CLOSE`. The default is London Open and New York AM. Session selection is a timing filter, not a standalone entry signal. Use IANA timezone `America/New_York` through the engine's session helpers.

## LTF confirmation payload

The LTF structure detector must provide explicit evidence; the engine does not calculate these fields from raw candles:

- `mss`: `BULLISH` or `BEARISH`
- `brokenSwingHigh` for bullish MSS or `brokenSwingLow` for bearish MSS
- `close`: completed LTF close beyond the broken swing
- `displacement`: boolean confirmation
- `mssTimestamp`, `displacementTimestamp`, `retestTimestamp`: market timestamps in chronological order after the model's HTF confirmation anchor
- `entryZone`: `{ type: "FVG" | "OB", low, high, retested: true }`
- Optional `entryPrice`, `currentPrice`, `mssSwingLow`, and `mssSwingHigh`

The engine validates the direction, chronology, entry-zone geometry, structural stop option, targets, and minimum RR. A missing confirmation remains WAIT.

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

The current website has no CRT selector or CRT market-data adapter. This contract is preparatory; no UI wiring, merge, or deployment is included.
