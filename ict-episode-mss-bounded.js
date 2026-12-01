/**
 * Bounded, episode-level MSS association sensitivity diagnostic.
 * Report-only: does not modify ICT detectors or trading strategy.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const {analyzeSweepEpisodes}=require("./ict-sweep-episodes");

function analyzeBoundedEpisodeMSS(events, config={}) {
 const gaps=config.gapWindowsBars??[1,5,15,30,60];
 const lagWindows=config.mssLagWindowsBars??[5,15,30,60];
 const levelDecimals=config.levelDecimals??1;
 if(!Array.isArray(events)||!Array.isArray(gaps)||!Array.isArray(lagWindows)||
    gaps.some(x=>!Number.isInteger(x)||x<0)||lagWindows.some(x=>!Number.isInteger(x)||x<1)||
    !Number.isInteger(levelDecimals)||levelDecimals<0||levelDecimals>8)
  return {ok:false,reason:"INVALID_INPUT"};
 const base=analyzeSweepEpisodes(events,{gapWindowsBars:gaps,levelDecimals});
 if(!base.ok)return base;
 const valid=events.filter(e=>!e.ambiguous&&e.direction&&Number.isInteger(e.sweepIndex)&&Number.isFinite(e.pool?.level));
 const results={};
 for(const gap of gaps){
  const episodes=base.episodesByGap[gap].map((c,i)=>({...c,episodeId:i+1,candidates:[]}));
  for(const e of valid){
   const key=e.direction+":"+Number(e.pool.level).toFixed(levelDecimals);
   const episode=episodes.find(c=>c.key===key&&e.sweepIndex>=c.firstIndex&&e.sweepIndex<=c.lastIndex);
   if(!episode)continue;
   const m=e.alternatives?.strictCloseMSSIndex;
   if(Number.isInteger(m)&&m>e.sweepIndex)episode.candidates.push({sweepIndex:e.sweepIndex,mssIndex:m,lagBars:m-e.sweepIndex,eventId:e.id??e.sweepIndex});
  }
  const pairs=episodes.flatMap(ep=>ep.candidates.map(c=>({...c,episodeId:ep.episodeId,episodeFirstIndex:ep.firstIndex,episodeLastIndex:ep.lastIndex})))
    .sort((a,b)=>a.lagBars-b.lagBars||a.mssIndex-b.mssIndex||a.sweepIndex-b.sweepIndex||a.episodeId-b.episodeId);
  const assigned=new Map(),usedMSS=new Set();
  for(const p of pairs){if(usedMSS.has(p.mssIndex)||assigned.has(p.episodeId))continue;assigned.set(p.episodeId,p);usedMSS.add(p.mssIndex);}
  const summary={};
  for(const window of lagWindows){
   const matched=[...assigned.values()].filter(p=>p.lagBars<=window);
   summary[window]={episodes:episodes.length,matchedEpisodes:matched.length,matchRatePct:+(matched.length/(episodes.length||1)*100).toFixed(2),uniqueMSS:matched.length,medianLagBars:median(matched.map(p=>p.lagBars))};
  }
  results[gap]={episodeCount:episodes.length,episodesWithCandidateMSS:episodes.filter(e=>e.candidates.length).length,uniqueAssignedMSS:assigned.size,lagSensitivity:summary,assignments:[...assigned.values()].sort((a,b)=>a.episodeId-b.episodeId)};
 }
 return {ok:true,nonAmbiguousEvents:valid.length,gapSensitivity:results,caveat:"Each strict-close MSS index is assigned to at most one episode. Candidate MSS must be strictly after its sweep and within the tested lag window. Matching uses shortest lag first across episode candidates; results are diagnostic associations, not validated ICT setups or trades."};
}
function median(xs){if(!xs.length)return null;const a=[...xs].sort((x,y)=>x-y),m=Math.floor(a.length/2);return a.length%2?a[m]:(a[m-1]+a[m])/2;}
module.exports={analyzeBoundedEpisodeMSS};
