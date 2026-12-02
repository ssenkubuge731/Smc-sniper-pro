/**
 * Report-only ICT sequence outcome replay.
 * Entry requires a closed directional confirmation candle after the FVG retest:
 * BUY close > prior candle high; SELL close < prior candle low.
 * Entry is the following candle open. Stop: sweep extreme plus buffer.
 * Same-bar SL/TP ambiguity resolves conservatively to SL.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
function replayICTSequenceOutcomes(candles,sequences,config={}) {
 const rr=config.targetR??2,maxBars=config.maxHoldBars??120,cost=config.roundTripCostPrice??0,buffer=config.stopBufferPrice??0;
 if(!Array.isArray(candles)||!Array.isArray(sequences)||!Number.isFinite(rr)||rr<=0||!Number.isInteger(maxBars)||maxBars<1||!Number.isFinite(cost)||cost<0||!Number.isFinite(buffer)||buffer<0)return {ok:false,reason:"INVALID_INPUT"};
 const trades=[],rejected=[];
 for(const s of sequences){
  if(s.reason!=="SEQUENCE_COMPLETE"||!Number.isInteger(s.entryIndex)||!Number.isInteger(s.sweepIndex)||!["BUY","SELL"].includes(s.direction))continue;
  const touchIndex=s.entryIndex,touch=candles[touchIndex],confirmationIndex=touchIndex+1,confirmation=candles[confirmationIndex],entryIndex=confirmationIndex+1,entryBar=candles[entryIndex],sweep=candles[s.sweepIndex],zone=s.fvg;
  if(!touch||!confirmation||!entryBar||!sweep||!zone||![zone.low,zone.high].every(Number.isFinite)||zone.low>=zone.high){rejected.push({sweepIndex:s.sweepIndex,reason:"MISSING_RETEST_CONFIRMATION_OR_ZONE"});continue;}
  const touched=touch.low<=zone.high&&touch.high>=zone.low;
  if(!touched){rejected.push({sweepIndex:s.sweepIndex,reason:"FVG_RETEST_NOT_CONFIRMED"});continue;}
  if(![touch.open,touch.high,touch.low,touch.close,confirmation.open,confirmation.high,confirmation.low,confirmation.close,entryBar.open].every(Number.isFinite)){rejected.push({sweepIndex:s.sweepIndex,reason:"INVALID_CONFIRMATION_OR_ENTRY_CANDLE"});continue;}
  const confirmed=s.direction==="BUY"?(confirmation.close>confirmation.open&&confirmation.close>touch.high):(confirmation.close<confirmation.open&&confirmation.close<touch.low);
  if(!confirmed){rejected.push({sweepIndex:s.sweepIndex,reason:"DIRECTIONAL_CLOSE_AND_PREVIOUS_EXTREME_BREAK_REQUIRED"});continue;}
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
  if(exit===null){const last=candles[endIndex];if(!last||!Number.isFinite(last.close)){rejected.push({sweepIndex:s.sweepIndex,reason:"NO_VALID_TIMEOUT_CLOSE"});continue;}const fullyObserved=endIndex===entryIndex+maxBars-1;outcome=fullyObserved?"TIMEOUT":"CENSORED";exit=last.close;}
  const gross=s.direction==="BUY"?exit-entry:entry-exit,net=gross-cost;
  trades.push({sweepIndex:s.sweepIndex,direction:s.direction,touchIndex,confirmationIndex,entryIndex,entry,stop,target,exit,outcome,ambiguous,barsHeld,riskPrice:risk,grossR:+(gross/risk).toFixed(5),netR:+(net/risk).toFixed(5)});
 }
 const scored=trades.filter(t=>t.outcome!=="CENSORED"),censored=trades.filter(t=>t.outcome==="CENSORED"),wins=scored.filter(t=>t.netR>0).length,total=scored.reduce((a,t)=>a+t.netR,0);
 return {ok:true,settings:{targetR:rr,maxHoldBars:maxBars,stopBufferPrice:buffer,roundTripCostPrice:cost,entryRule:"after FVG retest, next candle must close in trade direction beyond retest candle high/low; enter at following candle open",confirmationRule:"BUY: bullish close above previous candle high; SELL: bearish close below previous candle low",censoredTradesExcludedFromMetrics:true},recordCount:trades.length,tradeCount:scored.length,censoredCount:censored.length,rejectedCount:rejected.length,wins,losses:scored.length-wins,winRatePct:scored.length?+(wins/scored.length*100).toFixed(2):null,totalNetR:+total.toFixed(5),expectancyNetR:scored.length?+(total/scored.length).toFixed(5):null,ambiguousBars:scored.filter(t=>t.ambiguous).length,timeoutCount:scored.filter(t=>t.outcome==="TIMEOUT").length,trades,rejected,caveat:"Exploratory proxy sequences, not model-by-model validated ICT setups. Costs are input in price units; no additional slippage model. Data-end censored trades are excluded. Results are not evidence of a validated ICT edge."};
}
module.exports={replayICTSequenceOutcomes};
