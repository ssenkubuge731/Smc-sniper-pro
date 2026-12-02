"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { scoreCandidate, selectNonOverlappingCandidates } = require("../ict-course-replay-core");

function candidate(direction, entryIndex, stopPrice, targetPrice) {
  return { entryIndex, sweep: { direction }, entry: { timestamp: entryIndex }, validation: { entryPrice: 100, stopPrice, targetPrice } };
}
const bars = [
  {low:99,high:101}, {low:99,high:101}, {low:100,high:121},
  {low:89,high:101}, {low:89,high:121}, {low:99,high:101}
];

test("BUY target and SELL target are scored after the entry candle", () => {
  assert.equal(scoreCandidate(bars, candidate("BUY",0,90,120),5).result, "WIN");
  assert.equal(scoreCandidate([{low:99,high:101},{low:79,high:100}], candidate("SELL",0,110,80),5).result, "WIN");
});

test("same-bar stop and target is ambiguous, not a win or loss", () => {
  const data = [{low:99,high:101},{low:89,high:121}];
  assert.equal(scoreCandidate(data,candidate("BUY",0,90,120),2).result,"AMBIGUOUS");
});

test("entry candle is not used to score its own stop or target", () => {
  const data = [{low:80,high:130},{low:99,high:101}];
  assert.equal(scoreCandidate(data,candidate("BUY",0,90,120),1).result,"TIMEOUT");
});

test("SELL stop and BUY stop are losses", () => {
  assert.equal(scoreCandidate([{low:99,high:101},{low:89,high:101}],candidate("BUY",0,90,120),2).result,"LOSS");
  assert.equal(scoreCandidate([{low:99,high:101},{low:109,high:111}],candidate("SELL",0,110,80),2).result,"LOSS");
});

test("overlapping candidate is skipped until previous trade exits", () => {
  const data = [{low:99,high:101},{low:99,high:101},{low:99,high:121},{low:99,high:101},{low:99,high:121}];
  const selected = selectNonOverlappingCandidates(data,[
    candidate("BUY",0,90,120),candidate("BUY",1,90,120),candidate("BUY",3,90,120)
  ],5);
  assert.deepEqual(selected.map(x=>x.candidate.entryIndex),[0,3]);
});

test("invalid candidates are rejected", () => {
  assert.equal(scoreCandidate([],candidate("BUY",0,90,120),2).result,"INVALID_CANDIDATE");
});

test("timed-out trade holds its slot through the configured horizon", () => {
  const data = Array.from({length:6},()=>({low:99,high:101}));
  const selected = selectNonOverlappingCandidates(data,[
    candidate("BUY",0,90,120),candidate("BUY",2,90,120),candidate("BUY",4,90,120)
  ],3);
  assert.deepEqual(selected.map(x=>x.candidate.entryIndex),[0,4]);
});
