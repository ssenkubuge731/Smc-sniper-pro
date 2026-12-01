/**
 * Conservative, report-only ICT sequence outcome replay.
 * Entry: next candle open after FVG retest. Stop: sweep candle extreme plus buffer.
 * Fixed-R target; same-bar SL/TP ambiguity resolves conservatively to SL.
 * Data-end trades are censored and excluded from performance metrics.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
function replayICTSequenceOutcomes(candles,sequences,config={}) {
 const rr=config.targetR??2,maxBars=config.maxHoldBars??120,cost=config.roundTripCostPrice??0,buffer=config.stopBufferPrice??0;
 if(!Array.isArray(candles)||!Array.isArray(sequences)||!Number.isFinite(rr)||rr<=0||!Number.isInteger(maxBars)||maxBars<1||!Number.isFinite(cost)||cost<0||!Number.isFinite(buffer)||buffer<0)return {ok:false,reason:"INVALID_INPUT"};
 const trades=[],rejected=[];
 for(const s of sequences){
  if(s.reason!=="SEQUENCE_COMPLETE"||!Number.isInteger(s.entryIndex)||!Number.isInteger(s.sweepIndex)||!["BUY","SELL"].includes(s.direction))continue;
  const entryIndex=s.entryIndex+1,sweep=candles[s.sweepIndex],entryBar=candles[entryIndex];
  if(!sweep||!entryBar||!Number.isFinite(entryBar.open)){rejected.push({sweepIndex:s.sweepIndex,reason:"NO_NEXT_OPEN"});continue;}
  const entry=entryBar.open,stop=s.direction==="BUY"?sweep.low-buffer:sweep.high+buffer,risk=s.direction==="BUY"?entry-stop:stop-entry;
  if(!Number.isFinite(risk)||risk<=0){rejected.push({sweepIndex:s.sweepIndex,reason:"NON_POSITIVE_RISK"});continue;}
  const target=s.direction==="BUY"?entry+rr*risk:entry-rr*risk;
  let exit=null,outcome=null,ambiguous=false,barsHeld=0,badFuture=false;
  const endIndex=Math.min(candles.length-1,entryIndex+maxBars-1);
  for(let i=entryIndex;i<=endIndex;i++){
   const c=candles[i];barsHeld=i-entryIndex+1;
   if(!c||![c.open,c.high,c.low,c.close].every(Number.isFinite)){rejected.push({sweepIndex:s.sweepIndex,reason:"BAD_FUTURE_CANDLE"});badFuture=true;break;}
   const sl=s.direction==="BUY"?c.low<=stop:c.high>=stop,tp=s.direction==="BUY"?c.high>=target:c.low<=target;
   if(sl&&tp){ambiguous=true;outcome="STOP";exit=stop;break;}
   if(sl){outcome="STOP";exit=(s.direction==="BUY"&&c.open<stop)||(s.direction==="SELL"&&c.open>stop)?c.open:stop;break;}
   if(tp){outcome="TARGET";exit=(s.direction==="BUY"&&c.open>target)||(s.direction==="SELL"&&c.open<target)?c.open:target;break;}
  }
  if(badFuture)continue;
  if(exit===null){
   const last=candles[endIndex];
   if(!last||!Number.isFinite(last.close)){rejected.push({sweepIndex:s.sweepIndex,reason:"NO_VALID_TIMEOUT_CLOSE"});continue;}
   const fullyObserved=endIndex===entryIndex+maxBars-1;
   outcome=fullyObserved?"TIMEOUT":"CENSORED";
   exit=last.close;
  }
  const gross=s.direction==="BUY"?exit-entry:entry-exit,net=gross-cost;
  trades.push({sweepIndex:s.sweepIndex,direction:s.direction,entryIndex,entry,stop,target,exit,outcome,ambiguous,barsHeld,riskPrice:risk,grossR:+(gross/risk).toFixed(5),netR:+(net/risk).toFixed(5)});
 }
 const scored=trades.filter(t=>t.outcome!=="CENSORED"),censored=trades.filter(t=>t.outcome==="CENSORED");
 const wins=scored.filter(t=>t.netR>0).length,total=scored.reduce((a,t)=>a+t.netR,0);
 return {ok:true,settings:{targetR:rr,maxHoldBars:maxBars,stopBufferPrice:buffer,roundTripCostPrice:cost,entryRule:"next candle open after retest",censoredTradesExcludedFromMetrics:true},recordCount:trades.length,tradeCount:scored.length,censoredCount:censored.length,rejectedCount:rejected.length,wins,losses:scored.length-wins,winRatePct:scored.length?+(wins/scored.length*100).toFixed(2):null,totalNetR:+total.toFixed(5),expectancyNetR:scored.length?+(total/scored.length).toFixed(5):null,ambiguousBars:scored.filter(t=>t.ambiguous).length,timeoutCount:scored.filter(t=>t.outcome==="TIMEOUT").length,trades,rejected,caveat:"Exploratory proxy sequences. Costs are input in price units. No additional slippage model. Data-end censored trades are excluded from performance metrics; this is not evidence of a validated ICT edge."};
}
module.exports={replayICTSequenceOutcomes};
