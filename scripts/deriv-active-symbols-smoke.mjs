"use strict";

const endpoint = "wss://api.derivws.com/trading/v1/options/ws/public";
const socket = new WebSocket(endpoint);
let settled = false;

const timer = setTimeout(
  () => finish(2, "ACTIVE_SYMBOLS_UNAVAILABLE: timeout waiting for response"),
  10000
);

function finish(code, message) {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  console.log(message);
  try {
    socket.close();
  } catch {}
  process.exitCode = code;
}

socket.onopen = () => {
  console.log("WebSocket OPEN: public endpoint handshake succeeded");
  socket.send(JSON.stringify({ active_symbols: "brief", req_id: 1 }));
};

socket.onmessage = event => {
  let data;
  try {
    data = JSON.parse(event.data);
  } catch {
    return;
  }

  if (data.error) {
    finish(1, "ACTIVE_SYMBOLS_API_ERROR: " + (data.error.message || "unknown"));
    return;
  }

  const symbols =
    data.active_symbols ||
    data.data?.active_symbols ||
    data.underlying_symbols;

  if (!Array.isArray(symbols)) return;
  if (symbols.length) {
    finish(0, "ACTIVE_SYMBOLS_RESPONSE: " + symbols.length + " symbols");
  } else {
    finish(1, "ACTIVE_SYMBOLS_EMPTY: no active symbols returned");
  }
};

socket.onerror = () => {
  finish(2, "ACTIVE_SYMBOLS_UNAVAILABLE: WebSocket error");
};

socket.onclose = () => {
  if (!settled) {
    finish(2, "ACTIVE_SYMBOLS_UNAVAILABLE: closed before response");
  }
};
