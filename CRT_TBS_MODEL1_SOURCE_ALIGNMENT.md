# CRT + TBS Model #1 source alignment (review only)

## Source interpretation

This add-on implements the entry method described in the supplied PDFs as a separate CRT entry path. It does not replace the existing classic CRT/AMD engine.

- **CRT candle (HTF):** completed reference candle defines CRH, CRL and 50% equilibrium. No dominant-body requirement is imposed on Candle 1; the dominant-body rule applies to the separate Model #1 candle.
- **Key level:** accept only the guide's named types: OB, FVG, OHP (Old High Purged) and OLP (Old Low Purged). The level must be explicitly identified and confirmed; no automatic invented POI.
- **HTF direction/context:** preserve the user's video gate: selected reference, aligned HTF direction, confirmed pullback, POI and MSS. A mismatch or missing item returns WAIT.
- **TBS:** lower-timeframe manipulation of the relevant CRT boundary, only after the HTF sweep candle has fully closed. The engine derives the close boundary from the selected HTF timeframe (or accepts an explicit `sweep.closeTimestamp`) and rejects missing or premature evidence; for BUY the candle trades below CRL and closes back above CRL, for SELL it trades above CRH and closes back below CRH. The TBS extreme anchors the stop.
- **Model #1:** after TBS, a completed directional candle with a dominant body and individually smaller upper/lower wicks. No ATR or percentage threshold is invented because the source gives none.
- **Trigger/entry:** wait for a later completed candle to close above Model #1 high for BUY, or below Model #1 low for SELL. Entry is that confirming candle's close; no anticipatory entry.
- **Targets:** TP1 is CRT 50% equilibrium; TP2 is the opposite CRT boundary. The guide's management illustration closes 50% at TP1, moves the remaining stop to breakeven, and closes the runner at TP2. This is returned as signal metadata only, not broker position management.
- **Risk gate:** stop is beyond the TBS extreme. Reject invalid geometry, targets already passed, and setups below the configured minimum RR (default 2R).

## Important separation

The PDF's Model #1 close-break trigger is not interchangeable with the generic post-TBS MSS + displacement + FVG/OB retest method. The Model #1 route therefore bypasses that generic LTF entry gate and applies its own explicit candle sequence. The independent HTF context gates (selected reference, aligned direction, pullback, POI and context MSS) remain mandatory. MPS remains a separate, unimplemented method and returns WAIT; the code must not silently substitute Model #1 for MPS.

The classic CRT/AMD models remain unchanged. This TBS Model #1 route is a separate source-aligned entry model. The existing no-swing restriction and the current approved Scalping/Intraday timeframe-pair validator remain in force. Weekly/monthly examples shown in the guide are not enabled because swing trading is excluded from this project.

## Test coverage

The new TBS Model #1 test covers bullish and bearish entries, chronology, HTF mismatch, missing pullback/POI/MSS, key-level whitelist, Model #1 candle direction, breakout-close trigger, and RR rejection. The video-aligned adapter test verifies dispatch to this method.

## Safety

Review branch only. DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED. No APA, SMC, ICT, Cloudflare Worker, broker, production, merge or deployment changes are included.


## TBS stop-buffer audit (review branch)

The source requirement says the stop must be beyond the TBS extreme. The original implementation placed it exactly on the TBS high/low. The review branch now supports a configurable ATR buffer: the last 14 completed LTF true ranges through the TBS candle are averaged, then multiplied by an explicit candidate multiplier. BUY stop = TBS low minus buffer; SELL stop = TBS high plus buffer. If the requested ATR history is unavailable, the signal returns WAIT rather than guessing.

The historical replay runs a sensitivity matrix at 0 (baseline), 0.05, 0.10, 0.20, 0.30 and 0.50 ATR. These are comparison candidates only; no multiplier is approved as a final strategy setting until the replay and broker-matched validation are reviewed.


## Replay qualification correction (2026-12-08)

The XAUUSD OHLC archive does not contain independent annotations for HTF reference selection, pullback, POI and context MSS. The replay now counts only structural Model #1 candidates through the completed close-break and holds them at WAIT when those separate context gates cannot be evidenced. It no longer uses the generic post-TBS LTF MSS/displacement/FVG/OB detector to manufacture those context confirmations or qualify Model #1 trades. Candidate counts are not confirmed signals, and no win rate/expectancy is reported from unqualified candidates.

The external archive does not provide native D1 candles or a verified broker market-day boundary. D1 pairs are excluded rather than synthesizing potentially misaligned daily candles from UTC H1 data.
