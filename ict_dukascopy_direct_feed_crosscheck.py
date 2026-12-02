#!/usr/bin/env python3
"""Compare selected mirrored XAUUSD M1 bars with direct Dukascopy hourly tick files.
Research validation only. No filtering, strategy replay, or trading.
DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED.
"""
import argparse, csv, datetime as dt, json, lzma, struct, time, urllib.request, urllib.error
from pathlib import Path
from collections import defaultdict

BASE="https://datafeed.dukascopy.com/datafeed/XAUUSD"
RECORD=struct.Struct(">IIIff")
SCALE=1000
TARGET_HOURS=[
 "2025-01-09T21:00:00Z", "2025-01-12T23:00:00Z", "2025-01-15T23:00:00Z",
 "2025-01-19T23:00:00Z", "2025-01-30T23:00:00Z",
 "2025-02-02T23:00:00Z", "2025-02-03T23:00:00Z", "2025-02-18T23:00:00Z",
 "2025-03-05T23:00:00Z", "2025-03-07T01:00:00Z", "2025-03-17T22:00:00Z", "2025-03-20T23:00:00Z",
 "2025-04-02T22:00:00Z", "2025-04-06T23:00:00Z", "2025-04-16T14:00:00Z",
 "2025-04-24T22:00:00Z", "2025-04-29T22:00:00Z",
 "2025-05-11T22:00:00Z", "2025-05-14T23:00:00Z", "2025-06-03T22:00:00Z",
 "2025-08-07T23:00:00Z", "2025-08-21T22:00:00Z", "2025-08-28T22:00:00Z",
 "2025-12-01T07:00:00Z", "2025-12-07T23:00:00Z", "2025-12-17T23:00:00Z"
]
def parse_utc(value):
    value=str(value).strip()
    if value.isdigit():
        n=int(value)
        return n if len(value)==13 else n*1000 if len(value)==10 else None
    try:
        x=dt.datetime.fromisoformat(value.replace("Z","+00:00"))
        if x.tzinfo is None: x=x.replace(tzinfo=dt.timezone.utc)
        return int(x.timestamp()*1000)
    except ValueError: return None

def decode_bi5(raw, hour_start_ms):
    if not raw: return []
    payload=lzma.decompress(raw)
    if len(payload)%RECORD.size: raise ValueError("BI5_RECORD_LENGTH_NOT_MULTIPLE_OF_20")
    out=[]
    for offset in range(0,len(payload),RECORD.size):
        ms,ask,bid,ask_vol,bid_vol=RECORD.unpack_from(payload,offset)
        if ask<=0 or bid<=0 or ask<bid or ms>=3600000 or ask_vol<0 or bid_vol<0:
            raise ValueError("BI5_INVALID_TICK")
        out.append({"timestamp":hour_start_ms+ms,"ask":ask/SCALE,"bid":bid/SCALE})
    if any(out[i]["timestamp"]<=out[i-1]["timestamp"] for i in range(1,len(out))):
        raise ValueError("BI5_NON_CHRONOLOGICAL")
    return out

def aggregate_ticks(ticks):
    bars={}
    for t in ticks:
        minute=t["timestamp"]//60000*60000
        if minute not in bars:
            bars[minute]={"bid":{"open":t["bid"],"high":t["bid"],"low":t["bid"],"close":t["bid"]},
                          "ask":{"open":t["ask"],"high":t["ask"],"low":t["ask"],"close":t["ask"]},"tickCount":0}
        b=bars[minute]
        for side in ("bid","ask"):
            p=t[side]; b[side]["high"]=max(b[side]["high"],p); b[side]["low"]=min(b[side]["low"],p); b[side]["close"]=p
        b["tickCount"]+=1
    return bars

def read_mirror(path):
    result={}
    with open(path,newline="",encoding="utf-8-sig") as f:
        reader=csv.DictReader(f)
        for row in reader:
            h={k.lower().replace(" ","").replace("_","").replace("-",""):v for k,v in row.items() if k}
            raw=h.get("timestamp") or h.get("datetime")
            if not raw and h.get("date") and h.get("time"): raw=h["date"]+" "+h["time"]
            ts=parse_utc(raw)
            if ts is None: continue
            def num(k): return float(h[k])
            result[ts]={"open":num("open"),"high":num("high"),"low":num("low"),"close":num("close")}
    return result

def same_bar(a,b):
    return all(round(float(a[k]),3)==round(float(b[k]),3) for k in ("open","high","low","close"))

def compare_hour(hour_iso, mirror_bid, mirror_ask):
    start=parse_utc(hour_iso)
    d=dt.datetime.fromtimestamp(start/1000,dt.timezone.utc)
    url=f"{BASE}/{d.year}/{d.month-1:02d}/{d.day:02d}/{d.hour:02d}h_ticks.bi5"
    req=urllib.request.Request(url,headers={"User-Agent":"SMC-Sniper-Pro-research-audit/1.0"})
    raw=None; status=None; last_error=None
    for attempt,delay in enumerate((0,5,15,30,60),start=1):
        if delay: time.sleep(delay)
        try:
            with urllib.request.urlopen(req,timeout=25) as response:
                raw=response.read(); status=response.status
            break
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError) as e:
            last_error=str(e)
            if attempt==5: break
    if raw is None:
        return {"hourUtc":hour_iso,"url":url,"downloadError":last_error,"attempts":5}
    time.sleep(2)
    ticks=decode_bi5(raw,start) if raw else []
    direct=aggregate_ticks(ticks)
    exact=bid_only=ask_only=0; mismatches=[]; missing_mirror=[]; mirror_no_ticks=[]
    for minute,bar in sorted(direct.items()):
        mb=mirror_bid.get(minute); ma=mirror_ask.get(minute)
        if mb is None or ma is None:
            missing_mirror.append(dt.datetime.fromtimestamp(minute/1000,dt.timezone.utc).isoformat())
            continue
        if same_bar(bar["bid"],mb) and same_bar(bar["ask"],ma): exact+=1
        else:
            mismatches.append({"minuteUtc":dt.datetime.fromtimestamp(minute/1000,dt.timezone.utc).isoformat(),
                "directBid":bar["bid"],"mirrorBid":mb,"directAsk":bar["ask"],"mirrorAsk":ma,"ticks":bar["tickCount"]})
    direct_minutes=set(direct)
    for minute in range(start,start+3600000,60000):
        if minute not in direct_minutes and (minute in mirror_bid or minute in mirror_ask):
            mirror_no_ticks.append({"minuteUtc":dt.datetime.fromtimestamp(minute/1000,dt.timezone.utc).isoformat(),
                "mirrorBid":mirror_bid.get(minute),"mirrorAsk":mirror_ask.get(minute)})
    return {"hourUtc":hour_iso,"url":url,"httpStatus":status,"downloadBytes":len(raw),
        "directTickCount":len(ticks),"directTickMinutes":len(direct),"exactBidAskOHLCMinutes":exact,
        "mismatchedBidAskOHLCMinutes":len(mismatches),"directTicksMissingMirrorBars":len(missing_mirror),
        "mirrorBarsWithoutDirectTicks":len(mirror_no_ticks),"mismatches":mismatches,
        "mirrorBarsWithoutDirectTicksDetail":mirror_no_ticks[:60],"firstTickUtc":dt.datetime.fromtimestamp(ticks[0]["timestamp"]/1000,dt.timezone.utc).isoformat() if ticks else None,
        "lastTickUtc":dt.datetime.fromtimestamp(ticks[-1]["timestamp"]/1000,dt.timezone.utc).isoformat() if ticks else None}

def main():
    ap=argparse.ArgumentParser();ap.add_argument("--mirror-dir",default="data/historical");ap.add_argument("--output",default="ict-dukascopy-direct-feed-crosscheck-2025.json");ap.add_argument("--hours",help="comma-separated UTC hour starts; defaults to the full target list");args=ap.parse_args()
    hours=[x.strip() for x in args.hours.split(",") if x.strip()] if args.hours else TARGET_HOURS
    if not hours or any(parse_utc(x) is None or parse_utc(x)%3600000 for x in hours):
        raise SystemExit("--hours must contain valid UTC hour-start timestamps")
    cache={}
    reports=[]
    for hour in hours:
        start=parse_utc(hour); d=dt.datetime.fromtimestamp(start/1000,dt.timezone.utc); month=f"{d.year}_{d.month:02d}"
        if month not in cache:
            cache[month]=(read_mirror(Path(args.mirror_dir)/"bid"/f"xauusd_bid_m1_{month}.csv"),read_mirror(Path(args.mirror_dir)/"ask"/f"xauusd_ask_m1_{month}.csv"))
        reports.append(compare_hour(hour,*cache[month]))
    output={"ok":any("downloadError" not in x for x in reports),"complete":all("downloadError" not in x for x in reports),"requestedHours":len(hours),"source":"Direct Dukascopy public hourly BI5 tick feed; compared with mirrored BID/ASK M1 CSV","instrument":"XAUUSD","timezone":"UTC","scale":SCALE,"method":"Rebuild BID and ASK minute OHLC from actual hourly ticks; compare to mirrored minute OHLC at 0.001 price precision. A zero-tick minute is reported separately, never silently treated as a real flat candle.","hours":reports}
    Path(args.output).write_text(json.dumps(output,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"ok":output["ok"],"hours":len(reports),"ticks":sum(x.get("directTickCount",0) for x in reports),"exactOHLCMinutes":sum(x.get("exactBidAskOHLCMinutes",0) for x in reports),"mismatchedMinutes":sum(x.get("mismatchedBidAskOHLCMinutes",0) for x in reports),"mirrorBarsWithoutDirectTicks":sum(x.get("mirrorBarsWithoutDirectTicks",0) for x in reports),"downloadErrors":[{"hourUtc":x.get("hourUtc"),"url":x.get("url"),"error":x.get("downloadError")} for x in reports if "downloadError" in x],"output":args.output},indent=2))
    if not output["complete"]: raise SystemExit(1)
if __name__=="__main__": main()
