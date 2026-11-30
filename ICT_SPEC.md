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