"use strict";

// CRT-only LTF evidence detector. All structural choices that require a
// threshold are explicit inputs; missing settings produce WAIT, never guesses.
function ts(c) {
  const v = c && (c.timestamp ?? c.epoch ?? c.open_time ?? c.time);
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number" && Number.isFinite(v)) return Math.abs(v) < 1e12 ? v * 1000 : v;
  if (typeof v === "string") { const n = Date.parse(v); return Number.isFinite(n) ? n : null; }
  return null;
}
function valid(c) {
  return c && c.completed === true &&
    [c.open,c.high,c.low,c.close].every(v => Number.isFinite(Number(v))) &&
    Number(c.high) >= Math.max(Number(c.open),Number(c.close),Number(c.low)) &&
    Number(c.low) <= Math.min(Number(c.open),Number(c.close),Number(c.high));
}
function wait(reason, extra={}) { return { valid:false, signal:"WAIT", reason, ...extra }; }
function detectCRTLtfEvidence({ candles, side, anchorTimestamp, options={} }={}) {
  if (!Array.isArray(candles)) return wait("CRT_LTF_CANDLES_REQUIRED");
  if (!["BUY","SELL"].includes(side)) return wait("CRT_LTF_DIRECTION_REQUIRED");
  const pivotLeft=options.pivotLeft, pivotRight=options.pivotRight, minBodyRatio=options.minimumDisplacementBodyRatio;
  if (!Number.isInteger(pivotLeft)||pivotLeft<1||!Number.isInteger(pivotRight)||pivotRight<1)
    return wait("CRT_LTF_PIVOT_SETTINGS_REQUIRED");
  if (!Number.isFinite(minBodyRatio)||minBodyRatio<=0||minBodyRatio>1)
    return wait("CRT_LTF_DISPLACEMENT_THRESHOLD_REQUIRED");
  const anchor=ts({timestamp:anchorTimestamp});
  if (anchor===null) return wait("CRT_LTF_ANCHOR_TIMESTAMP_REQUIRED");
  let previousInputTime=null;
  for(const candle of candles){
    const inputTime=ts(candle);
    if(inputTime===null|| (previousInputTime!==null&&inputTime<=previousInputTime))
      return wait("CRT_LTF_CANDLE_TIMESTAMP_ORDER_INVALID");
    previousInputTime=inputTime;
  }
  const bars=candles.map((c,sourceIndex)=>({sourceIndex,timestamp:c.timestamp??c.epoch??c.open_time??c.time,
    ms:ts(c),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close),completed:c.completed===true}))
    .filter(c=>c.completed&&[c.open,c.high,c.low,c.close].every(Number.isFinite)&&
      c.high>=Math.max(c.open,c.close,c.low)&&c.low<=Math.min(c.open,c.close,c.high)&&c.ms!==null&&c.ms>anchor)
    ;
  if (bars.length < pivotLeft+pivotRight+4) return wait("CRT_LTF_NOT_ENOUGH_COMPLETED_CANDLES");
  const pivots=[];
  for(let i=pivotLeft;i<bars.length-pivotRight;i++){
    const x=bars[i],left=bars.slice(i-pivotLeft,i),right=bars.slice(i+1,i+1+pivotRight);
    if(left.every(b=>x.high>b.high)&&right.every(b=>x.high>=b.high)) pivots.push({type:"HIGH",price:x.high,index:i,confirmedAt:i+pivotRight});
    if(left.every(b=>x.low<b.low)&&right.every(b=>x.low<=b.low)) pivots.push({type:"LOW",price:x.low,index:i,confirmedAt:i+pivotRight});
  }
  const wanted=side==="BUY"?"HIGH":"LOW";
  let mssIndex=-1,broken=null,brokenPivot=null;
  for(let i=0;i<bars.length;i++){
    const prior=pivots.filter(p=>p.type===wanted&&p.index<i&&p.confirmedAt<i).at(-1);
    if(prior&&(side==="BUY"?bars[i].close>prior.price:bars[i].close<prior.price)){
      mssIndex=i;broken=prior.price;brokenPivot=prior;break;
    }
  }
  if(mssIndex<0) return wait("CRT_LTF_MSS_NOT_CONFIRMED");
  const mssBar=bars[mssIndex];
  let displacementIndex=-1;
  for(let i=mssIndex+1;i<bars.length;i++){
    const b=bars[i],range=b.high-b.low,body=Math.abs(b.close-b.open);
    const directional=side==="BUY"?b.close>b.open:b.close<b.open;
    if(range>0&&directional&&body/range>=minBodyRatio){displacementIndex=i;break;}
  }
  if(displacementIndex<0) return wait("CRT_LTF_DISPLACEMENT_NOT_CONFIRMED");
  const impulse=bars[displacementIndex], candidates=[];
  // Three-candle FVG: the confirmed displacement candle must be the
  // middle candle; the third candle completes the gap after displacement.
  // Do not borrow an unrelated later gap as confirmation of this impulse.
  const fvgThirdIndex=displacementIndex+1;
  if(fvgThirdIndex<bars.length){
    const first=bars[displacementIndex-1],third=bars[fvgThirdIndex];
    const consecutive=first.sourceIndex+1===impulse.sourceIndex&&impulse.sourceIndex+1===third.sourceIndex&&
      first.ms<impulse.ms&&impulse.ms<third.ms;
    if(consecutive&&side==="BUY"&&first.high<third.low)
      candidates.push({type:"FVG",low:first.high,high:third.low,index:fvgThirdIndex,
        provenance:{kind:"FVG",firstCandle:{...first,completed:true},displacementCandle:{...impulse,completed:true},
          thirdCandle:{...third,completed:true}}});
    if(consecutive&&side==="SELL"&&first.low>third.high)
      candidates.push({type:"FVG",low:third.high,high:first.low,index:fvgThirdIndex,
        provenance:{kind:"FVG",firstCandle:{...first,completed:true},displacementCandle:{...impulse,completed:true},
          thirdCandle:{...third,completed:true}}});
  }
  // Conservative OB heuristic: nearest opposing completed candle before
  // displacement; this is a candidate definition, not a universal ICT rule.
  for(let i=displacementIndex-1;i>=0;i--){
    const b=bars[i],opposing=side==="BUY"?b.close<b.open:b.close>b.open;
    if(opposing){
      const segment=bars.slice(i,displacementIndex+1);
      const contiguous=segment.every((item,j)=>j===0||item.sourceIndex===segment[j-1].sourceIndex+1);
      if(contiguous&&segment.every(item=>item.ms!==null)&&
        segment.every((item,j)=>j===0||item.ms>segment[j-1].ms)){
        candidates.push({type:"OB",low:b.low,high:b.high,index:displacementIndex,
          provenance:{kind:"OB",originCandle:{...b,completed:true},
            interveningCandles:segment.slice(1,-1).map(item=>({...item,completed:true})),
            displacementCandle:{...impulse,completed:true}}});
      }
      break;
    }
  }
  const zones=candidates.filter(z=>z.high>z.low&&z.index>=displacementIndex).sort((a,b)=>a.index-b.index);
  if(!zones.length) return wait("CRT_LTF_FVG_OR_OB_NOT_FOUND");
  for(const zone of zones){
    const entryPrice=(zone.low+zone.high)/2;
    // The configured entry is the zone midpoint. A mere edge overlap is not
    // evidence that this specific limit price traded; require the completed
    // retest candle to cross the midpoint before marking the retest executable.
    const retest=bars.find((b,i)=>i>zone.index&&b.low<=entryPrice&&b.high>=entryPrice);
    if(!retest) continue;
    // For an MSS-based stop, require a post-break-level structural retracement:
    // the opposite-side pivot must form after the swing level being broken,
    // and be fully confirmed before the MSS close. Older unrelated pivots are
    // not accepted as the stop anchor.
    const sideSwing=pivots.filter(p=>p.type===(side==="BUY"?"LOW":"HIGH")&&
      p.index>brokenPivot.index&&p.index<mssIndex&&p.confirmedAt<mssIndex).at(-1);
    const ltf={mss:side==="BUY"?"BULLISH":"BEARISH",
      ...(side==="BUY"?{brokenSwingHigh:broken,mssSwingLow:sideSwing?.price}:{brokenSwingLow:broken,mssSwingHigh:sideSwing?.price}),
      mssIndex,
      mssBrokenPivot:{type:brokenPivot.type,price:brokenPivot.price,index:brokenPivot.index,timestamp:bars[brokenPivot.index].timestamp,confirmedAt:brokenPivot.confirmedAt},
      mssStopPivot:sideSwing?{type:sideSwing.type,price:sideSwing.price,index:sideSwing.index,timestamp:bars[sideSwing.index].timestamp,confirmedAt:sideSwing.confirmedAt}:null,
      close:mssBar.close,displacement:true,mssTimestamp:mssBar.timestamp,
      displacementTimestamp:impulse.timestamp,retestTimestamp:retest.timestamp,
      entryZone:{type:zone.type,low:zone.low,high:zone.high,retested:true,provenance:zone.provenance},
      retestCandle:{timestamp:retest.timestamp,open:retest.open,high:retest.high,low:retest.low,close:retest.close,completed:true},
      displacementBodyRatioThreshold:minBodyRatio,
      entryPrice};
    return {valid:true,signal:"WAIT",reason:"CRT_LTF_MSS_DISPLACEMENT_RETEST_EVIDENCE_READY",
      side,ltf,zone,assumptions:{pivotLeft,pivotRight,minimumDisplacementBodyRatio:minBodyRatio,
        mssStopPivotRule:"latest opposite-side pivot formed after the broken MSS swing and confirmed before the MSS close",
        orderBlock:"nearest opposing candle before displacement",retest:"first later completed candle whose range overlaps zone"}};
  }
  return wait("CRT_LTF_ZONE_RETEST_NOT_CONFIRMED");
}
const CRT_LTF_API={detectCRTLtfEvidence};
if (typeof module !== "undefined" && module.exports) module.exports=CRT_LTF_API;
if (typeof globalThis !== "undefined") globalThis.CRTLtfDetector=CRT_LTF_API;
