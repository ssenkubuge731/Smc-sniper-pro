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

test("central inventory enumerates all branches and retains recent commit SHAs", () => {
  assert.match(workflow, /gh api --paginate --slurp "repos\/\$\{GITHUB_REPOSITORY\}\/branches\?per_page=100"/);
  assert.match(workflow, /git fetch --no-tags --depth=3 origin '\+refs\/heads\/\*:refs\/remotes\/origin\/\*'/);
  assert.match(workflow, /git log -3 --format='%H%x09%s'/);
  assert.match(workflow, /branch-commits\.jsonl/);
});

test("central inventory enumerates every open PR and captures changed files and acceptance metadata", () => {
  assert.match(workflow, /pulls\?state=open&per_page=100/);
  assert.match(workflow, /pr-metadata-\$number\.json/);
  assert.match(workflow, /pulls\/\$number\/files\?per_page=100/);
  assert.match(workflow, /pr-files-\$number\.json/);
  assert.match(workflow, /while IFS= read -r pr; do/);
  assert.match(workflow, /done < <\(jq -c '\.\[\]' monitor-logs\/open-prs\.json/);
});

test("central inventory retries API failures and records unavailable status without hiding it", () => {
  assert.match(workflow, /retry_api\(\)/);
  assert.match(workflow, /\[ "\$attempt" -ge 3 \]/);
  assert.match(workflow, /inventory_code=2/);
  assert.match(workflow, /repository-inventory\.exit/);
  assert.match(workflow, /NOT AVAILABLE — see artifact logs/);
});

test("latest open CRT research PR head is resolved dynamically and all CRT tests are discovered", () => {
  assert.match(workflow, /startswith\("review\/crt-"\)/);
  assert.match(workflow, /outputs\.crt_ref/);
  assert.match(workflow, /CRT_REVIEW_REF/);
  assert.match(workflow, /crt_tests=\(crt-review\/tests\/crt\*\.test\.js/);
  assert.match(workflow, /CRT-MT5-combined/);
  assert.match(workflow, /CRT-Worker-syntax/);
  assert.match(workflow, /CRT-wrangler-config/);
  assert.match(workflow, /CRT-workflow-/);
});

test("latest open ICT research PR head is resolved dynamically and all ICT tests are checked", () => {
  assert.match(workflow, /startswith\("review\/ict-"\)/);
  assert.match(workflow, /outputs\.ict_ref/);
  assert.match(workflow, /ICT_REVIEW_REF/);
  assert.match(workflow, /ict_tests=\(ict-review\/tests\/ict\*\.test\.js/);
  assert.match(workflow, /ict-episode-mss-bounded\.js/);
  assert.match(workflow, /ict-sweep-episodes\.js/);
  assert.match(workflow, /ict-sequence-audit\.js/);
  assert.match(workflow, /if \[ -f "\$f" \]; then node --check "\$f"/);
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

test("PR changed-file execution consumes manifests produced by repository inventory", () => {
  assert.match(workflow, /for pr_number in \$\(jq -r '\.\[\]\.number' monitor-logs\/open-prs\.json/);
  assert.match(workflow, /PR-\$\{pr_number\}-discovery\.log/);
  assert.match(workflow, /git fetch --no-tags --depth=1 origin "refs\/pull\/\$\{pr_number\}\/head:/);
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
  assert.match(workflow, /Optional Dukascopy direct-feed Python runner\/tests are not present[\s\S]*skipped, not failed/);
  assert.ok(workflow.includes("YAML.parse_file(ARGV[0])"));
});


test("strategy checks remain independent from repository inventory API availability", () => {
  assert.match(workflow, /Inventory every branch, open PR and changed-file manifest/);
  assert.match(workflow, /run_check "\$name"/);
  assert.match(workflow, /exit "\$overall"/);
  assert.doesNotMatch(workflow, /api_get_json\(\)/);
});

test("standalone branches with recent MT5 changes receive exact-head Worker, Wrangler and queue checks", () => {
  assert.match(workflow, /branch-commits\.jsonl/);
  assert.match(workflow, /--argjson recent_commits/);
  assert.match(workflow, /jq -cn/);
  assert.match(workflow, /git diff --name-only "origin\/main\.\.\.\$ref"/);
  assert.doesNotMatch(workflow, /git diff --name-only origin\/main\.\.\. "\$ref"/);
  assert.match(workflow, /branch_slug="\$\(printf '%s' "\$branch_name"/);
  assert.doesNotMatch(workflow, /git show --format= --name-only/);
  assert.ok(workflow.includes("git fetch --no-tags --unshallow origin '+refs/heads/*:refs/remotes/origin/*'"));
  assert.match(workflow, /echo "1" > monitor-logs\/main-ancestry-available/);
  assert.ok(workflow.includes('echo "1" > monitor-logs/main-ancestry-available'));
  assert.ok(workflow.includes('cat monitor-logs/main-ancestry-available'));
  assert.match(workflow, /git diff --name-only "origin\/main\.\.\.\$ref"/);
  assert.ok(workflow.includes('launch "MT5-branch-$branch_slug-worker-syntax"'));
  assert.match(workflow, /tomllib/);
  assert.ok(workflow.includes('launch "MT5-branch-$branch_slug-queue-tests"'));
  assert.match(workflow, /Required MT5 command-queue regression test missing/);
});

test("inventory failures are non-silent and classified separately from strategy failures", () => {
  assert.match(workflow, /echo "\$inventory_code" > monitor-logs\/repository-inventory\.exit/);
  assert.match(workflow, /Repository inventory: PASS/);
  assert.match(workflow, /Repository inventory: NOT AVAILABLE/);
  assert.match(workflow, /NOT AVAILABLE/);
});


test("central inventory unshallows all branch refs before branch ancestry classification", () => {
  assert.match(workflow, /git fetch --no-tags --unshallow origin '\+refs\/heads\/\*:refs\/remotes\/origin\/\*'/);
  assert.doesNotMatch(workflow, /git fetch --no-tags --unshallow origin main:refs\/remotes\/origin\/main/);
});
