/**
 * Non-mutating sensitivity comparison for ICT replay research flags.
 * Baseline records remain untouched; sensitivity reports separately exclude any
 * setup whose sweep-to-exit path intersects a flagged minute.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
function summarize(trades) {
  const scored=trades.filter(t=>t.outcome!=="CENSORED");
  const wins=scored.filter(t=>t.netR>0).length;
  const total=scored.reduce((sum,t)=>sum+t.netR,0);
  return {
    records:trades.length,scoredTrades:scored.length,
    censoredTrades:trades.length-scored.length,wins,losses:scored.length-wins,
    winRatePct:scored.length?+(wins/scored.length*100).toFixed(2):null,
    totalNetR:+total.toFixed(5),
    expectancyNetR:scored.length?+(total/scored.length).toFixed(5):null,
    ambiguousBars:scored.filter(t=>t.ambiguous).length,
    timeoutCount:scored.filter(t=>t.outcome==="TIMEOUT").length
  };
}
function compareFlaggedSensitivity(candles,sequences,replayResult,manifest) {
  if(!Array.isArray(candles)||!Array.isArray(sequences)||!replayResult?.ok||
     !Array.isArray(replayResult.trades)||!manifest||
     !Array.isArray(manifest.mirrorOnlyNoDirectTickMinutes)||
     !Array.isArray(manifest.sourceDisagreementMinutes))
    return {ok:false,reason:"INVALID_SENSITIVITY_INPUT"};
  const minuteSet=new Set([
    ...manifest.mirrorOnlyNoDirectTickMinutes,
    ...manifest.sourceDisagreementMinutes
  ].map(value=>Math.floor(Date.parse(value)/60000)));
  if([...minuteSet].some(n=>!Number.isFinite(n)))return {ok:false,reason:"INVALID_FLAG_TIMESTAMP"};
  const flaggedIndices=[];
  for(let i=0;i<candles.length;i++)
    if(minuteSet.has(Math.floor(candles[i].timestamp/60000)))flaggedIndices.push(i);
  const flaggedIndexSet=new Set(flaggedIndices);
  const touches=(from,to)=>{
    if(!Number.isInteger(from)||!Number.isInteger(to)||to<from)return false;
    for(let i=from;i<=to;i++)if(flaggedIndexSet.has(i))return true;
    return false;
  };
  const affectedTrades=[],retainedTrades=[];
  for(const trade of replayResult.trades){
    const exitIndex=trade.entryIndex+trade.barsHeld-1;
    const affected=touches(trade.sweepIndex,exitIndex);
    (affected?affectedTrades:retainedTrades).push({...trade,flaggedExitIndex:exitIndex});
  }
  const affectedSequences=sequences.filter(s=>{
    const end=[s.mssIndex,s.displacementIndex,s.fvgIndex,s.entryIndex]
      .filter(Number.isInteger).reduce((a,b)=>Math.max(a,b),s.sweepIndex);
    return touches(s.sweepIndex,end);
  });
  return {
    ok:true,policy:"Exclude a setup only in the separate sensitivity view when any flagged minute intersects its sweep-to-exit candle path. Baseline replay and raw candles are unchanged. This is a sensitivity exclusion, not a claim that flagged prices are wrong.",
    flagCounts:{mirrorOnlyNoDirectTick:manifest.mirrorOnlyNoDirectTickMinutes.length,sourceDisagreement:manifest.sourceDisagreementMinutes.length,uniqueFlaggedMinutes:minuteSet.size,flaggedMinutesPresentInInput:flaggedIndices.length},
    sequenceImpact:{totalSequences:sequences.length,affectedSequences:affectedSequences.length,completedAffectedSequences:affectedSequences.filter(s=>s.reason==="SEQUENCE_COMPLETE").length},
    tradeImpact:{baselineRecords:replayResult.trades.length,affectedRecords:affectedTrades.length,retainedRecords:retainedTrades.length},
    baseline:summarize(replayResult.trades),
    flaggedExcluded:summarize(retainedTrades),
    affectedTradeRefs:affectedTrades.map(t=>({sweepIndex:t.sweepIndex,entryIndex:t.entryIndex,exitIndex:t.flaggedExitIndex,direction:t.direction,outcome:t.outcome,netR:t.netR})),
    retainedTradeRefs:retainedTrades.map(t=>({sweepIndex:t.sweepIndex,entryIndex:t.entryIndex,exitIndex:t.flaggedExitIndex,direction:t.direction,outcome:t.outcome,netR:t.netR}))
  };
}
module.exports={compareFlaggedSensitivity};
