# ICT higher-timeframe context derivation

This research helper derives D1/H4/H1/M15 context as of each lower-timeframe event. Input HTF timestamps are candle-open times; a bar is eligible only after its full configured duration has elapsed. It derives directional structure from two confirmed swing highs and lows, anchors a dealing range to the latest confirmed high/low, and selects the nearest confirmed opposing-side swing beyond the last completed HTF close as the liquidity draw.

It fails closed when there are too few completed bars, insufficient pivots, no directional HH/HL or LH/LL structure, or no untaken opposing liquidity target. It does not use a still-forming HTF bar. This is an explicit deterministic proxy for replay, not a claim that the course mandates one universal pivot lookback or swing algorithm; those remain configuration choices and require sensitivity testing.

Course Chapter 22 names four windows (Asian, London, New York AM, New York PM), prioritizes London and New York AM, and says exact clock times depend on timezone and instrument. It does not prescribe exact clock hours. The replay therefore must use owner-approved session windows, not guessed defaults.

DEMO MODE. DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED.
