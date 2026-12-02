# ICT course-aligned research validator

Status: draft research validator only. It is not a broker signal engine and is not connected to the website, MT5, or order execution.

The new `ict-course-model.js` validator checks the complete course-recap order when every observation is explicitly supplied:

1. D1/H4 context and a pre-identified opposing liquidity draw.
2. A configured kill-zone observation.
3. A confirmed liquidity sweep/reclaim.
4. A body-close MSS and directional displacement.
5. A same-direction FVG and order block with a real overlapping price interval.
6. The overlap must be in discount for BUY or premium for SELL.
7. Entry must be a confirmed retest inside that overlap.
8. Stop must be beyond the sweep extreme; target must match the pre-identified opposing liquidity draw.

The validator returns WAIT for missing, contradictory, stale-by-explicit-invalidation, or out-of-order confirmations. It does not infer unresolved source definitions. Kill-zone windows, swing selection, order-block bounds, and liquidity-pool construction still need deterministic data definitions before historical scanning can use them safely. OTE remains optional and is not silently made mandatory.

This change deliberately does not replace or tune the prior exploratory MTF replay. That replay remains a baseline for comparison. A true course-aligned historical replay still requires a raw-candle detector that derives and records each context item without look-ahead, plus approved NY-time kill-zone windows. Until then, do not interpret these validator tests as a chart win rate.

Safety: DEMO MODE; DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED. No APA/SMC/CRT code, app integration, Worker, deployment, or broker-order path is changed.
