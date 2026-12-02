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

test("repository inventory covers all branches, open PRs, recent commits and workflow runs", () => {
  assert.match(workflow, /repos\/\$\{repo\}\/branches\?per_page=100/);
  assert.match(workflow, /repos\/\$\{repo\}\/pulls\?state=open/);
  assert.match(workflow, /repos\/\$\{repo\}\/commits\?sha=/);
  assert.match(workflow, /gh api --paginate --slurp/);
  assert.ok(workflow.includes("jq -r --arg branch \"$branch\" '.[] | [\"BRANCH\", $branch, .sha"));
  assert.match(workflow, /repos\/\$\{repo\}\/compare\//);
  assert.match(workflow, /repos\/\$\{repo\}\/actions\/runs\?branch=/);
  assert.match(workflow, /open-pr-test-workflow-changes\.log/);
  assert.match(workflow, /pr-files-\$\{pr_number\}\.json/);
  assert.match(workflow, /refs\/pull\/\$\{pr_number\}\/head/);
  assert.match(workflow, /node --check "\$2"/);
  assert.match(workflow, /node "\$2"/);
  assert.match(workflow, /YAML\.parse_file/);
  assert.match(workflow, /mapfile -t pr_file_paths/);
  assert.match(workflow, /pr_tests=\(\)/);
  assert.match(workflow, /pr_tests\+=\(/);
  assert.match(workflow, /PR-\$\{pr_number\}-discovery\.log/);
  assert.match(workflow, /for path in "\$\{pr_tests\[@\]\}"/);
  assert.match(workflow, /printf '%s\\n' "\$pr_files_json"/);
  assert.match(workflow, /printf '%s\\n' "\$pr_files_json" > "monitor-logs\/pr-files-\$\{pr_number\}\.json"/);
  assert.match(workflow, /jq -e 'type == "array"'/);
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

test("PR changed-file discovery recognizes JavaScript, Python and test files", () => {
  const start = workflow.indexOf("for changed_path in");
  const end = workflow.indexOf("done", start);
  assert.ok(start >= 0 && end > start, "PR changed-path loop must exist");
  const block = workflow.slice(start, end);
  assert.ok(block.includes("tests/*.test.js|tests/*.test.mjs|tests/*.spec.js|tests/*.spec.mjs"),
    "changed JavaScript tests must be matched with shell glob patterns");
  assert.ok(block.includes("tests/test_*.py|tests/*_test.py"),
    "changed Python tests must be matched with shell glob patterns");
  assert.ok(block.includes("*.js|*.mjs") && block.includes("*.py) pr_py+=("),
    "changed JavaScript and Python source files must be discovered");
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


test("GitHub API inventory retries transient failures and preserves diagnostics", () => {
  assert.ok(workflow.includes("api_get_json()"));
  assert.ok(workflow.includes("api_get_array()"));
  assert.ok(workflow.includes('while [ "$attempt" -le 3 ]'));
  assert.ok(workflow.includes("sleep $((attempt * 2))"));
  assert.ok(workflow.includes("github-api-errors.log"));
  assert.ok(workflow.includes('api_get_array "repos/\${repo}/pulls/\${pr_number}/files?per_page=100"'));
  assert.ok(!workflow.includes('gh api --paginate --slurp "repos/\${repo}/pulls/\${pr_number}/files?per_page=100" 2>/dev/null'));
});

test("Inventory failures remain explicit after bounded API retries", () => {
  assert.match(workflow, /RECENT_COMMITS_UNAVAILABLE_AFTER_RETRIES/);
  assert.match(workflow, /WORKFLOW_RUNS_UNAVAILABLE_AFTER_RETRIES/);
  assert.match(workflow, /changed test\/workflow file list unavailable after retries/);
  assert.match(workflow, /inventory_status=1/);
});
