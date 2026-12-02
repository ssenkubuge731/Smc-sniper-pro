"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const workflow = fs.readFileSync(".github/workflows/central-monitor.yml", "utf8");
const app = fs.readFileSync("app.js", "utf8");
const html = fs.readFileSync("index.html", "utf8");
const smcTests = fs.readFileSync("tests/smc-synthetic.test.js", "utf8");
const derivSmoke = fs.readFileSync("scripts/deriv-active-symbols-smoke.mjs", "utf8");

test("central monitor triggers on pushes and PRs targeting every branch", () => {
  assert.match(workflow, /push:\s*\n\s+branches:\s*\n\s+-\s+'\*\*'/);
  assert.match(workflow, /pull_request:\s*\n\s+branches:\s*\n\s+-\s+'\*\*'/);
  assert.match(workflow, /types:\s*\[opened, reopened, synchronize, ready_for_review, converted_to_draft, edited\]/);
});

test("central monitor retains a daily cron but documents default-branch requirement", () => {
  assert.match(workflow, /schedule:\s*\n\s+- cron: "0 5 \* \* \*"/);
  assert.match(workflow, /scheduled workflows execute only from the default branch/i);
});

test("repository inventory is explicitly kept outside the strategy-test critical path", () => {
  assert.match(workflow, /Repository-wide branch\/PR inventory intentionally skipped/);
  assert.match(workflow, /PR-specific changed-file discovery is NOT AVAILABLE/);
  assert.match(workflow, /repository-inventory\.exit/);
  assert.doesNotMatch(workflow, /repos\/\$\{repo\}\/branches\?per_page=100/);
});

test("latest CRT stop-audit branch is checked and all CRT tests are discovered", () => {
  assert.match(workflow, /review\/crt-mss-stop-audit-20261201/);
  assert.match(workflow, /crt_tests=\(crt-review\/tests\/crt\*\.test\.js/);
  assert.match(workflow, /CRT-MT5-combined/);
  assert.match(workflow, /CRT-Worker-syntax/);
  assert.match(workflow, /CRT-wrangler-config/);
  assert.match(workflow, /CRT-workflow-/);
});

test("latest ICT open-session attribution branch and all ICT tests are checked", () => {
  assert.match(workflow, /review\/ict-open-session-flat-attribution-20261202/);
  assert.match(workflow, /ict_tests=\(ict-review\/tests\/ict\*\.test\.js/);
  assert.match(workflow, /ict-episode-mss-bounded\.js/);
  assert.match(workflow, /ict-sweep-episodes\.js/);
  assert.match(workflow, /ict-sequence-audit\.js/);
  assert.match(workflow, /ict-xauusd-open-session-flat-diagnostic\.js/);
});

test("Gold/XAUUSD data-quality tests are discovered from the ICT review branch", () => {
  assert.match(workflow, /gold_tests=\(ict-review\/tests\/ict\*xauusd\*\.test\.js/);
  assert.match(workflow, /Gold-coverage/);
});

test("optional ICT historical runners receive an explicit downloaded CSV path", () => {
  assert.match(workflow, /xauusd_bid_m1_2025_01\.csv/);
  assert.match(workflow, /node ict-sequence-audit-replay\.js data\/central-monitor\/xauusd_bid_m1_2025_01\.csv/);
  assert.match(workflow, /node ict-sequence-outcome-replay-runner\.js data\/central-monitor\/xauusd_bid_m1_2025_01\.csv 0/);
  assert.match(workflow, /node ict-historical-mtf-audit\.js data\/central-monitor\/xauusd_bid_m1_2025_01\.csv/);
});

test("automatic test discovery safely handles unmatched file globs", () => {
  assert.match(workflow, /shopt -s nullglob/);
  assert.match(workflow, /discovered_tests=\(tests\/\*\.test\.js tests\/\*\.test\.mjs tests\/\*\.spec\.js tests\/\*\.spec\.mjs\)/);
});

test("News Trading freshness, refresh and pre-release WAIT safeguards remain monitored", () => {
  assert.match(app, /Date\.now\(\) - tradingState\.newsLoadedAt <= 15 \* 60 \* 1000/);
  assert.match(app, /setInterval\(\(\) => loadNewsCalendar\(true\), 15 \* 60 \* 1000\)/);
  assert.match(app, /preReleaseBlackoutMs = 30 \* 60 \* 1000/);
  assert.match(app, /WAIT — fresh calendar required/);
  assert.match(app, /WAIT — upcoming news blackout/);
  assert.match(app, /cache: "no-store"/);
});

test("navigation targets and demo-only safeguards remain visible", () => {
  const nav = [...html.matchAll(/data-page="([^"]+)"/g)].map((match) => match[1]);
  const sections = [...html.matchAll(/<section\b[^>]*id="([^"]+)"[^>]*class="[^"]*page/g)].map((match) => match[1]);
  assert.deepEqual(nav, sections);
  assert.match(html, /DEMO MODE/);
  assert.match(html, /LIVE TRADING LOCKED/);
  assert.match(app, /DEMO (?:MARKET )?MONITORING ONLY/);
  assert.match(app, /NO ORDER EXECUTION/);
});

test("SMC detection, display and confirmation-count regression suite stays in central checks", () => {
  for (const marker of ["Supply", "Demand", "Breaker", "BOS", "MSS", "CHoCH", "FVG", "IFVG", "displacement", "confirmation count"]) {
    assert.ok(smcTests.toLowerCase().includes(marker.toLowerCase()), `missing SMC coverage marker: ${marker}`);
  }
  assert.match(workflow, /node tests\/smc-synthetic\.test\.js/);
  assert.match(workflow, /node tests\/daily-health\.test\.js/);
});

test("PR changed-file coverage is explicitly reported unavailable when inventory is skipped", () => {
  assert.match(workflow, /PR-specific changed-file discovery is NOT AVAILABLE in this run/);
  assert.match(workflow, /no PR changed-file coverage is claimed/);
});

test("Deriv live smoke check requests and waits for active-symbol data", () => {
  assert.ok(workflow.includes("launch Deriv-public-WebSocket timeout 15s node scripts/deriv-active-symbols-smoke.mjs"));
  assert.ok(workflow.includes("launch Deriv-smoke-syntax node --check scripts/deriv-active-symbols-smoke.mjs"));
  assert.ok(derivSmoke.includes('active_symbols: "brief"'));
  assert.ok(derivSmoke.includes("ACTIVE_SYMBOLS_RESPONSE"));
});

test("News calendar provider reachability and events schema are checked", () => {
  assert.ok(app.includes("https://showmytrades.com/api/public/calendar/v1"));
  assert.match(workflow, /News-calendar-provider node -e/);
  assert.match(workflow, /NEWS_CALENDAR_RESPONSE/);
});

 
test("parallel PR checks create nested log directories before redirection", () => {
  assert.match(workflow, /launch\(\)\s*\{[\s\S]*?mkdir -p "\$\(dirname "monitor-logs\/\$name\.log"\)"[\s\S]*?run_check "\$name"/);
});

test("PR changed-file logs flatten nested paths before launching checks", () => {
  assert.ok(workflow.includes("path_slug=\"$(printf '%s' \"$path\" | tr '/' '-')\""));
  assert.ok(workflow.includes("name=\"PR-${pr_number}-test-${path_slug}\""));
  assert.ok(workflow.includes("name=\"PR-${pr_number}-syntax-${path_slug}\""));
  assert.ok(workflow.includes("name=\"PR-${pr_number}-python-test-${path_slug}\""));
  assert.ok(workflow.includes("name=\"PR-${pr_number}-yaml-${path_slug}\""));
});


test("ICT direct-feed Python validation is included in the central monitor", () => {
  assert.ok(workflow.includes("ICT-direct-feed-python-tests"));
  assert.ok(workflow.includes("python3 -m py_compile ict_dukascopy_direct_feed_crosscheck.py"));
  assert.ok(workflow.includes("python3 -m unittest tests/test_ict_dukascopy_direct_feed_crosscheck.py"));
  assert.ok(workflow.includes("YAML.parse_file(ARGV[0])"));
});


test("strategy checks do not depend on GitHub API inventory calls", () => {
  assert.match(workflow, /Initialize optional repository inventory/);
  assert.match(workflow, /Strategy suites and active ICT\/CRT review branch checks run independently/);
  assert.doesNotMatch(workflow, /api_get_json\(\)/);
});

test("inventory status is non-blocking and clearly classified", () => {
  assert.match(workflow, /echo "2" > monitor-logs\/repository-inventory\.exit/);
  assert.match(workflow, /Repository inventory: NOT AVAILABLE/);
  assert.match(workflow, /NOT AVAILABLE/);
});
