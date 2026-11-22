#property strict
#property version   "0.30"
#property description "SMC Sniper Pro APA - top-down DEMO-only signal prototype"

// APA is Intraday only: D1/H4/H1 context -> M15 setup -> M5 entry.
// This EA is deliberately signal-only. It contains no order execution APIs.
input int InpLookback = 12;
input int InpFastEMA = 9;
input int InpSlowEMA = 21;
input double InpMinRewardRisk = 2.0;

int hD1Fast=INVALID_HANDLE, hD1Slow=INVALID_HANDLE;
int hH4Fast=INVALID_HANDLE, hH4Slow=INVALID_HANDLE;
int hH1Fast=INVALID_HANDLE, hH1Slow=INVALID_HANDLE;
datetime lastM5Bar=0;

bool IsDemoAccount()
{
   return ((ENUM_ACCOUNT_TRADE_MODE)AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_DEMO);
}

bool NewM5Bar()
{
   datetime barTime=iTime(_Symbol,PERIOD_M5,0);
   if(barTime==0 || barTime==lastM5Bar) return false;
   lastM5Bar=barTime;
   return true;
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

// M15 setup: a closed candle sweeps prior liquidity, followed by a
// directional close through structure with displacement and a 3-candle FVG.
// The sweep candle also supplies the opposing-candle OB proxy for this prototype.
bool FindM15Setup(const int direction,double &sweepExtreme,double &poiLow,double &poiHigh,datetime &setupTime)
{
   MqlRates r[];
   int needed=InpLookback+8;
   if(!LoadRates(PERIOD_M15,needed,r)) return false;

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

   if(direction>0 && bullishSweep && bullishBreak && HasDisplacement(r[1],averageRange) && bullishFVG && bullishOB)
   {
      sweepExtreme=r[2].low;
      poiLow=MathMin(r[2].low,r[2].open);
      poiHigh=MathMax(r[2].open,r[2].close);
      setupTime=r[1].time;
      return true;
   }
   if(direction<0 && bearishSweep && bearishBreak && HasDisplacement(r[1],averageRange) && bearishFVG && bearishOB)
   {
      sweepExtreme=r[2].high;
      poiLow=MathMin(r[2].open,r[2].close);
      poiHigh=MathMax(r[2].high,r[2].open);
      setupTime=r[1].time;
      return true;
   }
   return false;
}

// M5 entry: only a completed candle after the M15 setup may trigger.
// Requires directional structure break plus displacement; otherwise WAIT.
bool ConfirmM5Entry(const int direction,const datetime setupTime,double &entry)
{
   MqlRates r[];
   if(!LoadRates(PERIOD_M5,12,r)) return false;
   if(r[1].time<=setupTime) return false;

   double priorHigh=r[2].high,priorLow=r[2].low;
   for(int k=3;k<10;k++)
   {
      priorHigh=MathMax(priorHigh,r[k].high);
      priorLow=MathMin(priorLow,r[k].low);
   }
   double averageRange=0.0;
   for(int k=2;k<7;k++) averageRange+=(r[k].high-r[k].low);
   averageRange/=5.0;

   bool bullish=(direction>0 && r[1].close>r[1].open && r[1].close>priorHigh && HasDisplacement(r[1],averageRange));
   bool bearish=(direction<0 && r[1].close<r[1].open && r[1].close<priorLow && HasDisplacement(r[1],averageRange));
   if(!bullish && !bearish) return false;
   entry=r[1].close;
   return true;
}

int OnInit()
{
   // Hard block on every non-demo account. No input can override this check.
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

   Print("SMC Sniper Pro APA top-down signal-only EA initialized on DEMO.");
   Print("Frames: D1/H4/H1 context -> M15 setup -> M5 entry. ORDER EXECUTION DISABLED.");
   return INIT_SUCCEEDED;
}

void OnTick()
{
   if(!NewM5Bar()) return;

   int d1=TrendDirection(hD1Fast,hD1Slow);
   int h4=TrendDirection(hH4Fast,hH4Slow);
   int h1=TrendDirection(hH1Fast,hH1Slow);
   if(d1==0 || h4==0 || h1==0 || d1!=h4 || h4!=h1)
   {
      Print("APA WAIT: D1/H4/H1 trend stack is not aligned.");
      return;
   }

   int direction=d1;
   double sweepExtreme=0.0,poiLow=0.0,poiHigh=0.0,entry=0.0;
   datetime setupTime=0;
   if(!FindM15Setup(direction,sweepExtreme,poiLow,poiHigh,setupTime))
   {
      Print("APA WAIT: no valid M15 liquidity-sweep/structure/displacement setup.");
      return;
   }
   if(!ConfirmM5Entry(direction,setupTime,entry))
   {
      Print("APA WAIT: M15 setup found; waiting for a confirmed M5 entry candle.");
      return;
   }

   double sl=(direction>0?sweepExtreme: sweepExtreme);
   double risk=MathAbs(entry-sl);
   if(risk<=0.0)
   {
      Print("APA WAIT: invalid structural stop distance.");
      return;
   }
   double tp=(direction>0?entry+risk*InpMinRewardRisk:entry-risk*InpMinRewardRisk);
   Print("APA ",(direction>0?"BUY":"SELL")," SIGNAL ONLY | ",
         "D1/H4/H1 aligned | M15 setup | M5 entry | entry=",DoubleToString(entry,_Digits),
         " SL=",DoubleToString(sl,_Digits)," TP(min 2R)=",DoubleToString(tp,_Digits),
         " | POI=",DoubleToString(poiLow,_Digits),"-",DoubleToString(poiHigh,_Digits),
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
