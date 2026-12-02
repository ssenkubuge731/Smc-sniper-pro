"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync("ict-out-of-sample-runner.js", "utf8");

test("OOS report records the actual number of monthly files", () => {
  assert.match(source, /monthlyFileCount:months\.length/);
  assert.doesNotMatch(source, /only three monthly files/i);
});
