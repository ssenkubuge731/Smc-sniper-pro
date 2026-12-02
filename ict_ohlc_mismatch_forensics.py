#!/usr/bin/env python3
"""Forensic tick-level report for known XAUUSD BID/ASK M1 OHLC disagreements.
Research-only: does not modify candles, filter data, or run strategy outcomes.
DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED.
"""
import argparse, csv, datetime as dt, json, lzma, struct, urllib.request
from pathlib import Path

BASE="https://datafeed.dukascopy.com/datafeed/XAUUSD"
REC=struct.Struct(">IIIff")
SCALE=1000
TARGETS=[
 "2025-03-07T01:00:00Z",
 "2025-04-16T14:00:00Z",
]

def utc_ms(value):
    return int(dt.datetime.fromisoformat(value.replace("Z","+00:00")).timestamp()*1000)

def decode(raw,start):
    payload=lzma.decompress(raw)
    if len(payload)%REC.size: raise ValueError("invalid BI5 record length")
    out=[]
    for pos in range(0,len(payload),REC.size):
        ms,ask,bid,av,bv=REC.unpack_from(payload,pos)
        if ask<=0 or bid<=0 or ask<bid or ms>=3600000: raise ValueError("invalid BI5 tick")
        out.append({"timestamp":start+ms,"bid":bid/SCALE,"ask":ask/SCALE})
    if any(out[i]["timestamp"]<=out[i-1]["timestamp"] for i in range(1,len(out))):
        raise ValueError("non-chronological BI5 ticks")
    return out

def read_csv(path):
    rows={}
    with open(path,newline="",encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            h={k.lower().replace(" ","").replace("_","").replace("-",""):v for k,v in row.items() if k}
            raw=h.get("timestamp") or h.get("datetime")
            if not raw and h.get("date") and h.get("time"): raw=h["date"]+" "+h["time"]
            if not raw: continue
            try:
                ts=int(raw) if raw.isdigit() and len(raw)==13 else int(raw)*1000 if raw.isdigit() and len(raw)==10 else utc_ms(raw)
                rows[ts]={k:float(h[k]) for k in ("open","high","low","close")}
            except (ValueError,KeyError): continue
    return rows

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--mirror-dir",default="data/historical")
    ap.add_argument("--hours",default=",".join(TARGETS))
    ap.add_argument("--output",default="ict-ohlc-mismatch-forensics.json")
    args=ap.parse_args()
    result={"complete":True,"source":"Dukascopy public hourly BI5 direct ticks vs mirrored BID/ASK M1 CSV","hours":[]}
    cache={}
    for hour in [x.strip() for x in args.hours.split(",") if x.strip()]:
        start=utc_ms(hour); d=dt.datetime.fromtimestamp(start/1000,dt.timezone.utc)
        month=f"{d.year}_{d.month:02d}"
        if month not in cache:
            cache[month]={
              "bid":read_csv(Path(args.mirror_dir)/"bid"/f"xauusd_bid_m1_{month}.csv"),
              "ask":read_csv(Path(args.mirror_dir)/"ask"/f"xauusd_ask_m1_{month}.csv")}
        url=f"{BASE}/{d.year}/{d.month-1:02d}/{d.day:02d}/{d.hour:02d}h_ticks.bi5"
        try:
            req=urllib.request.Request(url,headers={"User-Agent":"SMC-Sniper-Pro-forensic-audit/1.0"})
            with urllib.request.urlopen(req,timeout=30) as response: ticks=decode(response.read(),start)
        except Exception as exc:
            result["complete"]=False
            result["hours"].append({"hourUtc":hour,"error":str(exc)})
            continue
        details=[]
        minute_start=start
        for minute in range(start,start+3600000,60000):
            subset=[t for t in ticks if minute<=t["timestamp"]<minute+60000]
            if not subset: continue
            bid=cache[month]["bid"].get(minute); ask=cache[month]["ask"].get(minute)
            if bid is None or ask is None: continue
            direct={}
            for side in ("bid","ask"):
                vals=[t[side] for t in subset]
                direct[side]={"open":vals[0],"high":max(vals),"low":min(vals),"close":vals[-1]}
            mismatch=any(round(direct[s][k],3)!=round(cache[month][s][minute][k],3)
                         for s in ("bid","ask") for k in ("open","high","low","close"))
            if mismatch:
                details.append({
                  "minuteUtc":dt.datetime.fromtimestamp(minute/1000,dt.timezone.utc).isoformat(),
                  "tickCount":len(subset),"direct":direct,
                  "mirror":{"bid":bid,"ask":ask},
                  "ticks":[{"timeUtc":dt.datetime.fromtimestamp(t["timestamp"]/1000,dt.timezone.utc).isoformat(),
                            "bid":t["bid"],"ask":t["ask"]} for t in subset]
                })
        result["hours"].append({"hourUtc":hour,"url":url,"mismatches":details})
    Path(args.output).write_text(json.dumps(result,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"complete":result["complete"],"hours":len(result["hours"]),
      "mismatchedMinutes":sum(len(x.get("mismatches",[])) for x in result["hours"]),
      "output":args.output},indent=2))
    if not result["complete"]: raise SystemExit(1)

if __name__=="__main__": main()
