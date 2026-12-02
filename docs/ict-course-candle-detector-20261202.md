# ICT raw-candle course detector — review draft

Status: experimental detector and regression tests only. No app, MT5, Worker, broker, or order-execution integration.

The detector derives the following from chronological OHLC candles:
- confirmed swing pivots and equal-high/equal-low liquidity pools, using configured symmetric pivot lookback and price tolerance;
- a wick raid followed by a close/reclaim through a previously confirmed pool;
- a later body-close MSS through a pre-sweep opposing swing;
- later directional displacement using explicit configurable body/range thresholds;
- the last opposing candle before displacement as the order-block origin;
- a later three-candle directional FVG;
- a genuine shared OB/FVG price interval;
- premium/discount placement against the explicitly supplied mapped higher-timeframe dealing range;
- a later retest of the overlap with a directional close inside the configured kill-zone window;
- stop beyond the sweep extreme and target at the preidentified opposing liquidity draw.

## Fail-closed requirements

No signal is emitted. The result remains WAIT unless all detector inputs, HTF context, session timezone/windows, and confirmations are supplied and the separate course validator accepts the sequence. The course identifies four windows (Asian, London, New York AM, New York PM) and prioritizes London and New York AM, but it explicitly says exact clock times depend on timezone and instrument and must be confirmed. It does not publish fixed clock times in Chapter 22. Therefore the detector requires owner-approved America/New_York windows as configuration; it does not silently hard-code commonly circulated hours. The exact pivot rule, equal-level tolerance, displacement threshold, stop buffer, and higher-timeframe context selection are also explicit configuration inputs, not claimed to be universal ICT definitions. OTE remains optional and is not forced.

## Important replay limitation

This first detector is a chronological research pass, not yet a complete historical XAUUSD backtest. It still needs per-bar mapped HTF context/dealing-range derivation, approved America/New_York kill-zone windows, and a no-look-ahead replay harness that scores only the first eligible retest at the time it occurs. Do not report a win rate from these unit tests. Existing public BID history and unresolved BID/ASK cross-check mismatches remain separate data-quality limitations.

Safety: DEMO MODE; DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED.
