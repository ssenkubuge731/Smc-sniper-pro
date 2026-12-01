# ICT Independent Strategy Specification (Review Draft)

## Status and safety
- Status: review draft; not approved for production use.
- ICT is an independent strategy engine. It must not borrow, mutate, or overwrite APA, SMC, or CRT signals, state, settings, or calculations.
- Signal-only and demo monitoring only. No broker APIs, order placement, position management, or execution.
- Preserve the application safety guards: DEMO MODE; DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED.
- Do not merge, deploy, connect to the website selector, or connect to the MT5 EA until the strategy rules and regression tests are reviewed and explicitly approved.

## ICT concepts to model
The engine should represent and explain these concepts independently:
1. Liquidity pools and targets, including equal highs/lows and prior session/day/week highs/lows when supplied by market data.
2. Liquidity sweeps and the distinction between a wick through a level and a confirmed close/reclaim.
3. Market Structure Shift (MSS) and directional structure confirmation.
4. Displacement: directional expansion away from the swept area/structure, with measurable criteria to be specified.
5. Fair Value Gaps (FVG) and Inverse Fair Value Gaps (IFVG), including formation, mitigation/retest, invalidation, and direction.
6. Premium/discount dealing-range context and equilibrium.
7. Optimal Trade Entry (OTE) as a retracement area; exact fib range and anchor rules remain to be specified.
8. London and New York session timing / kill zones, including daylight-saving transitions.
9. Entry confirmation, invalidation, and stop-loss / take-profit planning.

## Signal requirements
- Return BUY, SELL, or WAIT with explicit reason codes and human-readable reasoning.
- A directional signal must be supported by the configured ICT sequence; a liquidity touch alone is not an entry.
- Distinguish observed facts, optional filters, and missing data. Missing required data must produce WAIT, never an assumed confirmation.
- Validate chronological order of sweep, MSS, displacement, and entry confirmation.
- Reject stale or invalidated liquidity/imbalance zones.
- Prevent duplicate signals for the same setup and block contradictory simultaneous ICT directions for the same instrument/context.
- If risk/reward requirements are configured, calculate and report them transparently; do not invent a minimum R multiple before it is agreed.
- Explain the chosen entry zone, invalidation level, stop basis, targets, and relevant liquidity objective.

## Approved mode scope
- Scalping: supported mode; M1 and M5 are the approved timeframe set. Exact entry rules still require owner approval.
- Intraday: supported mode; M1, M5, M15, M30, and H1 are the approved timeframe set, matching the other intraday strategy coverage. Exact entry rules still require owner approval.
- Swing trading: not supported and must not appear as a selectable ICT mode.


## Proposed ICT baseline model (review only; not yet approved)
This is a conventional ICT-style starting framework to make the draft implementable. It is a proposal for owner review, not a claim that every ICT trader uses identical rules.

### Setup sequence
1. Establish the relevant dealing range and directional context from available higher-timeframe data. If the required range/context is unavailable or contradictory, return WAIT.
2. Mark meaningful external and internal liquidity: equal highs/lows, prior day/week highs/lows, and clearly formed session highs/lows. Do not treat every local pivot as an equally important target.
3. Wait for price to raid a relevant liquidity level. Record the exact level, sweep extreme, candle time, and whether price closes back through the level. A touch without a raid is not a sweep.
4. After the raid, require a market structure shift in the intended direction: a candle close through a pre-defined opposing swing point. The swing-point algorithm must be deterministic and configured; a wick-only break is not sufficient in this proposed baseline.
5. Require displacement accompanying or following the MSS. The move should show clear directional expansion and create a same-direction three-candle FVG. The quantitative displacement threshold remains configurable and unapproved.
6. Consider an entry only on a retracement into the qualifying FVG/OTE area, with price location consistent with premium/discount. Do not chase price if it never retraces; return WAIT.
7. Invalidate the setup if price violates the sweep extreme or the qualifying structure/zone according to the selected model. Record the invalidation reason.
8. Set the proposed protective stop beyond the sweep extreme (with a configurable buffer). Prefer targets at opposing, pre-marked liquidity; calculate R multiples from the actual entry and stop. Exact target sequencing and minimum R remain unapproved.

### FVG / IFVG interpretation
- Proposed standard bullish FVG: candle 1 high is below candle 3 low; the gap is the interval between those prices. Proposed bearish FVG: candle 1 low is above candle 3 high.
- Track direction, bounds, formation time, first touch/mitigation, fill status, and invalidation. A fully traversed or invalidated gap must not be presented as fresh.
- IFVG handling requires an explicit inversion rule (for example, a gap failing and then being reclaimed from the opposite side); exact close/confirmation requirements remain unapproved. Do not label an ordinary FVG retest as an IFVG.

### Premium / discount and OTE
- Proposed dealing-range model: use an explicitly selected, timestamped swing low and swing high; equilibrium is the 50% midpoint. For a bullish setup, prefer discount; for bearish, prefer premium.
- OTE is a retracement confluence inside the selected impulse leg, not an independent entry signal. Exact Fibonacci band and anchor-selection algorithm require approval.
- Never silently switch range anchors after a setup forms. If anchors are ambiguous, return WAIT.

### Sessions and timeframe use
- Scalping may evaluate M1 and M5 only; intraday may evaluate M1, M5, M15, M30, and H1 only. Do not add H4/D1 or a swing mode to ICT.
- Session windows must be timezone-aware and DST-safe. London/New York kill-zone windows are candidate filters only until the owner approves exact clock windows and timezone convention.
- Timeframe alignment may add confidence but must not allow a lower timeframe to overwrite a higher-timeframe invalidation. Conflicts or missing required candles produce WAIT.

### Signal discipline
- The complete proposed sequence is: relevant liquidity objective -> sweep -> MSS -> displacement -> qualifying FVG (and optional OTE/premium-discount confluence) -> retracement/entry trigger.
- No trade solely because an FVG, OTE level, kill zone, or liquidity level exists.
- Return WAIT when any required step is absent, occurs out of order, is stale, or is invalidated. Keep each confirmation traceable to candle timestamps and prices.

## Configuration requiring strategy-owner approval
The following are intentionally unspecified and must not be guessed:
- Approved ICT modes: scalping and intraday only. Swing trading is explicitly excluded.
- ICT Scalping timeframe set: M1 and M5.
- ICT Intraday timeframe set: M1, M5, M15, M30, and H1, matching the other intraday strategy timeframe coverage. ICT's signal logic remains independent.
- Exact liquidity-sweep and reclaim rules.
- MSS swing-point definition and confirmation rules.
- Quantitative displacement threshold.
- FVG/IFVG formation, mitigation, and invalidation rules.
- Premium/discount dealing-range anchors.
- OTE Fibonacci band and anchor selection.
- Exact London/New York kill-zone windows and timezone convention.
- Entry trigger and whether a retest is mandatory.
- Stop-loss placement, target selection, minimum risk/reward, and partial-exit rules.
- News filters, daily bias, weekly context, and other optional confluences.


## Current observation-pipeline lifecycle rules (review proposal; not owner-approved)
The raw-candle detector currently requires these explicit settings and does not supply defaults:
- `swingLookback`: symmetric pivot confirmation lookback.
- `liquidityTolerance`: maximum price distance for equal-high/low pool clustering.
- `displacementBodyRatio` and `minimumDisplacementRange`: displacement candle filters.
- `fvgInvalidationRule`: currently accepts only `CLOSE_BEYOND_FAR_EDGE`. A bullish FVG is invalidated by a candle close below its lower boundary; a bearish FVG by a close above its upper boundary. A wick alone does not invalidate.
- `setupInvalidationRule`: currently accepts only `CLOSE_BEYOND_SWEEP_EXTREME`. A BUY setup is invalidated by a later close below the sweep candle low; a SELL setup by a later close above the sweep candle high.
- `maximumSetupAgeBars`: positive integer; age is counted as candles after FVG formation. A setup remains within age at the exact limit and becomes stale only when the count exceeds it.

FVG interaction is reported as fresh, partially mitigated, or fully mitigated using the shared FVG interaction helper. An invalidation takes precedence over mitigation; setup invalidation takes precedence over FVG invalidation in the combined reason. These lifecycle labels are observations only and do not create an entry signal.

These exact definitions are implementation choices for testability, not claims about a universal ICT standard. They remain subject to strategy-owner review against the user's videos. Until approval, the pipeline must remain WAIT-only and disconnected from the website and MT5.

## Data and interface contract
- Inputs must be explicit and timestamped; accept Unix epoch seconds, epoch milliseconds, ISO timestamps, and Date values through one shared normalization rule.
- Return structured signal data with strategy=ICT, direction/signal, reason code, confirmations, relevant levels/zones, entry, invalidation, stop, targets, and risk/reward when calculable.
- Do not read or write APA/SMC/CRT internal state.
- Keep the engine pure and deterministic so synthetic fixtures can test it without broker connectivity.

## Required regression coverage before approval
- BUY / SELL / WAIT cases for each approved setup.
- Liquidity pool identification, sweep/reclaim, and false-sweep rejection.
- MSS direction and chronology.
- Displacement confirmation and failure cases.
- FVG and IFVG formation, retest/mitigation, stale-zone rejection, and invalidation.
- Premium/discount and OTE boundaries once their exact rules are approved.
- London/New York kill-zone boundaries and DST transitions.
- Entry, stop, targets, invalidation, and risk/reward calculations.
- Missing data, malformed candles, out-of-order timestamps, duplicate signals, and conflicting signals.
- Timeframe independence and proof that APA, SMC, and CRT behavior/files remain unchanged.
- Safety assertions proving signal-only behavior and no order-execution path.

## Review gate
This document is a requirements checklist, not a claim that every ICT concept has a single universally accepted definition. The strategy owner must approve the unresolved configuration rules (ideally against supplied trading videos) before implementation can emit actionable ICT signals. Until then, the ICT engine must remain WAIT / unimplemented for unresolved setups.

## Owner-supplied source rules (images and four videos; review draft)

The following rules are transcribed from the strategy-owner's supplied images/videos. They take precedence over generic assumptions when they are explicit. Where the source does not define a measurable algorithm, keep the feature observational / WAIT-only until clarified.

### Inverse Fair Value Gap (IFVG)
- A valid three-candle FVG must exist before an IFVG can form. The source describes it as a legitimate imbalance created by strong displacement, with a clear non-overlapping three-candle structure.
- Confirm inversion only when a candle BODY closes decisively through the gap. A wick through the gap, partial touch, or mere contact is not confirmation.
- A bullish FVG that is decisively body-closed below flips to a bearish IFVG; a bearish FVG decisively body-closed above flips to a bullish IFVG.
- After inversion, treat the gap as a potential opposite-direction PD array. The source sequence is liquidity collection -> displacement -> FVG failure/inversion -> retracement into IFVG -> continuation toward opposing liquidity.
- The source recommends combining IFVG with a liquidity sweep, strong displacement, higher-timeframe narrative, and correct kill-zone/session timing. These are confluences; exact mandatory/optional status still needs owner confirmation.

### Balanced Price Range (BPR)
- A BPR is the overlap between a bullish FVG and a bearish FVG. Record the overlapping interval as the BPR; do not label two non-overlapping gaps as a BPR.
- Mark the BPR high, low, and midpoint/equilibrium.
- Observe price behavior beyond the range for directional clues. A revisit can act as a reaction/mitigation/continuation reference.
- The source says movement through the midpoint can indicate a deeper move or that the balance is no longer holding. This is a warning/context observation, not a standalone entry signal.
- BPR is one of the supplied entry models when combined with a liquidity sweep.

### Liquidity, Power of Three, FVG quality, and order blocks
- The supplied introductory video teaches liquidity pools, including buy-side and sell-side liquidity, and illustrates liquidity building around highs/lows before a raid. Exact pool-clustering tolerance and sweep/reclaim candle rules are not specified by the video.
- The Power of Three sequence shown is accumulation -> manipulation -> distribution/expansion. Treat it as a narrative/context model; do not infer a trade solely from a phase label.
- FVG quality guidance: prefer unmitigated gaps; gap size matters; an FVG after a break of structure is highlighted as higher probability. These are ranking/confluence observations, not quantified thresholds.
- An order block must be associated with an imbalance; the video explicitly warns that not every strong move creates a valid order block. Exact candle-selection, zone bounds, and invalidation rules are not specified.
- The breaker-block video illustrates a liquidity raid, subsequent structure shift/displacement, and a return to the breaker area. Wait for the retest/reaction; do not enter merely because a breaker zone has been drawn. Exact breaker candle-selection and invalidation rules remain unspecified.

### Five source-supplied ICT entry models
The supplied entry-model video lists five distinct combinations:
1. Liquidity sweep + MSS + FVG.
2. Liquidity sweep + BPR.
3. SMT divergence + MSS + IFVG.
4. SMT divergence + MSS + breaker block.
5. Liquidity sweep + MSS + breaker block + FVG.

Treat these as separate setup families with separate confirmation traces and regression fixtures. Do not require every concept in all five models. The video labels a 1:2 risk-to-reward ratio for the illustrated models; use 1:2 as the source-stated planning target for these examples, but do not claim the video defines the exact stop anchor, target anchor, partial exits, or whether 1:2 is a hard rejection threshold in every market/mode.

### Source gaps that remain unresolved
- Exact equal-high/low tolerance and the precise sweep wick/close/reclaim criteria.
- Deterministic MSS swing selection and close confirmation details.
- Quantitative displacement/body-size threshold.
- Exact SMT instrument-pair selection, comparison window, and divergence confirmation.
- Exact FVG size threshold and what qualifies as "strong" displacement.
- BPR overlap minimum/edge handling and midpoint-cross confirmation details.
- Order-block candle selection, bounds, mitigation, and invalidation.
- Breaker-block candle/structure definition, retest trigger, and invalidation.
- Whether each model requires a higher-timeframe narrative and/or a session filter.
- Exact entry trigger, stop placement, target selection, and whether 1:2 is a minimum filter or an illustrative target.
- Exact OTE band, fib anchors, session windows/timezone, and model-specific timeframe mapping.

Until these gaps are explicitly approved, newly supplied concepts may be detected and explained as observations, but unresolved entry models must remain WAIT-only. Preserve the independent ICT engine and all demo-only/no-order safety guards.
