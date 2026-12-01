/**
 * Historical candle CSV import validator for review-only ICT replay.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 * Accepts timestamp/date+time and OHLC columns; optional volume ignored.
 */
"use strict";
function parseCSVLine(line, delimiter) {
  const out=[]; let cell="", quoted=false;
  for(let i=0;i<line.length;i++){
    const ch=line[i];
    if(ch==='"'){ if(quoted && line[i+1]==='"'){cell+='"';i++;} else quoted=!quoted; }
    else if(ch===delimiter && !quoted){out.push(cell.trim());cell="";}
    else cell+=ch;
  }
  if(quoted) throw new Error("CSV_UNCLOSED_QUOTE");
  out.push(cell.trim()); return out;
}
function parseTimestamp(value) {
  if(!value) return NaN;
  const trimmed=value.trim();
  // Dukascopy CSV timestamps are Unix epoch milliseconds (13 digits).
  if(/^\d{13}$/.test(trimmed)){const ms=Number(trimmed);return Number.isFinite(ms)?ms:NaN;}
  // Also accept epoch seconds for compatible datasets.
  if(/^\d{10}$/.test(trimmed)){const ms=Number(trimmed)*1000;return Number.isFinite(ms)?ms:NaN;}
  const normalized=trimmed.replace(/^(\d{4})\.(\d{2})\.(\d{2})$/, "$1-$2-$3");
  const n=Date.parse(normalized);
  return Number.isFinite(n)?n:NaN;
}
function importHistoricalCSV(text, options={}) {
  if(typeof text!=="string" || !text.trim()) return {ok:false,reason:"CSV_EMPTY"};
  const lines=text.replace(/^\uFEFF/,"").split(/\r?\n/).filter(x=>x.trim());
  if(lines.length<2) return {ok:false,reason:"CSV_HEADER_OR_ROWS_MISSING"};
  const delimiter=[",",";","\t"].sort((a,b)=>parseCSVLine(lines[0],b).length-parseCSVLine(lines[0],a).length)[0];
  const header=parseCSVLine(lines[0],delimiter).map(x=>x.toLowerCase().replace(/[ _-]/g,""));
  const idx=(...names)=>header.findIndex(h=>names.includes(h));
  const ti=idx("timestamp","datetime","time"), di=idx("date"), clocki=idx("time");
  const hi=idx("high"), li=idx("low"), oi=idx("open"), ci=idx("close");
  if([oi,hi,li,ci].some(x=>x<0) || (ti<0 && di<0)) return {ok:false,reason:"CSV_REQUIRED_COLUMNS_MISSING"};
  if(ti<0 && di>=0 && clocki<0) return {ok:false,reason:"CSV_REQUIRED_COLUMNS_MISSING"};
  const candles=[]; const errors=[];
  for(let row=1;row<lines.length;row++){
    try {
      const cells=parseCSVLine(lines[row],delimiter);
      const rawTime=ti>=0?cells[ti]:cells[di]+" "+cells[clocki];
      const timestamp=parseTimestamp(rawTime);
      const candle={timestamp,open:Number(cells[oi]),high:Number(cells[hi]),low:Number(cells[li]),close:Number(cells[ci])};
      if(!Number.isFinite(timestamp)||![candle.open,candle.high,candle.low,candle.close].every(Number.isFinite)||
        candle.high<Math.max(candle.open,candle.close,candle.low)||candle.low>Math.min(candle.open,candle.close,candle.high)){
        errors.push({row:row+1,reason:"INVALID_CANDLE"});continue;
      }
      if(candles.length && timestamp<=candles[candles.length-1].timestamp){errors.push({row:row+1,reason:"NON_CHRONOLOGICAL"});continue;}
      candles.push(candle);
    } catch(e){ errors.push({row:row+1,reason:e.message||"CSV_PARSE_ERROR"}); }
  }
  if(errors.length || candles.length<5) return {ok:false,reason:errors.length?"CSV_ROWS_INVALID":"INSUFFICIENT_CANDLES",errors,validCandles:candles.length};
  return {ok:true,instrument:options.instrument||"XAUUSD",timeframe:options.timeframe||null,candleCount:candles.length,candles};
}
module.exports={importHistoricalCSV};
