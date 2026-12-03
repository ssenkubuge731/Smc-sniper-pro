const test=require("node:test"); const assert=require("node:assert/strict");
const {importHistoricalCSV}=require("../ict-csv-loader");
test("imports chronological timestamp OHLC CSV",()=>{
 const csv="timestamp,open,high,low,close\n2026-01-01T00:00:00Z,10,12,9,11\n2026-01-01T00:01:00Z,11,13,10,12\n2026-01-01T00:02:00Z,12,14,11,13\n2026-01-01T00:03:00Z,13,15,12,14\n2026-01-01T00:04:00Z,14,16,13,15";
 const r=importHistoricalCSV(csv,{instrument:"XAUUSD",timeframe:"M1"});
 assert.equal(r.ok,true); assert.equal(r.candleCount,5); assert.equal(r.instrument,"XAUUSD");
});
test("accepts MT5 date/time separated semicolon export",()=>{
 const csv="Date;Time;Open;High;Low;Close;Volume\n2026.01.01;00:00;10;12;9;11;100\n2026.01.01;00:01;11;13;10;12;101\n2026.01.01;00:02;12;14;11;13;102\n2026.01.01;00:03;13;15;12;14;103\n2026.01.01;00:04;14;16;13;15;104";
 const r=importHistoricalCSV(csv); assert.equal(r.ok,true); assert.equal(r.candleCount,5);
});
test("fails closed for malformed, invalid and nonchronological rows",()=>{
 const csv="timestamp,open,high,low,close\n2026-01-01T00:01:00Z,1,2,0,1\n2026-01-01T00:00:00Z,1,2,0,1\n2026-01-01T00:02:00Z,1,0,2,1\n2026-01-01T00:03:00Z,1,2,0,1\n2026-01-01T00:04:00Z,1,2,0,1\n2026-01-01T00:05:00Z,1,2,0,1";
 const r=importHistoricalCSV(csv); assert.equal(r.ok,false); assert.ok(r.errors.length>=2);
});
test("rejects missing columns and too few candles",()=>{
 assert.equal(importHistoricalCSV("timestamp,open\n1,2").reason,"CSV_REQUIRED_COLUMNS_MISSING");
 assert.equal(importHistoricalCSV("timestamp,open,high,low,close\n2026-01-01,1,2,0,1").reason,"INSUFFICIENT_CANDLES");
});

test("imports Dukascopy epoch-millisecond CSV timestamps",()=>{
 const csv="timestamp,open,high,low,close\n1764547200000,10,12,9,11\n1764547260000,11,13,10,12\n1764547320000,12,14,11,13\n1764547380000,13,15,12,14\n1764547440000,14,16,13,15";
 const r=importHistoricalCSV(csv,{instrument:"XAUUSD",timeframe:"M1"});
 assert.equal(r.ok,true); assert.equal(r.candleCount,5);
 assert.equal(r.candles[0].timestamp,1764547200000);
});
test("imports epoch seconds without mistaking them for milliseconds",()=>{
 const csv="timestamp,open,high,low,close\n1764547200,10,12,9,11\n1764547260,11,13,10,12\n1764547320,12,14,11,13\n1764547380,13,15,12,14\n1764547440,14,16,13,15";
 const r=importHistoricalCSV(csv); assert.equal(r.ok,true);
 assert.equal(r.candles[0].timestamp,1764547200000);
});
