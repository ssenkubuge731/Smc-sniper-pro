/**
 * Conservative, report-only ICT sequence outcome replay.
 * Entry: next candle open after FVG retest. Stop: sweep candle extreme plus buffer.
 * Fixed-R target; same-bar SL/TP ambiguity resolves conservatively to SL.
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
  let exit=null,outcome="TIMEOUT",ambiguous=false,barsHeld=0;
  for(let i=entryIndex;i<=Math.min(candles.length-1,entryIndex+maxBars);i++){
   const c=candles[i];barsHeld=i-entryIndex+1;
   if(!c||![c.open,c.high,c.low].every(Number.isFinite)){rejected.push({sweepIndex:s.sweepIndex,reason:"BAD_FUTURE_CANDLE"});exit=null;break;}
   const sl=s.direction==="BUY"?c.low<=stop:c.high>=stop,tp=s.direction==="BUY"?c.high>=target:c.low<=target;
   if(sl&&tp){ambiguous=true;outcome="STOP";exit=stop;break;}
   if(sl){outcome="STOP";exit=(s.direction==="BUY"&&c.open<stop)||(s.direction==="SELL"&&c.open>stop)?c.open:stop;break;}
   if(tp){outcome="TARGET";exit=(s.direction==="BUY"&&c.open>target)||(s.direction==="SELL"&&c.open<target)?c.open:target;break;}
  }
  if(exit===null)continue;
  const gross=s.direction==="BUY"?exit-entry:entry-exit,net=gross-cost;
  trades.push({sweepIndex:s.sweepIndex,direction:s.direction,entryIndex,entry,stop,target,exit,outcome,ambiguous,barsHeld,riskPrice:risk,grossR:+(gross/risk).toFixed(5),netR:+(net/risk).toFixed(5)});
 }
 const wins=trades.filter(t=>t.netR>0).length,total=trades.reduce((a,t)=>a+t.netR,0);
 return {ok:true,settings:{targetR:rr,maxHoldBars:maxBars,stopBufferPrice:buffer,roundTripCostPrice:cost,entryRule:"next candle open after retest"},tradeCount:trades.length,rejectedCount:rejected.length,wins,losses:trades.length-wins,winRatePct:trades.length?+(wins/trades.length*100).toFixed(2):null,totalNetR:+total.toFixed(5),expectancyNetR:trades.length?+(total/trades.length).toFixed(5):null,ambiguousBars:trades.filter(t=>t.ambiguous).length,timeoutCount:trades.filter(t=>t.outcome==="TIMEOUT").length,trades,rejected,caveat:"Exploratory proxy sequences. Costs are input in price units. No additional slippage model. Not evidence of a validated ICT edge."};
}
module.exports={replayICTSequenceOutcomes};
