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

## Confirmed issue still requiring correction

### LTF confirmation anchor uses the HTF candle OPEN timestamp, not its close boundary

- Specification: LTF MSS, displacement, and retest must occur after the model's HTF confirmation anchor candle has closed.
- Current adapter behavior: `evaluateCRTFromCandles` passes `anchor.timestamp` to the LTF detector. The detector includes LTF candles whose timestamps are later than that open timestamp.
- Risk: LTF evidence formed while the HTF anchor candle was still developing can be accepted as post-close confirmation. The current test named `closeAnchoredWait` supplies an explicit candle timestamp but does not establish its actual close boundary, so it does not fully prove close-time enforcement.
- Required correction: derive or receive a trustworthy HTF close timestamp for the selected timeframe and anchor candle; filter LTF candles from that close boundary; pass the same boundary into engine chronology validation. If the boundary cannot be established, fail closed with WAIT.
- Required regression: for each anchor model family (sweep-anchored, distribution-anchored, and Tuesday-reversal), provide an LTF MSS before the HTF close and assert WAIT; then provide a valid sequence beginning at/after the HTF close and assert that the chronology gate accepts it.
- Status: open; no signal-engine change made for this issue yet.

## Assumptions intentionally not promoted to permanent rules

- LTF pivot widths and displacement body/range ratio remain explicit research/configuration inputs, not inferred permanent video rules.
- OB detection remains a documented conservative heuristic, not a claim that it exactly reproduces every supplied video.
- The historical cost scenarios remain illustrative price-unit sensitivity only, not broker spread/commission modelling.
- The six model result samples overlap; they must not be treated as independent strategy portfolios.

## Safety boundary

CRT remains independent, demo-only, and signal-only. No broker order execution, position management, live trading, merge, or deployment is authorized by this audit.
