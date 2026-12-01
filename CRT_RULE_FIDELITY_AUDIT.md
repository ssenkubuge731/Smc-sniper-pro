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
