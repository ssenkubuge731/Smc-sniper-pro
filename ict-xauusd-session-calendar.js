/**
 * Dukascopy XAU/USD session mask using America/New_York local time.
 * Sunday 18:00 through Friday 17:00; daily break 17:00-18:00.
 * Reference: Dukascopy JForex Trading Sessions (XAU America/New_York 18:00-17:00).
 * Holiday-specific closures are NOT modeled by this baseline mask.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const formatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});
function getNewYorkParts(timestamp) {
  if (!Number.isFinite(timestamp)) throw new TypeError("TIMESTAMP_MUST_BE_FINITE");
  const parts = Object.fromEntries(formatter.formatToParts(new Date(timestamp))
    .filter(p => p.type !== "literal").map(p => [p.type, p.value]));
  return { weekday: parts.weekday, hour: Number(parts.hour), minute: Number(parts.minute) };
}
function isXauUsdTradingMinute(timestamp) {
  const { weekday, hour } = getNewYorkParts(timestamp);
  if (weekday === "Sat") return false;
  if (weekday === "Sun") return hour >= 18;
  if (weekday === "Fri") return hour < 17;
  return hour < 17 || hour >= 18;
}
module.exports = { getNewYorkParts, isXauUsdTradingMinute };
