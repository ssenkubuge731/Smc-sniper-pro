"use strict";
const test=require("node:test"); const assert=require("node:assert/strict");
const m=require("../data/ict-xauusd-2025-research-flags.json");
test("research manifest has exactly 103 unique sorted UTC mirror-only minutes",()=>{
 assert.equal(m.mirrorOnlyNoDirectTickMinutes.length,103);
 assert.equal(new Set(m.mirrorOnlyNoDirectTickMinutes).size,103);
 assert.deepEqual(m.mirrorOnlyNoDirectTickMinutes,[...m.mirrorOnlyNoDirectTickMinutes].sort());
 for(const t of m.mirrorOnlyNoDirectTickMinutes){assert.ok(Number.isFinite(Date.parse(t)),t);assert.ok(t.endsWith("+00:00"),t);}
});
test("three source-disagreement minutes are separately flagged",()=>{
 assert.deepEqual(m.sourceDisagreementMinutes,["2025-03-07T01:51:00Z","2025-03-07T01:53:00Z","2025-04-16T14:16:00Z"]);
});
test("manifest is metadata only and cannot mutate raw data",()=>{
 assert.equal(m.rawDataMutation,false);
 assert.equal(m.instrument,"XAUUSD"); assert.equal(m.timeframe,"M1");
 assert.equal(m.provenance.contextArtifactIds.length,6);
});
