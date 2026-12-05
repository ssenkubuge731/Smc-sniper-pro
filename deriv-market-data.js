"use strict";
/**
 * Public Deriv market-data adapter. Data only; no proposals, buy/sell or account auth.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
const WebSocket = require("ws");
const ENDPOINT = "wss://api.derivws.com/trading/v1/options/ws/public";
let nextRequestId = 1;
const MARKET_CACHE_TTL_MS = 15 * 60 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 60 * 1000;
let marketCache = null;
let marketCacheAt = 0;
let marketFetchInFlight = null;
let marketRateLimitedUntil = 0;

function derivRequest(payload, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(ENDPOINT);
    const req_id = nextRequestId++;
    const timer = setTimeout(() => { ws.close(); reject(new Error("DERIV_REQUEST_TIMEOUT")); }, timeoutMs);
    const finish = (err, value) => {
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (err) reject(err); else resolve(value);
    };
    ws.on("open", () => ws.send(JSON.stringify({ ...payload, req_id })));
    ws.on("message", raw => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.req_id !== req_id && msg.echo_req?.req_id !== req_id) return;
      if (msg.error) return finish(new Error(msg.error.message || "DERIV_API_ERROR"));
      finish(null, msg);
    });
    ws.on("error", err => finish(err));
  });
}

async function listMarkets() {
  const now = Date.now();
  if (marketCache && now - marketCacheAt < MARKET_CACHE_TTL_MS) return marketCache;
  if (marketFetchInFlight) return marketFetchInFlight;
  if (now < marketRateLimitedUntil) {
    if (marketCache) return marketCache;
    throw new Error("DERIV_ACTIVE_SYMBOLS_RATE_LIMITED_RETRY_LATER");
  }
  marketFetchInFlight = (async () => {
    try {
      const response = await derivRequest({ active_symbols: "brief" });
      const symbols = Array.isArray(response.active_symbols) ? response.active_symbols : [];
      process.stdout.write(JSON.stringify({ event: "DERIV_ACTIVE_SYMBOLS_DISCOVERY", rawCount: symbols.length, sample: symbols.slice(0, 8).map(x => ({ symbol: x?.symbol, display_name: x?.display_name, market: x?.market, submarket: x?.submarket, keys: x && typeof x === "object" ? Object.keys(x) : [] })) }) + String.fromCharCode(10));
      const markets = symbols.filter(x => x && x.symbol && x.display_name).map(x => ({
        symbol: x.symbol, name: x.display_name, market: x.market || "",
        submarket: x.submarket || "",
        marketType: /crypto/i.test([x.market,x.submarket,x.display_name].join(" ")) ? "CRYPTO"
          : /synthetic|volatility|jump|step|range break/i.test([x.market,x.submarket,x.display_name].join(" ")) ? "SYNTHETIC_INDEX" : "OTHER",
        pipSize: Number.isInteger(x.pip) ? x.pip : null,
        isOpen: x.exchange_is_open !== false
      })).filter(x => x.marketType !== "OTHER");
      marketCache = markets;
      marketCacheAt = Date.now();
      marketRateLimitedUntil = 0;
      return marketCache;
    } catch (error) {
      if (/rate.?limit|too many requests/i.test(error.message)) {
        marketRateLimitedUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
        if (marketCache) return marketCache;
        throw new Error("DERIV_ACTIVE_SYMBOLS_RATE_LIMITED_RETRY_LATER");
      }
      if (marketCache) return marketCache;
      throw error;
    } finally { marketFetchInFlight = null; }
  })();
  return marketFetchInFlight;
}

async function getM1Candles(symbol, count = 5000) {
  if (typeof symbol !== "string" || !/^[A-Za-z0-9_]{2,30}$/.test(symbol)) throw new Error("INVALID_MARKET_SYMBOL");
  const response = await derivRequest({
    ticks_history: symbol, end: "latest", count: Math.min(Math.max(Number(count) || 5000, 100), 5000),
    style: "candles", granularity: 60, adjust_start_time: 1
  }, 30000);
  const candles = Array.isArray(response.candles) ? response.candles : [];
  const parsed = candles.map(c => ({
    timestamp: Number(c.epoch) * 1000, open: Number(c.open), high: Number(c.high),
    low: Number(c.low), close: Number(c.close)
  })).filter(c => Number.isFinite(c.timestamp) && [c.open,c.high,c.low,c.close].every(Number.isFinite));
  parsed.sort((a,b)=>a.timestamp-b.timestamp);
  return { symbol, pipSize: Number.isInteger(response.pip_size) ? response.pip_size : null, candles: parsed };
}
module.exports = { listMarkets, getM1Candles };
