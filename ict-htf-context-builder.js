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
  if(!Array.isArray(candles) || !Number.isInteger(lookback) || lookback<1 ||
     candles.length < lookback*2+3 ||
     !Number.isFinite(liquidityTolerance) || liquidityTolerance<0) return "INVALID_HTF_CONTEXT_INPUT";
  for(let i=0;i<candles.length;i++) {
    if(!validBar(candles[i])) return "INVALID_HTF_CANDLE_OR_CLOSE_TIMESTAMP_"+i;
    if(i && timestampMs(candles[i].closeTimestamp)<=timestampMs(candles[i-1].closeTimestamp)) return "HTF_CANDLES_NOT_CHRONOLOGICAL";
  }
  return null;
}

function buildRangeExtrema(candles) {
  const levels=Math.ceil(Math.log2(candles.length))+1;
  const max=[candles.map(c=>c.high)], min=[candles.map(c=>c.low)];
  for(let k=1;k<levels;k++) {
    const half=2**(k-1), previousMax=max[k-1],previousMin=min[k-1];
    const nextMax=new Array(candles.length),nextMin=new Array(candles.length);
    for(let i=0;i<candles.length;i++) {
      nextMax[i]=i+half<candles.length?Math.max(previousMax[i],previousMax[i+half]):previousMax[i];
      nextMin[i]=i+half<candles.length?Math.min(previousMin[i],previousMin[i+half]):previousMin[i];
    }
    max.push(nextMax);min.push(nextMin);
  }
  function query(table,left,right,isMax) {
    const length=right-left+1,k=Math.floor(Math.log2(length)),width=2**k;
    return isMax?Math.max(table[k][left],table[k][right-width+1])
      :Math.min(table[k][left],table[k][right-width+1]);
  }
  return {rangeMax:(l,r)=>query(max,l,r,true),rangeMin:(l,r)=>query(min,l,r,false)};
}

/**
 * Precompute confirmed pivots and range extrema once. This avoids rebuilding
 * every candle prefix and rescanning its pivots for every context snapshot.
 * Pivot confirmation and "untapped since pivot" semantics are preserved.
 */
function buildICTHTFContextSnapshots(input={}) {
  const {candles,lookback,liquidityTolerance}=input;
  const maximumContextAgeBars = input.maximumContextAgeBars ?? 20;
  const error=validateHTFInput(input);
  if (!Number.isInteger(maximumContextAgeBars) || maximumContextAgeBars < 1) {
    return {ok:false,reason:"INVALID_MAXIMUM_CONTEXT_AGE_BARS",snapshots:[]};
  }
  if(error) return {ok:false,reason:error,snapshots:[]};

  const {highs,lows}=findConfirmedPivots(candles,lookback,candles.length-1);
  const extrema=buildRangeExtrema(candles);
  const snapshots=[];
  let highCursor=0,lowCursor=0;
  const availableHighs=[],availableLows=[];
  for(let i=lookback*2;i<candles.length;i++) {
    while(highCursor<highs.length && highs[highCursor].confirmedAtIndex<=i)
      availableHighs.push(highs[highCursor++]);
    while(lowCursor<lows.length && lows[lowCursor].confirmedAtIndex<=i)
      availableLows.push(lows[lowCursor++]);

    if(availableHighs.length<2 || availableLows.length<1) continue;
    const current=candles[i];
    let latestHigh=null,latestLow=null;
    for(const p of availableHighs) if(p.index<i && (!latestHigh || p.index>latestHigh.index)) latestHigh=p;
    for(const p of availableLows) if(p.index<i && (!latestLow || p.index>latestLow.index)) latestLow=p;
    if(!latestHigh || !latestLow || latestLow.price>=latestHigh.price) continue;

    let direction=null,target=null,targetType=null;
    if(current.close>latestHigh.price) {
      direction="BUY";
      let best=Infinity;
      for(const p of availableHighs) {
        if(p.price<=current.close+liquidityTolerance || p.index>=i) continue;
        if(extrema.rangeMax(p.index+1,i)>=p.price-liquidityTolerance) continue;
        if(p.price<best) best=p.price;
      }
      if(Number.isFinite(best)) { target=best;targetType="BUY_SIDE_LIQUIDITY"; }
    } else if(current.close<latestLow.price) {
      direction="SELL";
      let best=-Infinity;
      for(const p of availableLows) {
        if(p.price>=current.close-liquidityTolerance || p.index>=i) continue;
        if(extrema.rangeMin(p.index+1,i)<=p.price+liquidityTolerance) continue;
        if(p.price>best) best=p.price;
      }
      if(Number.isFinite(best)) { target=best;targetType="SELL_SIDE_LIQUIDITY"; }
    }
    if(!direction || !Number.isFinite(target)) continue;
    const asOfTimestamp=new Date(timestampMs(current.closeTimestamp)).toISOString();
    const invalidationIndex = (() => {
      for (let j=i+1;j<candles.length;j++) {
        if (direction === "BUY" ? candles[j].close < latestLow.price : candles[j].close > latestHigh.price) return j;
      }
      return null;
    })();
    const expiryIndex = i + maximumContextAgeBars < candles.length
      ? i + maximumContextAgeBars : null;
    const invalidatedAtTimestamp = invalidationIndex === null ? null
      : new Date(timestampMs(candles[invalidationIndex].closeTimestamp)).toISOString();
    const expiresAtTimestamp = expiryIndex === null ? null
      : new Date(timestampMs(candles[expiryIndex].closeTimestamp)).toISOString();
    snapshots.push({
      asOfTimestamp,
      lifecycle: { sourceIndex:i, maximumAgeBars:maximumContextAgeBars,
        invalidatedAtTimestamp, expiresAtTimestamp },
      context:{
        asOfTimestamp,
        structureBias:direction,
        draw:{direction,targetPrice:target,untapped:true,type:targetType},
        dealingRange:{low:latestLow.price,high:latestHigh.price},
        source:{timeframe:input.timeframe||"HTF",method:"CAUSAL_CONFIRMED_SWING_BREAK_AND_NEXT_CONFIRMED_SWING_LIQUIDITY"}
      }
    });
  }
  return {ok:true,snapshots,snapshotCount:snapshots.length,
    method:"CAUSAL_CONFIRMED_SWING_BREAK_AND_NEXT_CONFIRMED_SWING_LIQUIDITY",lookback,liquidityTolerance,maximumContextAgeBars};
}

module.exports={timestampMs,validateHTFInput,buildICTHTFContextSnapshots};
