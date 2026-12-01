"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {analyzeBoundedEpisodeMSS}=require("../ict-episode-mss-bounded");
const ev=[
 {id:"a",sweepIndex:10,direction:"BUY",ambiguous:false,pool:{level:2500},alternatives:{strictCloseMSSIndex:13}},
 {id:"b",sweepIndex:12,direction:"BUY",ambiguous:false,pool:{level:2500.04},alternatives:{strictCloseMSSIndex:17}},
 {id:"c",sweepIndex:30,direction:"BUY",ambiguous:false,pool:{level:2500},alternatives:{strictCloseMSSIndex:35}},
 {id:"d",sweepIndex:31,direction:"SELL",ambiguous:false,pool:{level:2500},alternatives:{strictCloseMSSIndex:31}},
 {id:"e",sweepIndex:50,direction:"BUY",ambiguous:false,pool:{level:2600},alternatives:{strictCloseMSSIndex:500}},
 {id:"f",sweepIndex:51,direction:"BUY",ambiguous:true,pool:{level:2600},alternatives:{strictCloseMSSIndex:55}}
];
test("bounded MSS requires strict chronology and lag window",()=>{
 const r=analyzeBoundedEpisodeMSS(ev,{gapWindowsBars:[1],mssLagWindowsBars:[5,15],levelDecimals:1});
 assert.equal(r.ok,true);
 assert.equal(r.gapSensitivity[1].episodeCount,4);
 assert.equal(r.gapSensitivity[1].lagSensitivity[5].matchedEpisodes,2);
 assert.equal(r.gapSensitivity[1].lagSensitivity[15].matchedEpisodes,2);
});
test("unique MSS index cannot be reused by multiple episodes",()=>{
 const dup=[ev[0],{...ev[2],alternatives:{strictCloseMSSIndex:13}}];
 const r=analyzeBoundedEpisodeMSS(dup,{gapWindowsBars:[1],mssLagWindowsBars:[5],levelDecimals:1});
 assert.equal(r.gapSensitivity[1].uniqueAssignedMSS,1);
 assert.equal(r.gapSensitivity[1].lagSensitivity[5].matchedEpisodes,1);
});
test("episode assignment is shortest-lag-first and records lag",()=>{
 const r=analyzeBoundedEpisodeMSS(ev,{gapWindowsBars:[5],mssLagWindowsBars:[5],levelDecimals:1});
 const assignments=r.gapSensitivity[5].assignments;
 assert.ok(assignments.every(x=>x.lagBars>0&&x.lagBars<=5));
 assert.equal(new Set(assignments.map(x=>x.mssIndex)).size,assignments.length);
});
test("invalid parameters fail closed",()=>{
 assert.equal(analyzeBoundedEpisodeMSS(ev,{mssLagWindowsBars:[0]}).ok,false);
 assert.equal(analyzeBoundedEpisodeMSS(null).ok,false);
});
