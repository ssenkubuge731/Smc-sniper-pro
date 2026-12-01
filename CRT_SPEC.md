# CRT Strategy Specification (Review Draft)

CRT is an independent, signal-only strategy. It must not share APA, SMC, or ICT decision state.

## Documented CRT model variants and implementation status
The supplied material identifies six CRT variants:
1. Classic three-candle AMD.
2. Two-candle.
3. Inside-bar.
4. Multiple inside candles.
5. Multiple-candle.
6. Time-based/session (including London, New York, and Tuesday reversal).

All six variants have implementation paths in this review engine: Classic three-candle AMD, Two-candle CRT, Inside-Bar CRT, Multiple-inside-candles CRT, Multiple-Candle CRT, and Time-Based/Session CRT. Time-Based/Session supports session-window sweeps and an explicitly selected Tuesday reversal sub-model. Unknown model names and session windows are rejected; models must not silently fall back to another variant. Daily bias, weekly range, and Tuesday reversal are optional filters/sub-models, not mandatory parts of the classic AMD sequence.

## Core three-candle AMD
1. Candle 1 is a completed reference candle. Its high/low define CRH/CRL; midpoint is equilibrium.
2. Candle 2 must be completed. A valid bullish manipulation wicks strictly below CRL and closes strictly inside the range. A valid bearish manipulation wicks strictly above CRH and closes strictly inside. A close on or outside either boundary invalidates the reversal. A sweep of both sides is ambiguous and WAIT.
3. Candle 3/distribution is not assumed from the sweep alone. It must be supplied as a completed candle with a timestamp strictly later than Candle 2, and Candle 2 must be later than Candle 1. Bullish setups require a bullish Candle 3 close; bearish setups require a bearish Candle 3 close. Then require LTF MSS, displacement, and a retest of a valid FVG or OB before BUY/SELL. LTF confirmation timestamps are mandatory and must follow Candle 3 in order: MSS, displacement, then retest (same timestamp is allowed only for adjacent confirmation events).

## Two-candle CRT
1. Candle 1 is the completed reference candle and defines CRH, CRL, and 50% equilibrium.
2. Candle 2 is the completed manipulation candle. For BUY it must sweep below CRL and close strictly back inside; for SELL it must sweep above CRH and close strictly back inside. A close on/outside the boundary invalidates the reversal; a double-sided sweep is ambiguous and WAIT.
3. No third HTF distribution candle is required. After Candle 2 closes, wait for LTF MSS in the sweep direction, displacement, then a retest of a valid FVG/OB. The LTF confirmation timestamps must occur after the sweep close and in order.
4. BUY follows a CRL sweep and bullish MSS; SELL follows a CRH sweep and bearish MSS.

## Inside-Bar CRT
1. Candle 1 is the completed reference candle and defines CRH, CRL, and 50% equilibrium.
2. Candle 2 must be a valid completed candle fully contained within Candle 1 high/low. It must not sweep either boundary.
3. Candle 3 or a later completed candle performs the manipulation: BUY requires a sweep below CRL and a close strictly back inside; SELL requires a sweep above CRH and a close strictly back inside. A double-sided sweep is ambiguous and WAIT; a close on/outside the boundary invalidates the reversal.
4. Require strict chronology Candle 1 < inside Candle 2 < sweep candle. Then wait for LTF MSS in the sweep direction, displacement, and a retest of a valid FVG/OB. LTF confirmation timestamps must follow the sweep candle close in order.
5. SL/targets and optional filters follow the common CRT rules below.

## Multiple-inside-candles CRT
1. Candle 1 is the completed reference candle and defines CRH, CRL, and 50% equilibrium.
2. At least two completed consolidation candles must remain fully inside Candle 1’s original high/low range. The supplied source material does not define a maximum count, so the engine does not invent one. Each candle is checked against the original reference range; no unconfirmed nested-containment rule is imposed.
3. A later completed sweep candle must occur after every inside candle. BUY requires a sweep below CRL and a close strictly back inside; SELL requires a sweep above CRH and a close strictly back inside. Double-sided sweeps are ambiguous; closes on/outside the boundary invalidate.
4. After the sweep candle closes, require LTF MSS in the sweep direction, displacement, then FVG/OB retest. Confirmation timestamps must follow the sweep in order.
5. SL, targets, session filters and risk checks use the common CRT rules below.

## Multiple-Candle CRT
1. Candle 1 is the completed reference candle and defines CRH, CRL, and equilibrium.
2. A later completed manipulation candle must sweep one boundary and close strictly back inside. A double-sided sweep is ambiguous; a close on/outside the boundary invalidates.
3. Distribution/expansion must then develop across at least two completed candles. The sequence must be chronological after the sweep and show directional progress from the first distribution candle open to the final distribution candle close. The source notes do not define an exact candle count, maximum duration, or numeric expansion threshold; the engine therefore uses no maximum count or invented distance threshold.
4. Only after the final distribution candle closes does the LTF confirmation sequence begin: MSS in the sweep direction, displacement, then FVG/OB retest. All LTF confirmation timestamps must follow the final distribution candle in order.
5. BUY follows a CRL sweep; SELL follows a CRH sweep. Common SL/TP, RR, and session filters remain in force.

## Time-Based/Session CRT
- If no explicit reference is supplied, the adapter selects the first completed HTF candle whose OPEN timestamp falls inside the selected New York session on the latest available session date. That candle defines CRH/CRL and 50% equilibrium. An explicit reference remains authoritative. This is the user-approved Candle 1 selection rule; it is a single-candle reference, not an inferred multi-candle session range.
- `SESSION_SWEEP`: manipulation candle must occur in the selected New York session window (default London Open or New York AM), followed by a directional completed Candle 3 and the common LTF confirmation sequence.
- New York wall-clock windows: Asian 20:00–00:00 (accumulation context), London Open 02:00–05:00, New York AM 07:00–10:00, London Close 10:00–12:00. IANA America/New_York handles EST/EDT. Asian and London Close are not default entry windows; select them explicitly.
- `TUESDAY_REVERSAL`: Monday reference range, Tuesday sweep during selected London/New York window, then directional distribution on Wednesday or Thursday. LTF MSS, displacement, and retest timestamps must all follow the completed distribution candle; earlier confirmations are rejected. This sub-model must be selected explicitly.
- Tuesday reversal is optional, not mandatory for other CRT models. Exact session-range candle construction and extra weekday filters remain unspecified.

## Partial profit-taking (research rule update)
- Close 50% of position size when price reaches +1R from entry.
- Keep the remaining 50% open toward the selected subsequent target(s); the current outcome research keeps the original structural stop unchanged because the supplied material does not specify a break-even move.
- If a selected target is below +1R, that target is reached before the partial milestone and the scenario closes the full position there.
- If the +1R milestone and stop are touched within the same OHLC candle, intrabar order is unknowable; the research model conservatively counts stop-first and does not credit the partial.
- This partial-exit rule is signal/backtest documentation only. It does not implement broker position management.

## Entry and risk
- Classic three-candle: BUY/SELL requires the directional completed Candle 3 plus LTF MSS + displacement + FVG/OB retest.
- Two-candle: BUY after CRL sweep or SELL after CRH sweep, then LTF MSS + displacement + FVG/OB retest; no Candle 3 is required.
- Inside-Bar: Candle 2 must remain inside Candle 1; Candle 3/later must sweep CRL (BUY) or CRH (SELL), close back inside, then LTF MSS + displacement + FVG/OB retest.
- Multiple-inside-candles: at least two candles remain inside Candle 1’s original range; a later sweep candle must close back inside, then LTF MSS + displacement + FVG/OB retest.
- Multiple-Candle: after the sweep candle closes back inside, at least two completed candles must develop directional distribution; LTF MSS + displacement + FVG/OB retest follows the final distribution candle.
- Time-Based/Session: selected NY session sweep, directional Candle 3, then LTF MSS + displacement + FVG/OB retest. Tuesday reversal aggregates completed Monday HTF candles into Monday high/low, requires a Tuesday sweep/reclaim during the selected NY session, then a directional completed Wednesday/Thursday distribution candle before LTF confirmations.
- Default entry is the midpoint of the retested zone (or supplied entry price).
- Default SL is beyond the manipulation candle extreme. Optional qualified MSS swing stop is configurable.
- TP1 = reference range equilibrium; TP2 = opposite reference extreme; TP3 = next external liquidity if supplied.
- Default minimum reward/risk is 2.0. Otherwise WAIT.

## Time and optional filters
- A configured kill-zone check is mandatory by default. Supported session windows are Asian accumulation 20:00–00:00, London Open 02:00–05:00, New York AM 07:00–10:00, and London Close 10:00–12:00, all in New York wall-clock time. The default entry windows remain London Open and New York AM; Asian is context/accumulation unless explicitly selected, and the selected sessions remain configurable. Use `options.sessions` as the single canonical session selection for both Time-Based/Session validation and the general kill-zone filter. The legacy `sessionNames` input is accepted only when `options.sessions` is absent. Prefer `killZoneTimestamp` (the manipulation candle timestamp) and validate it against that canonical selection; when no timestamp is supplied, an adapter may pass `killZoneValid: true` only after validating the session upstream. Invalid or empty session selections fail closed. It may be explicitly disabled only for controlled backtests (`requireKillZone: false`). Session windows are defined in New York wall-clock time using IANA America/New_York, so EST/EDT is automatic: Asian 20:00–00:00, London Open 02:00–05:00, NY AM 07:00–10:00, London Close 10:00–12:00. Start is inclusive and end is exclusive.
- User-facing Kampala/EAT display must convert from the actual New York date; do not hardcode one EAT offset year-round.
- Daily bias, weekly context, Tuesday reversal, key-level confluence, range quality, and news avoidance are optional inputs/filters, not requirements of the base pattern.
- The execution session filter is configurable; it must not be hardcoded to NY AM.

## Modes and timeframe pairings
- Only Scalping and Intraday are supported. Swing trading is not part of CRT; any SWING mode or swing timeframe selection must return WAIT.
- Scalping: M15→M1; H1→M5.
- Intraday: H4→M15/M5; D1→H1/M15.
- The engine exports `validateCRTTimeframePair(mode, htfTimeframe, ltfTimeframe)` and rejects unsupported mode/timeframe combinations. When a mode or timeframe is supplied to `evaluateCRT`, the complete selection must pass this validator; invalid selections return WAIT with `CRT_TIMEFRAME_PAIR_NOT_APPROVED`.
- Pairing validation does not auto-select timeframes or fetch market data. The website/EA integration must select an approved pair and verify symbol data availability separately.

## Safety and scope
- DEMO / SIGNAL-ONLY. No broker order, close-position, or live-trading API calls.
- No integration into the live strategy selector in this first review step.
- Do not alter APA, SMC, ICT, Cloudflare workers, broker connections, or deployment settings.
## Historical trade-outcome research (review workflow)
- The separate crt-backtest.js module accounts for target outcomes using completed OHLC candles only. It is research tooling and does not alter the CRT signal engine or website/EA execution.
- tests/crt-xauusd-outcome-backtest.mjs scans the 2025 XAUUSD raw-spread archive across available approved timeframe pairs: M15→M1 and H1→M5 Scalping; H4→M15/M5 and D1→H1/M15 Intraday. H4 bars use complete consecutive UTC-aligned H1 groups; D1 bars aggregate at least 20 available H1 candles per UTC date to tolerate forex maintenance gaps.
- Six CRT variants are tested independently. The scanner deduplicates repeated rolling-window detections to at most one counted trade per model/timeframe-pair/sweep timestamp.
- The LTF scan must find a completed lower-timeframe sweep/reclaim candle inside the HTF sweep candle; its close timestamp is used for the session filter. LTF confirmation chronology is anchored after the HTF anchor candle closes, not when it opens. Entry uses the CRT engine's midpoint of the retested FVG/OB. If the retest/entry candle also touches the stop or target, that bar is classified ambiguous and conservatively stop-first; otherwise outcome scanning starts on the next completed LTF candle.
- Each target is an independent single-target scenario with the structural stop still active. TP1, TP2 and TP3 are not modeled as partial exits in one combined position. TP3 is unavailable unless an external liquidity price is explicitly provided; the historical archive scan does not invent one.
- If an OHLC candle touches stop and target in the same bar, or the entry candle also touches stop/target, classify it as ambiguous and conservatively count stop-first (-1R). Open trades are marked separately at the research horizon or data end and excluded from resolved win-rate/expectancy.
- Research-only assumptions: LTF pivot left/right 2/2, displacement body/range 0.60; confirmation windows default to 2h Scalping/6h Intraday, with H4→M15 12h, D1→M15 24h, and D1→H1 48h; holding horizons are 24h Scalping and five calendar days Intraday. These values are not approved permanent CRT strategy rules.
- Session gating uses New York London Open and NY AM windows. Historical news, commissions, swap, slippage, latency, spread conversion and the user's broker feed are not available; reported results are gross OHLC price outcomes, not net tradable returns.
- The GitHub workflow is review-branch-only. Its output must be read from the actual workflow logs; a successful run means the backtest completed, not that CRT is profitable or ready to deploy.