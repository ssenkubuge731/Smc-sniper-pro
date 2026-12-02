#!/usr/bin/env python3
"""Forensic context around mirrored XAUUSD M1 bars with no direct ticks in their UTC hour.
Diagnostic only: no filtering, repair, replay, or trading.
DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED.
"""
import argparse, bisect, csv, datetime as dt, json, lzma, struct, time
import urllib.request, urllib.error
from pathlib import Path
from ict_dukascopy_direct_feed_crosscheck import parse_utc, decode_bi5, read_mirror

BASE="https://datafeed.dukascopy.com/datafeed/XAUUSD"

def tick_context(ticks, minute_start_ms):
    times=[x["timestamp"] for x in ticks]
    left=bisect.bisect_left(times,minute_start_ms)
    right=bisect.bisect_left(times,minute_start_ms+60000)
    if left != right:
        raise ValueError("MINUTE_CONTAINS_DIRECT_TICKS")
    def pack(i):
        if i<0 or i>=len(ticks): return None
        t=ticks[i]
        return {"timestampUtc":dt.datetime.fromtimestamp(t["timestamp"]/1000,dt.timezone.utc).isoformat(),"bid":t["bid"],"ask":t["ask"]}
    return {
        "previousTick":pack(left-1),
        "nextTick":pack(right),
        "secondsFromPreviousTick":round((minute_start_ms-ticks[left-1]["timestamp"])/1000,3) if left else None,
        "secondsToNextTick":round((ticks[right]["timestamp"]-(minute_start_ms+60000))/1000,3) if right<len(ticks) else None,
        "scope":"same BI5 UTC hour only; adjacent-hour context is not included"
    }

def download_hour(hour):
    start=parse_utc(hour); d=dt.datetime.fromtimestamp(start/1000,dt.timezone.utc)
    url=f"{BASE}/{d.year}/{d.month-1:02d}/{d.day:02d}/{d.hour:02d}h_ticks.bi5"
    req=urllib.request.Request(url,headers={"User-Agent":"SMC-Sniper-Pro-zero-tick-forensics/1.0"})
    last=None
    for delay in (0,5,15,30,60):
        if delay: time.sleep(delay)
        try:
            with urllib.request.urlopen(req,timeout=25) as response:
                return response.read(),url,response.status
        except (urllib.error.HTTPError,urllib.error.URLError,TimeoutError) as e:
            last=str(e)
    return None,url,last

def inspect_hour(hour,bid,ask):
    start=parse_utc(hour); raw,url,status=download_hour(hour)
    if raw is None: return {"hourUtc":hour,"url":url,"downloadError":str(status)}
    ticks=decode_bi5(raw,start)
    direct_minutes={x["timestamp"]//60000*60000 for x in ticks}
    missing=[]
    for minute in range(start,start+3600000,60000):
        if minute not in direct_minutes and (minute in bid or minute in ask):
            missing.append({
                "minuteUtc":dt.datetime.fromtimestamp(minute/1000,dt.timezone.utc).isoformat(),
                "mirrorBid":bid.get(minute),"mirrorAsk":ask.get(minute),
                "directTickContext":tick_context(ticks,minute)
            })
    return {"hourUtc":hour,"url":url,"httpStatus":status,"directTickCount":len(ticks),
            "directTickMinutes":len(direct_minutes),"noTickMirrorBars":len(missing),
            "firstTickUtc":dt.datetime.fromtimestamp(ticks[0]["timestamp"]/1000,dt.timezone.utc).isoformat() if ticks else None,
            "lastTickUtc":dt.datetime.fromtimestamp(ticks[-1]["timestamp"]/1000,dt.timezone.utc).isoformat() if ticks else None,
            "noTickBars":missing}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--hours",required=True,help="comma-separated UTC hour starts")
    p.add_argument("--mirror-dir",default="data/historical")
    p.add_argument("--output",required=True)
    a=p.parse_args()
    hours=[x.strip() for x in a.hours.split(",") if x.strip()]
    if not hours or any(parse_utc(x) is None or parse_utc(x)%3600000 for x in hours):
        raise SystemExit("--hours must contain valid UTC hour-start timestamps")
    cache={}; reports=[]
    for hour in hours:
        d=dt.datetime.fromtimestamp(parse_utc(hour)/1000,dt.timezone.utc); month=f"{d.year}_{d.month:02d}"
        if month not in cache:
            cache[month]=(read_mirror(Path(a.mirror_dir)/"bid"/f"xauusd_bid_m1_{month}.csv"),
                          read_mirror(Path(a.mirror_dir)/"ask"/f"xauusd_ask_m1_{month}.csv"))
        reports.append(inspect_hour(hour,*cache[month]))
    complete=all("downloadError" not in x for x in reports)
    out={"complete":complete,"requestedHours":len(hours),"instrument":"XAUUSD",
         "source":"Direct Dukascopy hourly BI5 ticks compared with mirrored BID/ASK M1 CSV",
         "method":"For every mirrored minute without a direct tick in its target hour, record the nearest preceding and following direct tick in that same hour. This does not infer a true flat market or validate the mirror source.",
         "hours":reports}
    Path(a.output).write_text(json.dumps(out,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"complete":complete,"hours":len(reports),
      "noTickMirrorBars":sum(x.get("noTickMirrorBars",0) for x in reports),
      "downloadErrors":[{"hourUtc":x["hourUtc"],"error":x["downloadError"]} for x in reports if "downloadError" in x],
      "output":a.output},indent=2))
    if not complete: raise SystemExit(1)
if __name__=="__main__": main()
