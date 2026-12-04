# XAUUSD January 2025 Tick-to-M1 Cross-check

Status: **COMPARISON COMPLETED; primary M1 bars match the tick-derived bid OHLC exactly for all overlapping active minutes.**

- Primary dataset: Dukascopy-derived XAUUSD M1 BID CSV.
- Comparison data: Touhid-HZ/xauusd-tick-data-2025, weekly compressed raw ticks, source provenance claims Dukascopy public feed. This is a repackaged mirror, not an independently authenticated vendor.
- Tick rows in January: 5,798,226.
- Rebuilt BID M1 candles: 30,197.
- Primary M1 rows: 44,640.
- Overlap: 30,197.
- Exact OHLC matches on overlap: 30,197 / 30,197 (100%).
- Median / P95 / max OHLC difference: $0 / $0 / $0.
- Tick-active minutes absent from primary: 0.
- Primary minutes with no ticks in the comparison archive: 14,443.
- Primary zero-range (flat) candles: 14,454.
- **Correction:** zero-range candles and no-tick minutes are not identical. The counts differ by 11: eleven flat primary candles also have tick activity in the comparison archive (their BID did not change during that minute). Therefore, a flat OHLC candle alone cannot prove that a minute had no market activity.
- The 14,443 primary-only minutes are absent from this tick mirror and are likely filler/no-tick bars, but source-mirror coverage and provenance remain caveats. Do not delete all flat bars as if every one were inactive.
- Tick timestamps span 2025-01-01 23:00:00.455 UTC through 2025-01-31 21:59:56.320 UTC.
- Tick-derived bars are chronological and valid; no interpolation was used.

Offset comparison: exact match at 0 minutes; -1/+1 minute have median difference $0.49 and only one exact candle. This is strong evidence that the 2-hour offset inferred from the prior third-party archive was caused by that archive's timestamp convention/data differences, not by the primary Dukascopy M1 file vs tick-derived bars.

Caveat: this confirms the M1 converter's bid OHLC consistency with the mirrored tick package. It does not independently authenticate Dukascopy provenance, validate ask/spread, or prove data is a broker's exact XAUUSD feed. The cross-source archive that showed the offset remains untrusted and should not be used for backtesting without resolving its schema/time convention.

Research-only; no trades or execution.
