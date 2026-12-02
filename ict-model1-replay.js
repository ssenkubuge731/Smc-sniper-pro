/**
 * ICT Model 1: Liquidity sweep + MSS + displacement + FVG.
 * Report-only historical replay. Waits for zone retest, then a closed
 * directional candle breaking the immediately prior candle's extreme.
 * Entry is the next candle open. No execution path.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";

function replayICTModel1(candles, sequences, config = {}) {
  const targetR = config.targetR ?? 2;
  const maxHoldBars = config.maxHoldBars ?? 120;
  const confirmationWindowBars = config.confirmationWindowBars ?? 5;
  const stopBufferPrice = config.stopBufferPrice ?? 0;
  const roundTripCostPrice = config.roundTripCostPrice ?? 0;
  if (!Array.isArray(candles) || !Array.isArray(sequences) ||
      !Number.isFinite(targetR) || targetR <= 0 ||
      !Number.isInteger(maxHoldBars) || maxHoldBars < 1 ||
      !Number.isInteger(confirmationWindowBars) || confirmationWindowBars < 1 ||
      !Number.isFinite(stopBufferPrice) || stopBufferPrice < 0 ||
      !Number.isFinite(roundTripCostPrice) || roundTripCostPrice < 0) {
    return { ok: false, reason: "INVALID_INPUT" };
  }

  const trades = [], rejected = [];
  const valid = c => c && [c.open,c.high,c.low,c.close].every(Number.isFinite) &&
    c.high >= Math.max(c.open,c.close,c.low) && c.low <= Math.min(c.open,c.close,c.high);

  for (const s of sequences) {
    const ordered = s && s.reason === "SEQUENCE_COMPLETE" &&
      [s.sweepIndex,s.mssIndex,s.displacementIndex,s.fvgIndex,s.entryIndex]
        .every(Number.isInteger) &&
      s.sweepIndex < s.mssIndex && s.mssIndex <= s.displacementIndex &&
      s.displacementIndex < s.fvgIndex && s.fvgIndex < s.entryIndex;
    if (!ordered || !["BUY","SELL"].includes(s.direction) || !s.fvg ||
        !Number.isFinite(s.fvg.low) || !Number.isFinite(s.fvg.high) ||
        s.fvg.low >= s.fvg.high || s.fvg.direction && s.fvg.direction !== s.direction) {
      rejected.push({ sweepIndex: s?.sweepIndex ?? null, reason: "MODEL1_SEQUENCE_INVALID" });
      continue;
    }
    const sweep = candles[s.sweepIndex], retest = candles[s.entryIndex];
    if (!valid(sweep) || !valid(retest)) {
      rejected.push({ sweepIndex:s.sweepIndex, reason:"INVALID_SWEEP_OR_RETEST_CANDLE" });
      continue;
    }
    const zone = s.fvg;
    if (!(retest.low <= zone.high && retest.high >= zone.low)) {
      rejected.push({ sweepIndex:s.sweepIndex, reason:"FVG_RETEST_NOT_OBSERVED" });
      continue;
    }

    let confirmationIndex = null, entryIndex = null, failed = null;
    const lastConfirm = Math.min(candles.length - 2, s.entryIndex + confirmationWindowBars);
    for (let i=s.entryIndex+1; i<=lastConfirm; i++) {
      const prior = candles[i-1], c = candles[i];
      if (!valid(prior) || !valid(c)) { failed="INVALID_CONFIRMATION_CANDLE"; break; }
      const invalidated = s.direction === "BUY"
        ? c.close < zone.low || c.close < sweep.low
        : c.close > zone.high || c.close > sweep.high;
      if (invalidated) { failed="SETUP_INVALIDATED_BEFORE_CONFIRMATION"; break; }
      const confirmed = s.direction === "BUY"
        ? c.close > c.open && c.close > prior.high
        : c.close < c.open && c.close < prior.low;
      if (confirmed) { confirmationIndex=i; entryIndex=i+1; break; }
    }
    if (failed) { rejected.push({sweepIndex:s.sweepIndex,reason:failed}); continue; }
    if (confirmationIndex === null || !valid(candles[entryIndex])) {
      rejected.push({sweepIndex:s.sweepIndex,reason:"DIRECTIONAL_CLOSE_CONFIRMATION_NOT_FOUND"}); continue;
    }

    const entry = candles[entryIndex].open;
    const stop = s.direction === "BUY" ? sweep.low-stopBufferPrice : sweep.high+stopBufferPrice;
    const risk = s.direction === "BUY" ? entry-stop : stop-entry;
    if (!Number.isFinite(risk) || risk <= 0) {
      rejected.push({sweepIndex:s.sweepIndex,reason:"NON_POSITIVE_RISK"}); continue;
    }
    const target = s.direction === "BUY" ? entry+targetR*risk : entry-targetR*risk;
    const end = Math.min(candles.length-1,entryIndex+maxHoldBars-1);
    let exit=null,outcome=null,ambiguous=false,barsHeld=0,bad=false;
    for (let i=entryIndex;i<=end;i++) {
      const c=candles[i]; barsHeld=i-entryIndex+1;
      if (!valid(c)) { bad=true; break; }
      const sl=s.direction==="BUY"?c.low<=stop:c.high>=stop;
      const tp=s.direction==="BUY"?c.high>=target:c.low<=target;
      if (sl&&tp) { exit=stop;outcome="STOP";ambiguous=true;break; }
      if (sl) { exit=(s.direction==="BUY"&&c.open<stop)||(s.direction==="SELL"&&c.open>stop)?c.open:stop;outcome="STOP";break; }
      if (tp) { exit=(s.direction==="BUY"&&c.open>target)||(s.direction==="SELL"&&c.open<target)?c.open:target;outcome="TARGET";break; }
    }
    if (bad) { rejected.push({sweepIndex:s.sweepIndex,reason:"INVALID_FUTURE_CANDLE"}); continue; }
    if (exit===null) {
      exit=candles[end].close;
      outcome=end===entryIndex+maxHoldBars-1?"TIMEOUT":"CENSORED";
    }
    const gross=s.direction==="BUY"?exit-entry:entry-exit;
    trades.push({model:"ICT_MODEL_1_SWEEP_MSS_FVG",direction:s.direction,sweepIndex:s.sweepIndex,
      mssIndex:s.mssIndex,displacementIndex:s.displacementIndex,fvgIndex:s.fvgIndex,
      retestIndex:s.entryIndex,confirmationIndex,entryIndex,entry,stop,target,exit,outcome,
      ambiguous,barsHeld,riskPrice:risk,grossR:+(gross/risk).toFixed(5),
      netR:+((gross-roundTripCostPrice)/risk).toFixed(5)});
  }
  const scored=trades.filter(t=>t.outcome!=="CENSORED"),wins=scored.filter(t=>t.netR>0).length;
  const total=scored.reduce((sum,t)=>sum+t.netR,0);
  return {ok:true,model:"ICT_MODEL_1_SWEEP_MSS_FVG",
    settings:{targetR,maxHoldBars,confirmationWindowBars,stopBufferPrice,roundTripCostPrice,
      confirmation:"BUY bullish close above immediately previous candle high; SELL bearish close below immediately previous candle low",
      entry:"next candle open after confirmation close",sameBarAmbiguity:"STOP",censoredExcluded:true},
    recordCount:trades.length,tradeCount:scored.length,censoredCount:trades.length-scored.length,
    rejectedCount:rejected.length,wins,losses:scored.length-wins,
    winRatePct:scored.length?+(wins/scored.length*100).toFixed(2):null,
    totalNetR:+total.toFixed(5),expectancyNetR:scored.length?+(total/scored.length).toFixed(5):null,
    trades,rejected,caveat:"Model-specific replay of supplied sequence observations. Sequence detector thresholds, source data quality and unresolved ICT rules remain research limitations; this is not proof of profitability."};
}
module.exports={replayICTModel1};
