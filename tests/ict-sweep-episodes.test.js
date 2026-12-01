"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {analyzeSweepEpisodes}=require("../ict-sweep-episodes");
const events=[
{id:1,sweepIndex:10,direction:"BUY",ambiguous:false,pool:{level:2500},alternatives:{strictCloseMSSIndex:20}},
{id:2,sweepIndex:12,direction:"BUY",ambiguous:false,pool:{level:2500.04},alternatives:{strictCloseMSSIndex:30}},
{id:3,sweepIndex:30,direction:"BUY",ambiguous:false,pool:{level:2500},alternatives:{strictCloseMSSIndex:null}},
{id:4,sweepIndex:31,direction:"SELL",ambiguous:false,pool:{level:2500},alternatives:{strictCloseMSSIndex:40}},
{id:5,sweepIndex:32,direction:"BUY",ambiguous:true,pool:{level:2500},alternatives:{}}
];
test("gap sensitivity groups nearby same-direction same-level events",()=>{
 const r=analyzeSweepEpisodes(events,{gapWindowsBars:[1,5,15],levelDecimals:1});
 assert.equal(r.ok,true);assert.equal(r.nonAmbiguousEvents,4);
 assert.equal(r.gapSensitivity[1].episodes,4);
 assert.equal(r.gapSensitivity[5].episodes,3);
 assert.equal(r.gapSensitivity[15].episodes,3);
});
test("clusters keep direction distinct and break at threshold",()=>{
 const r=analyzeSweepEpisodes(events,{gapWindowsBars:[2],levelDecimals:1});
 const cs=r.episodesByGap[2];
 assert.equal(cs.length,4);assert.equal(cs[0].direction,"BUY");assert.equal(cs[2].direction,"BUY");assert.equal(cs[3].direction,"SELL");
});
test("ambiguous events excluded and invalid inputs fail closed",()=>{
 assert.equal(analyzeSweepEpisodes(events,{gapWindowsBars:[-1]}).ok,false);
 assert.equal(analyzeSweepEpisodes(null).ok,false);
});
test("episode MSS indicator is counted but caveat remains",()=>{
 const r=analyzeSweepEpisodes(events,{gapWindowsBars:[5]});
 assert.equal(r.gapSensitivity[5].episodesWithMSS,2);
 assert.match(r.caveat,/not a validated ICT rule/);
});
