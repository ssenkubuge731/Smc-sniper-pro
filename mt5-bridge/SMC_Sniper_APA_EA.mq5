#property strict
#property version   "0.40"
#property description "SMC Sniper Pro APA - independent M5/M15 DEMO-only signal prototype"

// APA Intraday: D1/H4/H1 directional context. M5 and M15 are
// evaluated as independent entry candidates; neither requires the other.
// If both qualify, the higher-scoring candidate is selected.
// Signal-only: no order execution APIs are present.
input int InpLookback = 12;
input int InpFastEMA = 9;
input int InpSlowEMA = 21;
input double InpMinRewardRisk = 2.0;

int hD1Fast=INVALID_HANDLE, hD1Slow=INVALID_HANDLE;
int hH4Fast=INVALID_HANDLE, hH4Slow=INVALID_HANDLE;
int hH1Fast=INVALID_HANDLE, hH1Slow=INVALID_HANDLE;
datetime lastM5Bar=0, lastM15Bar=0;
datetime lastM5SignalBar=0, lastM15SignalBar=0;

struct APACandidate
{
   bool valid;
   int direction;
   ENUM_TIMEFRAMES timeframe;
   double entry;
   double sl;
   double tp;
   double rr;
   double score;
   double poiLow;
   double poiHigh;
   datetime candleTime;
};

bool IsDemoAccount()
{
   return ((ENUM_ACCOUNT_TRADE_MODE)AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_DEMO);
}

int TrendDirection(const int fastHandle,const int slowHandle)
{
   double fast[],slow[];
   ArraySetAsSeries(fast,true);
   ArraySetAsSeries(slow,true);
   if(CopyBuffer(fastHandle,0,0,3,fast)<3 || CopyBuffer(slowHandle,0,0,3,slow)<3)
      return 0;
   if(fast[1]>slow[1]) return 1;
   if(fast[1]<slow[1]) return -1;
   return 0;
}

bool LoadRates(const ENUM_TIMEFRAMES timeframe,const int count,MqlRates &rates[])
{
   ArraySetAsSeries(rates,true);
   return (CopyRates(_Symbol,timeframe,0,count,rates)>=count);
}

bool HasDisplacement(const MqlRates &bar,const double averageRange)
{
   double body=MathAbs(bar.close-bar.open);
   return (averageRange>0.0 && body>=averageRange*0.60);
}

bool NewEntryBar()
{
   datetime m5=iTime(_Symbol,PERIOD_M5,0);
   datetime m15=iTime(_Symbol,PERIOD_M15,0);
   bool fresh=(m5>0 && m5!=lastM5Bar) || (m15>0 && m15!=lastM15Bar);
   if(m5>0) lastM5Bar=m5;
   if(m15>0) lastM15Bar=m15;
   return fresh;
}

// Evaluates one timeframe entirely on its own. A valid M5 candidate does
// not need an M15 setup, and a valid M15 candidate does not need M5 confirmation.
bool EvaluateAPACandidate(const ENUM_TIMEFRAMES timeframe,const int direction,APACandidate &candidate)
{
   candidate.valid=false;
   candidate.direction=direction;
   candidate.timeframe=timeframe;
   candidate.score=0.0;

   MqlRates r[];
   if(!LoadRates(timeframe,InpLookback+8,r)) return false;

   double priorHigh=r[3].high,priorLow=r[3].low;
   for(int k=4;k<InpLookback+3;k++)
   {
      priorHigh=MathMax(priorHigh,r[k].high);
      priorLow=MathMin(priorLow,r[k].low);
   }

   double averageRange=0.0;
   for(int k=3;k<8;k++) averageRange+=(r[k].high-r[k].low);
   averageRange/=5.0;

   bool bullishSweep=(r[2].low<priorLow && r[2].close>priorLow);
   bool bearishSweep=(r[2].high>priorHigh && r[2].close<priorHigh);
   bool bullishBreak=(r[1].close>priorHigh && r[1].close>r[1].open);
   bool bearishBreak=(r[1].close<priorLow && r[1].close<r[1].open);
   bool bullishFVG=(r[1].low>r[3].high);
   bool bearishFVG=(r[1].high<r[3].low);
   bool bullishOB=(r[2].close<r[2].open);
   bool bearishOB=(r[2].close>r[2].open);

   bool validBuy=(direction>0 && bullishSweep && bullishBreak &&
                  HasDisplacement(r[1],averageRange) && bullishFVG && bullishOB);
   bool validSell=(direction<0 && bearishSweep && bearishBreak &&
                   HasDisplacement(r[1],averageRange) && bearishFVG && bearishOB);
   if(!validBuy && !validSell) return false;

   double sweepExtreme=(direction>0?r[2].low:r[2].high);
   double poiLow=(direction>0?MathMin(r[2].low,r[2].open):MathMin(r[2].open,r[2].close));
   double poiHigh=(direction>0?MathMax(r[2].open,r[2].close):MathMax(r[2].high,r[2].open));
   double entry=r[1].close;
   double buffer=averageRange*0.10;
   double sl=(direction>0?sweepExtreme-buffer:sweepExtreme+buffer);
   double risk=(direction>0?entry-sl:sl-entry);
   if(risk<=0.0) return false;

   double rr=InpMinRewardRisk;
   double tp=(direction>0?entry+risk*rr:entry-risk*rr);
   if(tp<=0.0) return false;

   candidate.valid=true;
   candidate.entry=entry;
   candidate.sl=sl;
   candidate.tp=tp;
   candidate.rr=rr;
   candidate.poiLow=poiLow;
   candidate.poiHigh=poiHigh;
   candidate.candleTime=r[1].time;
   // Rank only after every required condition has passed. Compare the actual
   // displacement, liquidity-sweep depth and FVG size relative to average range.
   double bodyRatio=MathAbs(r[1].close-r[1].open)/averageRange;
   double sweepDepth=(direction>0?priorLow-r[2].low:r[2].high-priorHigh)/averageRange;
   double gapSize=(direction>0?r[1].low-r[3].high:r[3].low-r[1].high)/averageRange;
   candidate.score=MathMin(3.0,bodyRatio)*20.0+
                   MathMin(2.0,MathMax(0.0,sweepDepth))*15.0+
                   MathMin(2.0,MathMax(0.0,gapSize))*10.0+
                   (timeframe==PERIOD_M5?1.0:0.0);
   return true;
}

int OnInit()
{
   if(!IsDemoAccount())
   {
      Print("APA EA BLOCKED: this build only runs on an MT5 DEMO account.");
      return INIT_FAILED;
   }
   if(InpLookback<5 || InpLookback>100 || InpFastEMA<1 || InpSlowEMA<2 ||
      InpFastEMA>=InpSlowEMA || InpMinRewardRisk<2.0)
   {
      Print("APA EA BLOCKED: invalid inputs. Minimum reward/risk must be at least 2R.");
      return INIT_PARAMETERS_INCORRECT;
   }

   hD1Fast=iMA(_Symbol,PERIOD_D1,InpFastEMA,0,MODE_EMA,PRICE_CLOSE);
   hD1Slow=iMA(_Symbol,PERIOD_D1,InpSlowEMA,0,MODE_EMA,PRICE_CLOSE);
   hH4Fast=iMA(_Symbol,PERIOD_H4,InpFastEMA,0,MODE_EMA,PRICE_CLOSE);
   hH4Slow=iMA(_Symbol,PERIOD_H4,InpSlowEMA,0,MODE_EMA,PRICE_CLOSE);
   hH1Fast=iMA(_Symbol,PERIOD_H1,InpFastEMA,0,MODE_EMA,PRICE_CLOSE);
   hH1Slow=iMA(_Symbol,PERIOD_H1,InpSlowEMA,0,MODE_EMA,PRICE_CLOSE);

   if(hD1Fast==INVALID_HANDLE || hD1Slow==INVALID_HANDLE ||
      hH4Fast==INVALID_HANDLE || hH4Slow==INVALID_HANDLE ||
      hH1Fast==INVALID_HANDLE || hH1Slow==INVALID_HANDLE)
   {
      Print("APA EA ERROR: could not create top-down trend indicators.");
      return INIT_FAILED;
   }

   Print("SMC Sniper Pro APA independent-entry signal EA initialized on DEMO.");
   Print("D1/H4/H1 context; M5 and M15 evaluated independently; combination optional.");
   Print("ORDER EXECUTION DISABLED.");
   return INIT_SUCCEEDED;
}

void OnTick()
{
   if(!NewEntryBar()) return;

   int d1=TrendDirection(hD1Fast,hD1Slow);
   int h4=TrendDirection(hH4Fast,hH4Slow);
   int h1=TrendDirection(hH1Fast,hH1Slow);

   // Weighted directional context: D1=40%, H4=35%, H1=25%.
   // A single timeframe disagreement does not automatically reject a setup.
   // A weak/neutral aggregate remains a WAIT; context is not a forced unanimity gate.
   double contextScore=(0.40*d1)+(0.35*h4)+(0.25*h1);
   if(MathAbs(contextScore)<0.25)
   {
      Print("APA WAIT: directional context is mixed/weak. D1=",d1,
            " H4=",h4," H1=",h1," weightedScore=",DoubleToString(contextScore,2));
      return;
   }
   int contextDirection=(contextScore>0.0?1:-1);

   APACandidate m5,m15;
   bool validM5=EvaluateAPACandidate(PERIOD_M5,contextDirection,m5);
   bool validM15=EvaluateAPACandidate(PERIOD_M15,contextDirection,m15);

   // A closed candle may produce only one signal. Each timeframe has its own
   // guard, so a fresh M5 candidate never blocks an independent M15 candidate.
   if(validM5 && m5.candleTime==lastM5SignalBar) validM5=false;
   if(validM15 && m15.candleTime==lastM15SignalBar) validM15=false;

   if(!validM5 && !validM15)
   {
      Print("APA WAIT: neither independent M5 nor M15 candidate qualified.");
      return;
   }

   // Consume each newly qualified candle independently before ranking.
   // This prevents an unselected, weaker timeframe candidate from reappearing
   // on a later tick merely because the other timeframe was selected.
   if(validM5) lastM5SignalBar=m5.candleTime;
   if(validM15) lastM15SignalBar=m15.candleTime;

   APACandidate chosen;
   if(validM5 && validM15)
      chosen=(m5.score>=m15.score?m5:m15);
   else
      chosen=(validM5?m5:m15);

   Print("APA ",(chosen.direction>0?"BUY":"SELL")," SIGNAL ONLY | ",
         EnumToString(chosen.timeframe)," independently qualified | ",
         "M5=", (validM5?"VALID":"WAIT"), " M15=", (validM15?"VALID":"WAIT"),
         " | entry=",DoubleToString(chosen.entry,_Digits),
         " SL=",DoubleToString(chosen.sl,_Digits),
         " TP(min 2R)=",DoubleToString(chosen.tp,_Digits),
         " | POI=",DoubleToString(chosen.poiLow,_Digits),"-",DoubleToString(chosen.poiHigh,_Digits),
         " | ORDER EXECUTION DISABLED.");
}

void OnDeinit(const int reason)
{
   if(hD1Fast!=INVALID_HANDLE) IndicatorRelease(hD1Fast);
   if(hD1Slow!=INVALID_HANDLE) IndicatorRelease(hD1Slow);
   if(hH4Fast!=INVALID_HANDLE) IndicatorRelease(hH4Fast);
   if(hH4Slow!=INVALID_HANDLE) IndicatorRelease(hH4Slow);
   if(hH1Fast!=INVALID_HANDLE) IndicatorRelease(hH1Fast);
   if(hH1Slow!=INVALID_HANDLE) IndicatorRelease(hH1Slow);
}
