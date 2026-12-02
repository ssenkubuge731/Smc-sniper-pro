"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {analyzeOpenSessionFlatMinutes,HOLIDAY_CANDIDATES_2025}=require("../ict-xauusd-open-session-flat-diagnostic");
const ts=s=>Date.parse(s),flat=timestamp=>({timestamp,open:2000,high:2000,low:2000,close:2000}),moving=timestamp=>({timestamp,open:2000,high:2001,low:1999,close:2000.5});
test("tags a candidate holiday without asserting a confirmed XAU closure",()=>{const t=ts("2025-01-20T15:00:00Z"),r=analyzeOpenSessionFlatMinutes([flat(t)],[flat(t)]);assert.equal(r.daily[0].holidayCandidate,"Martin Luther King Jr. Day");assert.equal(r.holidayCandidateSummary.candidateDateBothFlatMinutes,1);assert.match(r.policy,/not confirmed/);});
test("distinguishes BID-only, ASK-only, both-flat and neither-flat",()=>{const t=ts("2025-01-21T15:00:00Z"),r=analyzeOpenSessionFlatMinutes([flat(t),flat(t+60000),moving(t+120000)],[moving(t),flat(t+60000),moving(t+120000)]);assert.deepEqual(r.flatCounts,{bidFlat:2,askFlat:1,bothFlat:1,bidOnlyFlat:1,askOnlyFlat:0});});
test("counts repeated flat pairs and longest run without dropping rows",()=>{const t=ts("2025-01-21T15:00:00Z"),a=[flat(t),flat(t+60000),flat(t+120000)],r=analyzeOpenSessionFlatMinutes(a,a);assert.equal(r.matchedOpenSessionMinutes,3);assert.equal(r.bothFlatConsecutivePairs,2);assert.equal(r.daily[0].longestBothFlatRun,3);});
test("excludes weekly market-closed minutes",()=>{const t=ts("2025-01-18T15:00:00Z"),r=analyzeOpenSessionFlatMinutes([flat(t)],[flat(t)]);assert.equal(r.matchedOpenSessionMinutes,0);assert.equal(r.daily.length,0);});
test("holiday candidate calendar is explicit and immutable",()=>{assert.equal(HOLIDAY_CANDIDATES_2025["2025-12-25"],"Christmas Day");assert.equal(Object.isFrozen(HOLIDAY_CANDIDATES_2025),true);});
