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
 assert.equal(r.ok,true);assert.equal(r.nonAmbiguousEvents,5);assert.equal(r.gapSensitivity[1].episodeCount,5);
 assert.equal(r.gapSensitivity[1].lagSensitivity[5].matchedEpisodes,3);
 assert.equal(r.gapSensitivity[1].lagSensitivity[15].matchedEpisodes,3);
});
test("unique MSS index cannot be reused by multiple episodes",()=>{
 const dup=[ev[0],{...ev[2],alternatives:{strictCloseMSSIndex:13}}];
 const r=analyzeBoundedEpisodeMSS(dup,{gapWindowsBars:[1],mssLagWindowsBars:[5],levelDecimals:1});
 assert.equal(r.gapSensitivity[1].lagSensitivity[5].uniqueMSSCount,1);
 assert.equal(r.gapSensitivity[1].lagSensitivity[5].matchedEpisodes,1);
});
test("each lag cap excludes longer matches and records lag",()=>{
 const r=analyzeBoundedEpisodeMSS(ev,{gapWindowsBars:[5],mssLagWindowsBars:[5,60],levelDecimals:1});
 const short=r.gapSensitivity[5].lagSensitivity[5].assignments;
 assert.ok(short.every(x=>x.lagBars>0&&x.lagBars<=5));
 assert.ok(r.gapSensitivity[5].lagSensitivity[60].matchedEpisodes>=r.gapSensitivity[5].lagSensitivity[5].matchedEpisodes);
});
test("invalid parameters fail closed",()=>{assert.equal(analyzeBoundedEpisodeMSS(ev,{mssLagWindowsBars:[0]}).ok,false);assert.equal(analyzeBoundedEpisodeMSS(null).ok,false);});
