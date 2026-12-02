# ICT independent multi-timeframe outcome replay — research only

## Purpose
Compare ICT-style sequence outcomes independently on M1, M5, M15, M30 and H1 using the existing 2025 XAUUSD BID M1 research source. This is a research comparison, not a production timeframe hierarchy.

## Method
- Each of the 12 calendar-month CSVs is downloaded and processed independently.
- Before aggregation, apply the existing DST-aware XAU/USD baseline session mask (America/New_York Sunday 18:00 to Friday 17:00, daily 17:00–18:00 break). Preserve flat candles during open hours; exclude closed-session minutes. Holiday-specific closures are not modelled.
- M1 is the existing baseline. Higher timeframes are built from UTC epoch-aligned complete contiguous M1 buckets only; no filling or interpolation; flat candles are retained.
- Setup formation uses `maximumSetupAgeBars`; forward trade outcome scoring uses a separate, mandatory `maximumHoldBars`. The runner rejects configs that omit the holding horizon. Neither value silently substitutes for the other. Any timeframe-specific elapsed-time conversion must be explicitly supplied and reported; it is a research choice, not an owner-approved production rule.
- Each timeframe runs its own sweep diagnostics, sequence audit and conservative 2R outcome replay. There is no cross-timeframe signal confirmation, no D1/H4 input and no top-down production inference.
- Costs are compared at 0, 0.20 and 0.50 illustrative price units, matching the earlier M1 sensitivity study.
- Monthly reports are aggregated only after each month has been replayed independently.

## Interpretation gate
Do not choose a winner based only on win rate. Review sample size, completed sequences, scored trades, censored/rejected trades, expectancy at plausible costs, monthly stability and the limitations of the source. A timeframe with too few trades is inconclusive, not a failure or a win.

## Known limitations
- Detector thresholds are exploratory proxies, not fully owner-approved ICT entry rules.
- The mirrored public XAUUSD BID history has unauthenticated provenance and is not confirmed as the user's broker feed.
- The baseline session mask does not model holiday-specific closures; validate the actual broker's trading calendar before interpreting outcomes.
- No executable ASK-side spread, commission or slippage model is included.
- Illustrative price-unit costs are not broker-calibrated.
- Research flags remain in the raw replay. The earlier flagged-path sensitivity study is a separate diagnostic and did not perform a full counterfactual detector rerun.
- D1/H4 are context-only by owner decision; this replay isolates entry timeframes and does not test the D1/H4 context gate.

## Safety
Research-only. No changes to ict-engine.js, app.js, APA/SMC/CRT engines or live trading settings. No merge, deployment or order execution. Preserve DEMO MODE and all demo-only guardrails.
