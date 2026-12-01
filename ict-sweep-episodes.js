/**
 * ICT sweep-episode sensitivity diagnostic; no detector/strategy modifications.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
function analyzeSweepEpisodes(events, config={}) {
 const gaps=config.gapWindowsBars??[1,5,15,30,60];
 const levelDecimals=config.levelDecimals??1;
 if(!Array.isArray(events)||!Number.isInteger(levelDecimals)||levelDecimals<0||levelDecimals>8||
    !Array.isArray(gaps)||gaps.some(g=>!Number.isInteger(g)||g<0))
  return {ok:false,reason:"INVALID_INPUT"};
 const valid=events.filter(e=>!e.ambiguous&&e.direction&&Number.isInteger(e.sweepIndex)&&Number.isFinite(e.pool?.level));
 const normalized=valid.map(e=>({...e,key:e.direction+":"+Number(e.pool.level).toFixed(levelDecimals)}))
  .sort((a,b)=>a.sweepIndex-b.sweepIndex);
 const build=(gap)=> {
  const clusters=[];
  for(const e of normalized){
   let c=clusters[clusters.length-1];
   if(!c||c.key!==e.key||e.sweepIndex-c.lastIndex>gap){
    c={key:e.key,direction:e.direction,level:Number(e.pool.level),firstIndex:e.sweepIndex,lastIndex:e.sweepIndex,eventIds:[],mssIndices:[]};clusters.push(c);
   }
   c.lastIndex=e.sweepIndex;c.eventIds.push(e.id??e.sweepIndex);
   const m=e.alternatives?.strictCloseMSSIndex;
   if(Number.isInteger(m)&&m>e.sweepIndex)c.mssIndices.push(m);
  }
  return clusters;
 };
 const byGap=Object.fromEntries(gaps.map(g=>[g,build(g)]));
 const eventCount=normalized.length;
 const summary=Object.fromEntries(gaps.map(g=>{const c=byGap[g];return [g,{episodes:c.length,events:eventCount,eventsPerEpisode:eventCount/(c.length||1),episodesWithMSS:c.filter(x=>x.mssIndices.length).length}]}));
 return {ok:true,nonAmbiguousEvents:eventCount,gapSensitivity:summary,episodesByGap:byGap,
 caveat:"Grouping is a sensitivity analysis using rounded pool level and candle-gap thresholds, not a validated ICT rule. MSS references remain event-level associations and are not independently validated."};
}
module.exports={analyzeSweepEpisodes};
