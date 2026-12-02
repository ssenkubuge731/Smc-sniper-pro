# ICT XAUUSD 2025: reconciliation of three BID/ASK M1 discrepancies

**Status:** diagnostic only; no clean replay dataset approved  
**Scope:** compare the three minute bars previously flagged by the 26-hour direct-feed audit. Recompute each direct BID/ASK OHLC from the raw direct ticks retained in the forensic artifact, then quantify the mirror-minus-direct differences.

## Evidence and method

Source evidence is the complete forensic artifact `ict-ohlc-mismatch-forensics.json` from the direct-feed mismatch-forensics workflow (run `46834258567`, artifact `15580878545`). It identifies the source as Dukascopy public hourly BI5 direct ticks versus mirrored BID/ASK M1 CSV.

For each minute and side, OHLC is recomputed from the tick sequence in timestamp order:
- Open = first tick price in the minute.
- High = maximum tick price in the minute.
- Low = minimum tick price in the minute.
- Close = last tick price in the minute.

The recomputed values match the artifact's reported direct OHLC for all six side/minute combinations. This confirms internal consistency of the retained tick sample and aggregation for these three records; it does not establish which feed is authoritative for the user's broker.

## Reconciliation

### 1. 2025-03-07 01:51 UTC — 14 direct ticks

| Side | Direct O/H/L/C | Mirrored O/H/L/C | Mirror minus direct O/H/L/C |
|---|---|---|---|
| BID | 2908.025 / 2908.145 / 2907.965 / 2907.995 | 2908.435 / 2908.435 / 2908.435 / 2908.435 | +0.410 / +0.290 / +0.470 / +0.440 |
| ASK | 2908.555 / 2908.675 / 2908.425 / 2908.525 | 2908.955 / 2908.955 / 2908.955 / 2908.955 | +0.400 / +0.280 / +0.530 / +0.430 |

**Observed:** direct ticks show movement, while the mirror reports one repeated price for the entire minute on both sides. The direct tick range is 0.180 BID and 0.250 ASK. The mirror values do not equal the direct open, high, low, or close.

**Classification:** material source disagreement; likely mirror-side stale/flat representation is a hypothesis only, not proven root cause.

### 2. 2025-03-07 01:53 UTC — 129 direct ticks

| Side | Direct O/H/L/C | Mirrored O/H/L/C | Mirror minus direct O/H/L/C |
|---|---|---|---|
| BID | 2906.895 / 2907.005 / 2906.525 / 2906.755 | 2907.435 / 2907.435 / 2906.525 / 2906.755 | +0.540 / +0.430 / 0.000 / 0.000 |
| ASK | 2907.425 / 2907.535 / 2907.055 / 2907.285 | 2907.965 / 2907.965 / 2907.055 / 2907.285 | +0.540 / +0.430 / 0.000 / 0.000 |

**Observed:** mirrored low and close equal the direct reconstruction, but mirrored open and high are elevated (open +0.540, high +0.430 on both sides).

**Classification:** partial OHLC disagreement. Matching low/close does not validate the bar's open/high.

### 3. 2025-04-16 14:16 UTC — 299 direct ticks

| Side | Direct O/H/L/C | Mirrored O/H/L/C | Mirror minus direct O/H/L/C |
|---|---|---|---|
| BID | 3310.435 / 3310.555 / 3306.985 / 3309.905 | 3310.435 / 3311.265 / 3306.985 / 3309.905 | 0.000 / +0.710 / 0.000 / 0.000 |
| ASK | 3311.075 / 3311.195 / 3307.715 / 3310.805 | 3311.075 / 3311.905 / 3307.715 / 3310.805 | 0.000 / +0.710 / 0.000 / 0.000 |

**Observed:** open, low and close match; mirrored high is +0.710 on both BID and ASK.

**Classification:** isolated high-field disagreement affecting both sides equally.

## Findings

1. All three mismatch records are reproducible from the direct tick arrays in the forensic artifact: recomputed direct OHLC equals the artifact's direct OHLC.
2. The mismatch patterns differ: the first is a fully flat mirrored bar against moving direct ticks; the second has incorrect mirrored open/high; the third has an incorrect mirrored high only.
3. The equal BID/ASK offsets in records 2 and 3 are noteworthy, but do not identify the cause. No evidence here proves timezone conversion, bid/ask field mapping, aggregation defect, or a particular upstream vendor fault.
4. The direct feed and mirror are separate public data paths. Neither is confirmed as the user's broker's executable XAUUSD feed. A tick reconstruction match is not broker validation.

## Replay/data policy

- Preserve the original mirrored BID/ASK CSVs unchanged.
- Preserve the direct BI5-derived values and raw forensic artifact unchanged.
- Do not overwrite, normalize, interpolate, or silently replace any OHLC field.
- Do not remove these minutes from the primary historical data.
- A future research-only derivative may mark these exact minutes as `SOURCE_DISAGREEMENT`, retaining both source values and provenance. Any exclusion/sensitivity replay must be a separate, versioned dataset and must be reported alongside the unfiltered baseline.
- Do not call the derivative a clean or broker-validated dataset.

## Next gate

Before ICT multi-timeframe outcome replay, choose and document a research-data policy that retains both source versions and compares at least:
1. original mirrored data unchanged;
2. a separately versioned sensitivity set that flags (rather than silently edits) the three disputed minutes and all 103 mirror-only minutes.

Also obtain broker-specific historical BID/ASK data or a verified broker feed if the intended performance claim is about that broker. Until then, results remain feed-specific research estimates.

**Safety:** review branch only. No strategy logic changes, no order execution, no live trading, no merge and no deployment. Preserve `DEMO MODE` and `DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED`.
