/**
 * No-look-ahead higher-timeframe ICT context derivation.
 * Input timestamps are HTF candle OPEN times. A bar is usable only after
 * its configured duration has elapsed before the lower-timeframe event.
 * Research only; unresolved structure is returned as WAIT.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";

const DURATIONS = Object.freeze({ M15: 15 * 60 * 1000, H1: 60 * 60 * 1000, H4: 4 * 60 * 60 * 1000, D1: 24 * 60 * 60 * 1000 });

function toMs(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === "number" && Number.isFinite(value)) return Math.abs(value) < 1e12 ? value * 1000 : value;
  if (typeof value === "string" && value.trim()) {
    const n = Date.parse(value); return Number.isFinite(n) ? n : null;
  }
  return null;
}
function validBar(c) {
  return c && [c.open,c.high,c.low,c.close].every(Number.isFinite) &&
    c.high >= Math.max(c.open,c.close) && c.low <= Math.min(c.open,c.close) && c.high > c.low &&
    toMs(c.timestamp) !== null;
}
function confirmedPivots(bars, lookback, duration) {
  const out=[];
  for(let i=lookback;i+lookback<bars.length;i++){
    const c=bars[i], left=bars.slice(i-lookback,i), right=bars.slice(i+1,i+lookback+1);
    if(left.every(x=>c.high>x.high)&&right.every(x=>c.high>x.high))
      out.push({type:"HIGH",price:c.high,index:i,confirmedIndex:i+lookback,confirmedAt:toMs(bars[i+lookback].timestamp)+duration});
    if(left.every(x=>c.low<x.low)&&right.every(x=>c.low<x.low))
      out.push({type:"LOW",price:c.low,index:i,confirmedIndex:i+lookback,confirmedAt:toMs(bars[i+lookback].timestamp)+duration});
  }
  return out;
}
function isUntakenLiquidityPivot(bars, pivot) {
  if (!Array.isArray(bars) || !pivot ||
      !Number.isInteger(pivot.confirmedIndex) ||
      pivot.confirmedIndex < 0 || pivot.confirmedIndex >= bars.length ||
      !finitePrice(pivot.price) || !["HIGH", "LOW"].includes(pivot.type)) return false;
  // A target is valid only if no completed candle after the pivot was confirmed
  // has already traded through that level. Equality counts as a touch.
  return !bars.slice(pivot.confirmedIndex + 1).some(bar =>
    pivot.type === "HIGH" ? bar.high >= pivot.price : bar.low <= pivot.price
  );
}
function finitePrice(value) { return typeof value === "number" && Number.isFinite(value); }

// Select only a confirmed, untouched pool strictly beyond the dealing range.
// This keeps the HTF draw geometrically consistent with validator requirements.
function selectUntakenOpposingLiquidityDraw(pivots, bars, bias, lastClose, rangeHigh, rangeLow) {
  if (!Array.isArray(pivots) || !Array.isArray(bars) || !finitePrice(lastClose) ||
      !finitePrice(rangeHigh) || !finitePrice(rangeLow) || rangeLow >= rangeHigh ||
      !["BULLISH", "BEARISH"].includes(bias)) return null;
  const eligible = pivots.filter(p => p &&
    (bias === "BULLISH"
      ? p.type === "HIGH" && p.price > rangeHigh && p.price > lastClose
      : p.type === "LOW" && p.price < rangeLow && p.price < lastClose) &&
    isUntakenLiquidityPivot(bars, p));
  if (!eligible.length) return null;
  return bias === "BULLISH"
    ? Math.min(...eligible.map(p => p.price))
    : Math.max(...eligible.map(p => p.price));
}

function deriveICTContextAt(input={}) {
  const tf=input.sourceTimeframe, eventTime=toMs(input.asOfTimestamp), lookback=input.pivotLookback;
  if(!["M15","H1","H4","D1"].includes(tf)) return {status:"WAIT",reason:"HTF_SOURCE_TIMEFRAME_NOT_SUPPORTED"};
  if(eventTime===null || !Array.isArray(input.candles) || !Number.isInteger(lookback) || lookback<1)
    return {status:"WAIT",reason:"HTF_CONTEXT_INPUT_INVALID"};
  const duration=input.barDurationMs ?? DURATIONS[tf];
  if(!Number.isFinite(duration)||duration<=0) return {status:"WAIT",reason:"HTF_BAR_DURATION_INVALID"};
  const bars=input.candles.filter(validBar).filter(c=>toMs(c.timestamp)+duration<=eventTime)
    .sort((a,b)=>toMs(a.timestamp)-toMs(b.timestamp));
  if(bars.length<lookback*2+3) return {status:"WAIT",reason:"INSUFFICIENT_COMPLETED_HTF_BARS",completedBars:bars.length};
  const pivots=confirmedPivots(bars,lookback,duration);
  const highs=pivots.filter(p=>p.type==="HIGH").sort((a,b)=>a.confirmedIndex-b.confirmedIndex);
  const lows=pivots.filter(p=>p.type==="LOW").sort((a,b)=>a.confirmedIndex-b.confirmedIndex);
  if(highs.length<2||lows.length<2) return {status:"WAIT",reason:"INSUFFICIENT_CONFIRMED_HTF_SWINGS",completedBars:bars.length};
  const h1=highs.at(-2),h2=highs.at(-1),l1=lows.at(-2),l2=lows.at(-1);
  const bullish=h2.price>h1.price && l2.price>l1.price;
  const bearish=h2.price<h1.price && l2.price<l1.price;
  if(!bullish&&!bearish) return {status:"WAIT",reason:"HTF_STRUCTURE_NOT_DIRECTIONAL",completedBars:bars.length};
  const bias=bullish?"BULLISH":"BEARISH", last=bars.at(-1);
  const rangeHigh=Math.max(h2.price,l2.price), rangeLow=Math.min(h2.price,l2.price);
  const draw=selectUntakenOpposingLiquidityDraw(pivots,bars,bias,last.close,rangeHigh,rangeLow);
  if(draw===null) return {status:"WAIT",reason:"NO_UNTAKEN_OPPOSING_LIQUIDITY_DRAW",bias,completedBars:bars.length};
  if(!(rangeHigh>rangeLow)) return {status:"WAIT",reason:"INVALID_DEALING_RANGE"};
  return {status:"READY",sourceTimeframe:tf,bias,rangeLow,rangeHigh,
    liquidityDraw:draw,asOfTimestamp:input.asOfTimestamp,lastCompletedBarTimestamp:last.timestamp,
    completedBars:bars.length,structure:{previousHigh:h1.price,latestHigh:h2.price,previousLow:l1.price,latestLow:l2.price}};
}
module.exports={deriveICTContextAt,confirmedPivots,isUntakenLiquidityPivot,selectUntakenOpposingLiquidityDraw,toMs,DURATIONS};
