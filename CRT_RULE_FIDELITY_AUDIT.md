# CRT Rule-Fidelity Audit (Review Draft)

Branch: `review/crt-independent-engine-20261128`
Scope: compare the current independent CRT engine and market adapter against `CRT_SPEC.md` and `CRT_INTEGRATION_CONTRACT.md`. This is a review artifact only; it does not authorize merge, deployment, broker connection, or order execution.

## Confirmed mismatch fixed

### Two-Candle model incorrectly required a third HTF candle

- Specification: Two-Candle CRT uses Candle 1 as the reference and Candle 2 as the sweep/reclaim. No third HTF candle is required.
- Previous adapter behavior: `detectCRTSequence` rejected all models when fewer than three completed HTF candles were available.
- Correction: the minimum completed HTF candle count is now two for `TWO_CANDLE`; other models retain the three-candle initial minimum and their own model-specific sequence checks.
- Regression: added a fixture containing exactly two completed HTF candles and asserted that the Two-Candle sequence is detected.
- Status: implementation and regression added; CI verification pending.

## Confirmed issue fixed on the review branch

### LTF confirmation anchor now uses the HTF candle close boundary

- Specification: LTF MSS, displacement, and retest must occur after the model's HTF confirmation anchor candle has closed.
- Correction: the adapter derives the close boundary from the selected approved HTF duration (M15, H1, H4, or D1), using the candle's open timestamp. It passes the same close-boundary anchor to both the LTF detector and engine chronology validation.
- The first LTF candle opening exactly at the HTF close boundary is eligible; evidence timestamped before that boundary is rejected. Unknown/unavailable boundaries fail closed with WAIT.
- Regression coverage: exact-close acceptance, pre-close MSS rejection, explicit anchor rejection, all model anchor-role preparation, and Tuesday reversal confirmations beginning only after the completed distribution candle.
- Status: implementation and regression tests passed in GitHub Actions run `46527567431` (CRT LTF detector, CRT market adapter, and 129-test suite).

## Partial-profit rule implemented in research outcome accounting

- Added a separate outcome resolver: realize 50% at +1R, then evaluate the remaining 50% against the selected target with the original structural stop unchanged.
- When the selected target is below +1R, the target closes the full scenario before the partial milestone.
- Stop-before-partial remains -1R; stop after partial results in 0R net (the +0.5R realized offsets the -0.5R runner); reaching a 2R target after partial yields +1.5R total.
- OHLC candles that touch the stop and +1R in the same bar are conservatively stop-first; partial is not credited.
- This is backtest outcome accounting, not execution/position-management code. Thresholds and stop-buffer assumptions remain unchanged.

## Assumptions intentionally not promoted to permanent rules

- LTF pivot widths and displacement body/range ratio remain explicit research/configuration inputs, not inferred permanent video rules.
- OB detection remains a documented conservative heuristic, not a claim that it exactly reproduces every supplied video.
- The historical cost scenarios remain illustrative price-unit sensitivity only, not broker spread/commission modelling.
- The six model result samples overlap; they must not be treated as independent strategy portfolios.

## Safety boundary

CRT remains independent, demo-only, and signal-only. No broker order execution, position management, live trading, merge, or deployment is authorized by this audit.


## Historical entry-candle audit (2026-12-01)

### Verified implementation behavior

- The backtest locates the completed retest candle by the detector's `retestTimestamp` and passes that candle as `entryCandle` to the outcome resolver.
- The entry price is the engine-provided midpoint of the retested FVG/OB zone (or an explicitly supplied detector entry price).
- Outcome scanning begins strictly after the retest candle timestamp. Its later OHLC is never used to determine a target/stop exit after entry.
- The resolver classifies the retest candle as `AMBIGUOUS_ENTRY_BAR_STOP_FIRST` if its full OHLC range touches the structural stop, target, or (for partial accounting) the +1R milestone. It conservatively credits no partial profit and reports -1R.
- This is deliberately conservative because OHLC does not reveal whether the zone-entry touch occurred before or after those other levels within the same candle. The retest candle may also contain price movement before the entry touch; without tick/sequence data the order cannot be reconstructed.

### Audit conclusion / next research action

- Do not silently discard ambiguous retest candles or reinterpret their intrabar sequence as profitable.
- Report clean, ambiguous, invalid, and late/missed retest entries separately. A late-entry category requires a documented distance/price rule and is not currently an approved CRT rule; do not invent a cutoff.
- Compare sweep-extreme and MSS-structure stops only on the same eligible sample, and publish both clean-only and conservative ambiguity-inclusive outcomes.
- Historical OHLC can establish candle-level touches, not the actual fill sequence, executable bid/ask, or broker fill. Tick-level data is required to resolve intrabar order reliably.
- No signal-engine rule or stop placement was changed as a result of this audit.

Status: code inspection completed; entry classification refinement and clean-sample reporting remain pending. Review only; no merge/deployment/execution.


## Stop-distance and workflow freshness audit (2026-12-01)

- Inspected the existing historical outcome workflow run `46593154338`; its outcome-backtest job completed successfully, including code check, outcome-accounting tests, and the XAUUSD historical scan.
- Important freshness limitation: this successful run predates the current entry-classification reporting change on commit `5cc25e0`. It therefore verifies the older outcome report, not the new clean-entry/conservative split. The current commit has successful SMC synthetic and daily-health workflows, but no CRT historical backtest run was found associated with it.
- Existing older-run stop-risk quantiles (Gold price units, sweep-extreme stop):
  - M15→M1 scalping: median risk distance ranged about 1.19–1.53 across models; maxima ranged 6.07–16.09.
  - H4→M15 intraday: maxima reached 16.09; median ranged 3.37–11.90 across model samples.
  - H4→M5 intraday: maxima reached 15.18; median ranged 4.22–11.90.
  - D1→H1: Two-Candle maximum 76.9635 and Multiple-Candle maximum 44.6435; very wide structural risks require manual review and are not presumed executable.
  - D1→M15: Two-Candle maximum 69.688; also requires manual review.
- These are raw price distances, not normalized by broker tick value or account risk. No arbitrary stop-width rejection threshold was introduced.
- Next verification: rerun the historical scan on the current branch head so clean/ambiguous counts and clean-only expectancy are actually emitted; then investigate the flagged wide-stop samples using their underlying reference/sweep/entry geometry and compare same-trade MSS stop alternatives where available.
- No CRT strategy rule, stop rule, or threshold was changed. Review only; no merge, deployment, or order execution.


## Video-filter and timeframe correction (2026-12-03)

- Removed the video-aligned adapter's unconditional kill-zone, daily-bias, and key-level option forcing. Session timing, daily bias, and key-level confluence are now opt-in filters; if kill-zone timing is explicitly enabled, a real manipulation timestamp is required and validated. The video-profile's explicit reference selection, HTF directional alignment, pullback, and point-of-interest evidence remain required because they are shown in the reviewed optimization process.
- Reconciled the approved timeframe matrix with the user's saved pairings: Scalping M15→M1 and H1→M5; Intraday H4→M15/H1 and D1→H1/H4. Updated engine validation, contract/specification, synthetic pair tests, and the XAUUSD outcome scanner pair list.
- MPS and Model #1 remain blocked pending exact trigger documentation; no entry rules were invented.
- Review-only; no merge, deployment, broker connection, or order execution.
