"use strict";

/**
 * Normalize Deriv active_symbols entries across legacy and current response fields.
 * Pure function: intentionally has no network or WebSocket dependency.
 */
function normalizeMarkets(symbols) {
  return (Array.isArray(symbols) ? symbols : []).map(x => {
    if (!x || typeof x !== "object") return null;
    const symbol = x.symbol || x.underlying_symbol;
    const name = x.display_name || x.underlying_symbol_name || x.subgroup || x.submarket;
    if (!symbol || !name) return null;
    const market = x.market || "";
    const submarket = x.submarket || "";
    const marketType = /crypto/i.test([market,submarket,name].join(" ")) ? "CRYPTO"
      : /synthetic|volatility|jump|step|range break|random_index/i.test([market,submarket,name].join(" ")) ? "SYNTHETIC_INDEX" : "OTHER";
    return {
      symbol, name, market, submarket, marketType,
      pipSize: Number.isInteger(x.pip_size) ? x.pip_size : Number.isInteger(x.pip) ? x.pip : null,
      isOpen: x.exchange_is_open !== false
    };
  }).filter(x => x && x.marketType !== "OTHER");
}
module.exports = { normalizeMarkets };
