/**
 * Causal HTF context builder for the PDF-aligned ICT replay.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 *
 * HTF candles must include explicit closeTimestamp values. A swing is usable
 * only after its right-hand confirmation bars have closed. No future bars
 * are read when producing a snapshot.
 */
"use strict";

function timestampMs(value) {
  if (Number.isFinite(value)) return value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function validBar(c) {
  return c && Number.isFinite(timestampMs(c.closeTimestamp)) &&
    [c.open,c.high,c.low,c.close].every(Number.isFinite) &&
    c.high >= Math.max(c.open,c.close,c.low) &&
    c.low <= Math.min(c.open,c.close,c.high);
}

function findConfirmedPivots(candles, lookback, endIndex) {
  const highs=[], lows=[];
  for (let i=lookback; i<=endIndex-lookback; i++) {
    const c=candles[i];
    let isHigh=true, isLow=true;
    for(let j=i-lookback;j<=i+lookback;j++) {
      if(j===i) continue;
      if(candles[j].high>=c.high) isHigh=false;
      if(candles[j].low<=c.low) isLow=false;
    }
    if(isHigh) highs.push({price:c.high,index:i,confirmedAtIndex:i+lookback});
    if(isLow) lows.push({price:c.low,index:i,confirmedAtIndex:i+lookback});
  }
  return {highs,lows};
}

function validateHTFInput({candles,lookback,liquidityTolerance}) {
  if(!Array.isArray(candles) || candles.length < lookback*2+3 ||
     !Number.isInteger(lookback) || lookback<1 ||
     !Number.isFinite(liquidityTolerance) || liquidityTolerance<0) return "INVALID_HTF_CONTEXT_INPUT";
  for(let i=0;i<candles.length;i++) {
    if(!validBar(candles[i])) return "INVALID_HTF_CANDLE_OR_CLOSE_TIMESTAMP_"+i;
    if(i && timestampMs(candles[i].closeTimestamp)<=timestampMs(candles[i-1].closeTimestamp)) return "HTF_CANDLES_NOT_CHRONOLOGICAL";
  }
  return null;
}

function buildICTHTFContextSnapshots(input={}) {
  const {candles,lookback,liquidityTolerance}=input;
  const error=validateHTFInput(input);
  if(error) return {ok:false,reason:error,snapshots:[]};
  const snapshots=[];
  for(let i=lookback*2;i<candles.length;i++) {
    const prefix=candles.slice(0,i+1);
    const {highs,lows}=findConfirmedPivots(prefix,lookback,i);
    const availableHighs=highs.filter(p=>p.confirmedAtIndex<=i);
    const availableLows=lows.filter(p=>p.confirmedAtIndex<=i);
    if(availableHighs.length<2 || availableLows.length<1) continue;
    const current=prefix[prefix.length-1];
    const priorHighs=availableHighs.filter(p=>p.index<i).sort((a,b)=>b.index-a.index);
    const priorLows=availableLows.filter(p=>p.index<i).sort((a,b)=>b.index-a.index);
    const latestHigh=priorHighs[0], latestLow=priorLows[0];
    if(!latestHigh || !latestLow || latestLow.price>=latestHigh.price) continue;
    let direction=null, target=null, targetType=null;
    if(current.close>latestHigh.price) {
      direction="BUY";
      const candidates=availableHighs.filter(p=>p.price>current.close+liquidityTolerance &&\n        prefix.slice(p.index+1).every(bar=>bar.high<p.price-liquidityTolerance)).sort((a,b)=>a.price-b.price);
      if(candidates.length) { target=candidates[0].price; targetType="BUY_SIDE_LIQUIDITY"; }
    } else if(current.close<latestLow.price) {
      direction="SELL";
      const candidates=availableLows.filter(p=>p.price<current.close-liquidityTolerance &&\n        prefix.slice(p.index+1).every(bar=>bar.low>p.price+liquidityTolerance)).sort((a,b)=>b.price-a.price);
      if(candidates.length) { target=candidates[0].price; targetType="SELL_SIDE_LIQUIDITY"; }
    }
    if(!direction || !Number.isFinite(target)) continue;
    const asOfTimestamp=new Date(timestampMs(current.closeTimestamp)).toISOString();
    snapshots.push({
      asOfTimestamp,
      context:{
        asOfTimestamp,
        structureBias:direction,
        draw:{direction,targetPrice:target,untapped:true,type:targetType},
        dealingRange:{low:latestLow.price,high:latestHigh.price},
        source:{timeframe:input.timeframe||"HTF",method:"CONFIRMED_SWING_BREAK_AND_NEXT_CONFIRMED_SWING_LIQUIDITY"}
      }
    });
  }
  return {ok:true,snapshots,snapshotCount:snapshots.length,
    method:"CAUSAL_CONFIRMED_SWING_STRUCTURE",lookback,liquidityTolerance};
}

module.exports={timestampMs,validateHTFInput,buildICTHTFContextSnapshots};
