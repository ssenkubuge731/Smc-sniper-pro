# SMC Sniper Pro — MT5 Bridge (Phase 1)

## Purpose
This folder contains the first, read-only MT5 terminal agent for the universal MT5 bridge. It is designed for MT5-compatible brokers, subject to testing each broker's terminal and server.

## Phase 1 scope
- MT5 Expert Advisor sends a periodic HTTPS heartbeat.
- Worker authenticates the bearer token and stores the latest connection status in Cloudflare KV.
- Reports terminal connectivity, terminal trade-allowed flag, broker company, server name, and terminal build.
- Does **not** send account login, password, investor password, balance, equity, positions, or order history.
- No trade-opening, trade-closing, or order-command endpoint exists.

## Deployment status
The separate Cloudflare Worker has been deployed as `smc-sniper-mt5-bridge`. Its `/mt5/status` route was tested in a browser and returned `401 Unauthorized` without credentials, which is the expected protected response. This confirms the route is responding; it does not yet prove an MT5 terminal heartbeat has been received.

The existing Deriv OAuth Worker remains separate and must not be replaced.

## Cloudflare configuration
- Worker endpoint: `https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev`
- Heartbeat URL: `https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev/mt5/heartbeat`
- Protected status route: `/mt5/status`
- Secret binding: `MT5_BRIDGE_TOKEN`
- KV namespace binding variable: `MT5_HEARTBEATS` (namespace created as `SMC_MT5_HEARTBEATS`)

The Worker accepts only authenticated POST heartbeats and authenticated GET status requests. It rejects oversized or malformed payloads. It stores no trading credentials and has no trading commands.

## MT5 setup (requires a Windows VPS or Windows computer)
1. Copy `SMC_Sniper_MT5_Bridge.mq5` into the MT5 terminal's `MQL5/Experts` folder.
2. Compile it in MetaEditor. This source has not yet been compiled against a live terminal.
3. In MT5, open **Tools → Options → Expert Advisors** and allow WebRequest for this exact origin: `https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev` (without the path).
4. Attach the agent to a chart.
5. Set the full heartbeat URL and the same private token in the EA inputs. Keep the token local to the VPS/MT5 terminal; never send it in chat or commit it to GitHub.
6. Confirm that the Worker accepts the heartbeat. The authenticated status route should then show the expected broker/server.

## Universal broker approach
The bridge communicates with the MT5 terminal, not with a broker-specific trading API. A broker is supported only after its MT5 terminal can log in and pass the read-only connection test. Server names are broker/account specific. Deriv MT5 Demo is the first planned test.

## Safety gates
- Demo testing only; live trading remains locked.
- This phase is connectivity monitoring only, not a trading bot execution bridge.
- Never put MT5 passwords, investor passwords, API secrets, or bearer tokens in this repository, GitHub Pages, screenshots, or chat.
- Before any demo execution is added, a separate reviewed design must authenticate terminals, validate commands, enforce demo-only mode, and record acknowledgements and errors.

## Phase 1.5 — Website settings synchronization (source upgrade)
- The website can POST a validated configuration to `/mt5/config` using the private bearer token.
- The MT5 read-only agent polls the protected `GET /mt5/config` endpoint using that same token and logs the configuration as received. It does not apply settings to trading or place orders.
- Public `GET /mt5/public-config` exposes only configured/not-configured, timestamp, style and strategy metadata; it does not expose symbol lists or risk values.
- Valid styles/timeframes: Scalping M1/M5; SMC Intraday M1/M5/M15/M30/H1; APA Intraday directional context D1/H4/H1; M5 and M15 are independent entry candidates, with optional—not mandatory—combined confirmation. Swing Trading is not currently enabled in the dashboard.
- The website's token field is session-only (not stored in localStorage). Never share the token in chat or screenshots.
- Worker source changes must be redeployed to the separate Cloudflare Worker before the new endpoints work. Existing Worker deployment is not automatically changed by GitHub commits.
- The EA must be compiled and tested in MetaEditor/MT5 before claiming runtime validation.
- This remains configuration synchronization only. No signal relay, trade command, or order execution is included.

## Phase 2 — MT5 broker candle feed into website scanner
- EA reads broker candles using `CopyRates` for configured symbols/timeframes and posts authenticated packets to `POST /mt5/market-data`.
- Worker validates OHLC, ordered candle epochs, 30–150 candle limits, symbol/timeframe, and stores packets for 180 seconds.
- Website scanner polls `GET /mt5/market-data?symbol=...&timeframe=...` and only analyses packets marked fresh (≤90 seconds old).
- Fresh packets feed the APA display and SMC Intraday Engine. APA uses D1/H4/H1 directional context and independently evaluates M5 and M15 entry candidates; neither entry timeframe requires the other. Optional combined confirmation may be used, but it is not a gate. M30 and M1 are not mandatory APA frames. Scanner status reports fresh/stale/missing feeds.
- Symbols/timeframes are taken from the website bridge configuration; EA publishes up to 10 symbols per polling cycle.
- MT5 terminal must allow the Worker HTTPS origin under Tools > Options > Expert Advisors > WebRequest.
- Worker deployment, EA compilation, and actual live MT5 candle delivery still require verification. This source upgrade is not a live validated connection.
- This phase is market-data publishing/analysis only. No trading order execution.
## Phase 3 — authenticated demo command queue (source added; deployment pending)

The Worker source now defines a `MT5CommandQueue` Durable Object and protected routes:
- `POST /mt5/commands` validates a candidate against the saved mode/strategy/symbol/timeframe configuration, requires a fresh authenticated DEMO heartbeat and website Start state, then queues a unique expiring command.
- `GET /mt5/commands/next` leases the next pending command to the authenticated EA.
- `POST /mt5/commands/ack` records `EXECUTED`, `REJECTED`, or `FAILED` acknowledgement.
- `GET /mt5/commands/{commandId}` returns the command status.

### Required Cloudflare setup before these routes can run
1. In the `smc-sniper-mt5-bridge` Worker, add a Durable Object class export binding named **MT5_COMMANDS** targeting **MT5CommandQueue**.
2. Create and apply the required Durable Object migration for the new class using Cloudflare's current dashboard/deployment workflow. Do not guess or reuse a namespace ID from another environment.
3. Keep the existing `MT5_HEARTBEATS` KV binding and `MT5_BRIDGE_TOKEN` secret unchanged.
4. Deploy the updated Worker source, then test the protected routes using a private token locally. A missing `MT5_COMMANDS` binding deliberately returns HTTP 503; a GitHub commit alone does not deploy Cloudflare code.

### Execution status and limitations
- The EA has **not** yet been upgraded to poll, locally deduplicate, execute, and acknowledge commands. Until that EA work and MT5 demo terminal tests are complete, do not send live or demo orders through this queue.
- The website has **not** yet been connected to submit candidate signals to `POST /mt5/commands`.
- The queue leases commands for 30 seconds and expires Scalping commands after 15 seconds and Intraday commands after 60 seconds. EA-side idempotency is mandatory before order execution; a lease retry alone cannot guarantee exactly-once broker execution after a terminal crash.
- Scalping commands are SMC-only, one selected pair, M1/M5, with no mandatory SL/TP; the EA must enforce configurable emergency exposure and exit protection without delaying entry. Intraday commands require valid directional SL/TP and at least 2R.
- Demo-only and live-locked flags are included in every queued command. The EA must independently verify the connected account is DEMO immediately before any order request.
## Combined APA + SMC EA (source integration prototype)

The current combined controller is `SMC_Sniper_Combined_EA.mq5`. It includes:
- `SMC_Sniper_APA_Module.mqh`: APA analysis functions, called by the controller.
- `SMC_Sniper_SMC_Engine.mqh`: independent SMC analysis functions.
- Strategy input: APA, SMC, or BOTH.
- Mode input: Scalping or Intraday.
- Scalping: SMC scans the selected chart symbol on M1/M5. In BOTH mode, APA is paused because APA is currently configured for Intraday only.
- Intraday: SMC rotates through Market Watch symbols on M1/M5/M15/M30/H1; APA independently evaluates M5 and M15 entry candidates with D1/H4/H1 directional context.
- Demo-account guard is enabled by default. This build is still signal-only; it does not send, modify, or close orders.

### Static source checks

Run from the repository root with Node.js:
```sh
node tests/mt5-combined-static.test.js
```

These checks inspect source structure and safety gates only. They are not a substitute for compiling the EA in MetaEditor or validating behavior on an MT5 demo account.

### Current limitation

The combined source is an integration prototype. Website strategy/mode controls are not yet wired into this EA, and the EA does not yet consume the Worker command queue or execute demo orders. Keep live trading locked. Compile and validate on a Windows VPS before merging the pull request.


## Execution-side preflight guard (source upgrade)

The combined EA now includes `SMCHasOpposingExposure(symbol, direction)`. Before accepting an SMC candidate for notification, it checks the MT5 account for an opposite-side open position or opposite-side pending order on that symbol. This is a second guard behind the Worker queue and does not block same-direction entries, preserving the configured multi-entry path.

Important limits:
- This is a preflight/source safeguard, not an order-execution implementation.
- The APA module still emits its own signal-only output and is not yet wired into the combined EA's common execution preflight.
- No command polling, broker order submission, fill acknowledgement, or actual position-management path has been enabled.
- The EA must repeat the exposure check immediately before a future order request; this scan-time check alone cannot prevent a race with another terminal or EA.
- Demo-only and live-locked restrictions remain in force.


## Shared APA + SMC candidate pipeline (source upgrade)

The combined EA now routes both strategy engines through `SharedValidateCandidate`:
- APA returns its independently selected M5 or M15 candidate to the combined controller.
- SMC candidates use the same validation gate after their own model analysis.
- Scalping accepts SMC M1/M5 only; APA is paused in Scalping.
- Intraday APA entries are M5/M15. Intraday candidates require correctly oriented SL/TP and at least 2R.
- Demo-account validation, opposing MT5 position/pending-order checks, duplicate same-engine candle checks, and same-candle cross-engine opposing-direction checks are applied before a candidate is accepted.
- Same-direction APA and SMC candidates remain separately identifiable; the pipeline does not combine their scores or require confluence.
- The in-memory signal ledger is capped at 512 records.

This remains a signal-validation upgrade only. It does not poll the Worker command queue, submit broker orders, calculate volume, or acknowledge fills. The APA module still evaluates the chart symbol only; broad-market APA scanning is not implemented here. The combined EA must be compiled in MetaEditor and tested on an MT5 demo terminal before any deployment or order-execution work.


## Combined EA — cloud configuration application (source upgrade)
- `SMC_Sniper_Combined_EA.mq5` now polls the authenticated `GET /mt5/config` route using the locally supplied `InpBridgeToken` and applies a validated saved strategy, mode, symbols, timeframes, and risk-control configuration to its runtime scanner.
- Configure `InpConfigURL` as the Worker `/mt5/config` endpoint and enter the private token only in the local MT5 EA inputs. Never commit or share the token.
- In MT5, allow WebRequest for the Worker HTTPS origin. The EA polls at the configured interval (`InpConfigPollSeconds`).
- Configurations are rejected unless `demoOnly=true` and `liveLocked=true`. Unsupported News strategy and APA Scalping are rejected. Scalping requires one selected symbol and M1/M5 only. Intraday SMC timeframes are limited to M1/M5/M15/M30/H1. APA remains Intraday-only, with D1/H4/H1 context and independently evaluated M5/M15 entries.
- If APA Intraday is selected with a fixed symbol list, attach the EA to that same chart symbol; APA's current module still analyses the chart symbol rather than rotating the entire universe.
- When no valid cloud configuration is available, the EA retains its local input defaults. Risk controls are loaded and validated for the later execution layer; this build remains signal-only and does not use them to place orders.
- This source change has not been compiled in MetaEditor or tested against a running Worker/MT5 terminal. Cloudflare deployment and local WebRequest/token setup must be verified separately.
