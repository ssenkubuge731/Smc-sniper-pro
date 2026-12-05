"use strict";
/**
 * Render-hosted web app for browser-based ICT historical replay.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { runOnlineICTReplay } = require("./ict-online-tester");
const { listMarkets, getM1Candles } = require("./deriv-market-data");

const ROOT = path.join(__dirname, "public");
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8" };
const MAX_BODY = 55 * 1024 * 1024;

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'self' https://unpkg.com; script-src 'self' https://unpkg.com 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'" });
  res.end(type.startsWith("application/json") ? JSON.stringify(body) : body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0, chunks = [];
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(new Error("REQUEST_TOO_LARGE")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/api/health") {
    return send(res, 200, { ok: true, service: "SMC Sniper Pro ICT Online Tester",
      mode: "DEMO MODE", execution: "NO ORDER EXECUTION", liveTrading: false });
  }
  if (req.method === "GET" && url.pathname === "/api/markets") {
    try { return send(res, 200, { ok: true, markets: await listMarkets() }); }
    catch (error) { return send(res, 502, { ok: false, reason: "DERIV_MARKET_LIST_FAILED", detail: error.message }); }
  }
  if (req.method === "POST" && url.pathname === "/api/market-replay") {
    try {
      const payload = JSON.parse(await readBody(req));
      const market = await getM1Candles(payload.symbol, payload.count || 5000);
      if (market.candles.length < 100) return send(res, 400, { ok: false, reason: "INSUFFICIENT_DERIV_CANDLES", count: market.candles.length });
      const csvText = ["timestamp,open,high,low,close", ...market.candles.map(c => [c.timestamp,c.open,c.high,c.low,c.close].join(","))].join(String.fromCharCode(10));
      const instrument = /BTCUSD/i.test(payload.symbol) ? "BTCUSD" : payload.symbol;\n      const result = runOnlineICTReplay({ csvText, instrument, timeframe: payload.timeframe, priceUnit: market.pipSize });\n      if (result.ok) result.data.marketSymbol = payload.symbol;
      if (result.ok) result.data.source = "DERIV_PUBLIC_HISTORICAL_M1_CANDLES";
      return send(res, result.ok ? 200 : 400, result);
    } catch (error) { return send(res, 502, { ok: false, reason: "DERIV_MARKET_REPLAY_FAILED", detail: error.message }); }
  }
  if (req.method === "POST" && url.pathname === "/api/replay") {
    try {
      const payload = JSON.parse(await readBody(req));
      const result = runOnlineICTReplay(payload);
      return send(res, result.ok ? 200 : 400, result);
    } catch (error) {
      return send(res, error.message === "REQUEST_TOO_LARGE" ? 413 : 400,
        { ok: false, reason: error.message === "REQUEST_TOO_LARGE" ? error.message : "INVALID_REQUEST",
          detail: error.message });
    }
  }
  if (req.method === "GET" && (url.pathname === "/" || url.pathname.startsWith("/assets/"))) {
    const relative = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const file = path.resolve(ROOT, relative);
    if (!file.startsWith(ROOT + path.sep)) return send(res, 403, { ok: false });
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, "Not found", "text/plain; charset=utf-8");
      send(res, 200, data, MIME[path.extname(file)] || "application/octet-stream");
    });
    return;
  }
  send(res, 404, { ok: false, reason: "NOT_FOUND" });
});
const port = Number(process.env.PORT || 3000);
server.listen(port, "0.0.0.0", () => process.stdout.write("ICT online tester listening on " + port + String.fromCharCode(10)));
module.exports = { server, readBody };
