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

/**
 * Precompute confirmed pivots and running extrema once. The previous version
 * rebuilt every candle prefix and rescanned its pivots for every snapshot.
 * Confirmation indices and the "untapped since pivot" rule remain unchanged.
 */
function buildICTHTFContextSnapshots(input={}) {
  const {candles,lookback,liquidityTolerance}=input;
  const error=validateHTFInput(input);
  if(error) return {ok:false,reason:error,snapshots:[]};

  const {highs,lows}=findConfirmedPivots(candles,lookback,candles.length-1);
  const highPrefixMax=new Array(candles.length);
  const lowPrefixMin=new Array(candles.length);
  for(let i=0;i<candles.length;i++) {
    highPrefixMax[i]=Math.max(i?highPrefixMax[i-1]:-Infinity,candles[i].high);
    lowPrefixMin[i]=Math.min(i?lowPrefixMin[i-1]:Infinity,candles[i].low);
  }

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
        if(p.price<=current.close+liquidityTolerance) continue;
        // Original condition: every bar after the pivot through now stays
        // strictly below pivot.price - tolerance.
        if(highPrefixMax[i] >= p.price-liquidityTolerance) continue;
        if(p.price<best) best=p.price;
      }
      if(Number.isFinite(best)) { target=best;targetType="BUY_SIDE_LIQUIDITY"; }
    } else if(current.close<latestLow.price) {
      direction="SELL";
      let best=-Infinity;
      for(const p of availableLows) {
        if(p.price>=current.close-liquidityTolerance) continue;
        // Original condition: every bar after the pivot through now stays
        // strictly above pivot.price + tolerance.
        if(lowPrefixMin[i] <= p.price+liquidityTolerance) continue;
        if(p.price>best) best=p.price;
      }
      if(Number.isFinite(best)) { target=best;targetType="SELL_SIDE_LIQUIDITY"; }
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
        source:{timeframe:input.timeframe||"HTF",method:"CAUSAL_CONFIRMED_SWING_STRUCTURE"}
      }
    });
  }
  return {ok:true,snapshots,snapshotCount:snapshots.length,
    method:"CAUSAL_CONFIRMED_SWING_STRUCTURE",lookback,liquidityTolerance};
}

module.exports={timestampMs,validateHTFInput,buildICTHTFContextSnapshots};
