/**
 * Bounded, episode-level MSS association sensitivity diagnostic.
 * Report-only: does not modify ICT detectors or trading strategy.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const {analyzeSweepEpisodes}=require("./ict-sweep-episodes");
function analyzeBoundedEpisodeMSS(events,config={}) {
 const gaps=config.gapWindowsBars??[1,5,15,30,60],lags=config.mssLagWindowsBars??[5,15,30,60],dec=config.levelDecimals??1;
 if(!Array.isArray(events)||!Array.isArray(gaps)||!Array.isArray(lags)||gaps.some(x=>!Number.isInteger(x)||x<0)||lags.some(x=>!Number.isInteger(x)||x<1)||!Number.isInteger(dec)||dec<0||dec>8)return {ok:false,reason:"INVALID_INPUT"};
 const base=analyzeSweepEpisodes(events,{gapWindowsBars:gaps,levelDecimals:dec});if(!base.ok)return base;
 const valid=events.filter(e=>!e.ambiguous&&e.direction&&Number.isInteger(e.sweepIndex)&&Number.isFinite(e.pool?.level));
 const output={};
 for(const gap of gaps){
  const eps=base.episodesByGap[gap].map((c,i)=>({...c,episodeId:i+1,candidates:[]}));
  for(const e of valid){const key=e.direction+":"+Number(e.pool.level).toFixed(dec),ep=eps.find(x=>x.key===key&&e.sweepIndex>=x.firstIndex&&e.sweepIndex<=x.lastIndex);if(!ep)continue;
   const m=e.alternatives?.strictCloseMSSIndex;if(Number.isInteger(m)&&m>e.sweepIndex)ep.candidates.push({sweepIndex:e.sweepIndex,mssIndex:m,lagBars:m-e.sweepIndex,eventId:e.id??e.sweepIndex});
  }
  const summaries={};
  for(const lagWindow of lags){
   const pairs=eps.flatMap(ep=>ep.candidates.filter(c=>c.lagBars<=lagWindow).map(c=>({...c,episodeId:ep.episodeId,episodeFirstIndex:ep.firstIndex,episodeLastIndex:ep.lastIndex}))).sort((a,b)=>a.lagBars-b.lagBars||a.mssIndex-b.mssIndex||a.sweepIndex-b.sweepIndex||a.episodeId-b.episodeId);
   const assigned=new Map(),used=new Set();for(const p of pairs){if(used.has(p.mssIndex)||assigned.has(p.episodeId))continue;assigned.set(p.episodeId,p);used.add(p.mssIndex);}
   const matches=[...assigned.values()].sort((a,b)=>a.episodeId-b.episodeId);
   summaries[lagWindow]={episodeCount:eps.length,matchedEpisodes:matches.length,matchRatePct:+(matches.length/(eps.length||1)*100).toFixed(2),uniqueMSSCount:used.size,medianLagBars:median(matches.map(p=>p.lagBars)),assignments:matches};
  }
  output[gap]={episodeCount:eps.length,episodesWithAnyCandidate:eps.filter(e=>e.candidates.length).length,lagSensitivity:summaries};
 }
 return {ok:true,nonAmbiguousEvents:valid.length,gapSensitivity:output,caveat:"For each gap/lag pair, candidate strict-close MSS indices must be strictly after a sweep and within the lag cap. Greedy shortest-lag-first assigns each MSS index and episode at most once. Pool identity is approximated by direction plus rounded level; these are associations, not validated ICT setups."};
}
function median(xs){if(!xs.length)return null;const a=[...xs].sort((x,y)=>x-y),m=Math.floor(a.length/2);return a.length%2?a[m]:(a[m-1]+a[m])/2;}
module.exports={analyzeBoundedEpisodeMSS};
