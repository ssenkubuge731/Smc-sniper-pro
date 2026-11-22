#ifndef SMC_SNIPER_SMC_ENGINE_MQH
#define SMC_SNIPER_SMC_ENGINE_MQH

// SMC Sniper Pro - native MT5 SMC analysis module.
// This module detects closed-candle SMC candidates only. It does not send orders.
// It is designed to be called independently from the APA engine.

struct SMCSignal
{
   bool valid;
   int direction;                 // 1 = BUY, -1 = SELL
   ENUM_TIMEFRAMES timeframe;
   datetime candleTime;
   double entry;
   double invalidation;
   double target;
   double score;
   bool sweep;
   bool structureBreak;
   bool displacement;
   bool fvg;
   bool orderBlock;
   bool breaker;
   bool choch;
   string model;
};

void SMCResetSignal(SMCSignal &s,const ENUM_TIMEFRAMES tf)
{
   s.valid=false;
   s.direction=0;
   s.timeframe=tf;
   s.candleTime=0;
   s.entry=0.0;
   s.invalidation=0.0;
   s.target=0.0;
   s.score=0.0;
   s.sweep=false;
   s.structureBreak=false;
   s.displacement=false;
   s.fvg=false;
   s.orderBlock=false;
   s.breaker=false;
   s.choch=false;
   s.model="";
}

bool SMCLoadRates(const string symbol,const ENUM_TIMEFRAMES tf,
                  const int requested,MqlRates &rates[])
{
   ArraySetAsSeries(rates,true);
   int copied=CopyRates(symbol,tf,0,requested,rates);
   return copied>=requested;
}

double SMCAverageRange(const MqlRates &rates[],const int first,const int count)
{
   double total=0.0;
   int used=0;
   for(int i=first;i<first+count;i++)
   {
      double r=rates[i].high-rates[i].low;
      if(r>0.0){total+=r;used++;}
   }
   if(used==0)return 0.0;
   return total/used;
}

double SMCHighest(const MqlRates &rates[],const int first,const int count)
{
   double value=-DBL_MAX;
   for(int i=first;i<first+count;i++)value=MathMax(value,rates[i].high);
   return value;
}

double SMCLowest(const MqlRates &rates[],const int first,const int count)
{
   double value=DBL_MAX;
   for(int i=first;i<first+count;i++)value=MathMin(value,rates[i].low);
   return value;
}

// Closed candle indexing: rates[0] is forming; rates[1] is the latest closed bar.
// The setup candle is rates[2], and the comparison window begins at rates[3].
bool SMCEvaluate(const string symbol,const ENUM_TIMEFRAMES tf,
                 const int lookback,const bool requireIntradayTarget,SMCSignal &out)
{
   SMCResetSignal(out,tf);
   if(lookback<8 || lookback>80)return false;

   MqlRates r[];
   int need=lookback+8;
   if(!SMCLoadRates(symbol,tf,need,r))return false;

   const int signalBar=1;
   const int sweepBar=2;
   double priorHigh=SMCHighest(r,3,lookback);
   double priorLow=SMCLowest(r,3,lookback);
   double avgRange=SMCAverageRange(r,3,MathMin(10,lookback));
   if(avgRange<=0.0)return false;

   double body=MathAbs(r[signalBar].close-r[signalBar].open);
   double fullRange=MathMax(r[signalBar].high-r[signalBar].low,_Point);
   double bodyRatio=body/fullRange;
   bool bull=r[signalBar].close>r[signalBar].open;
   bool bear=r[signalBar].close<r[signalBar].open;

   bool bullSweep=r[sweepBar].low<priorLow && r[sweepBar].close>priorLow;
   bool bearSweep=r[sweepBar].high>priorHigh && r[sweepBar].close<priorHigh;
   bool bullBOS=r[signalBar].close>priorHigh;
   bool bearBOS=r[signalBar].close<priorLow;

   double recentHigh=SMCHighest(r,3,6);
   double recentLow=SMCLowest(r,3,6);
   bool bullMSS=bull && r[signalBar].close>recentHigh &&
                r[2].close<=recentHigh;
   bool bearMSS=bear && r[signalBar].close<recentLow &&
                r[2].close>=recentLow;

   bool bullDisplacement=bull && bodyRatio>=0.60 &&
                         r[signalBar].close>r[2].high;
   bool bearDisplacement=bear && bodyRatio>=0.60 &&
                         r[signalBar].close<r[2].low;

   // Three-candle imbalance: latest closed candle versus two bars back.
   bool bullFVG=r[signalBar].low>r[3].high;
   bool bearFVG=r[signalBar].high<r[3].low;

   // Last opposing candle before the displacement is used as an OB proxy.
   bool bullOB=r[sweepBar].close<r[sweepBar].open;
   bool bearOB=r[sweepBar].close>r[sweepBar].open;

   // Breaker confirmation requires price to close through the far side of
   // the previous opposing candle's range.
   bool bullBreaker=bull && bearOB && r[signalBar].close>r[sweepBar].high;
   bool bearBreaker=bear && bullOB && r[signalBar].close<r[sweepBar].low;

   bool buyStructure=bullBOS||bullMSS;
   bool sellStructure=bearBOS||bearMSS;
   bool buyModel=(bullDisplacement && buyStructure &&
                  (bullSweep||bullFVG||bullOB||bullBreaker));
   bool sellModel=(bearDisplacement && sellStructure &&
                   (bearSweep||bearFVG||bearOB||bearBreaker));

   // Conflicting complete BUY and SELL models are blocked, never guessed.
   if(buyModel && sellModel)return false;
   if(!buyModel && !sellModel)return false;

   int direction=buyModel?1:-1;
   double sweepDepth=direction>0?(priorLow-r[sweepBar].low)/avgRange:
                                  (r[sweepBar].high-priorHigh)/avgRange;
   double fvgSize=direction>0?(r[signalBar].low-r[3].high)/avgRange:
                              (r[3].low-r[signalBar].high)/avgRange;
   double score=0.0;
   score+=direction>0?(bullSweep?20.0:0.0):(bearSweep?20.0:0.0);
   score+=direction>0?(bullStructure?20.0:0.0):(sellStructure?20.0:0.0);
   score+=direction>0?(bullDisplacement?25.0:0.0):(bearDisplacement?25.0:0.0);
   score+=direction>0?(bullFVG?12.0:0.0):(bearFVG?12.0:0.0);
   score+=direction>0?(bullOB?8.0:0.0):(bearOB?8.0:0.0);
   score+=direction>0?(bullBreaker?15.0:0.0):(bearBreaker?15.0:0.0);
   score+=MathMin(5.0,MathMax(0.0,sweepDepth)*2.0);
   score+=MathMin(5.0,MathMax(0.0,fvgSize)*2.0);

   out.valid=true;
   out.direction=direction;
   out.candleTime=r[signalBar].time;
   out.entry=r[signalBar].close;
   out.sweep=direction>0?bullSweep:bearSweep;
   out.structureBreak=direction>0?buyStructure:sellStructure;
   out.displacement=direction>0?bullDisplacement:bearDisplacement;
   out.fvg=direction>0?bullFVG:bearFVG;
   out.orderBlock=direction>0?bullOB:bearOB;
   out.breaker=direction>0?bullBreaker:bearBreaker;
   out.choch=direction>0?bullMSS:bearMSS;
   out.score=score;

   // Structural invalidation is recorded for the execution layer.
   // Scalping may consume the signal immediately without waiting for a
   // mandatory target calculation. Risk controls remain execution-layer duties.
   if(direction>0)
      out.invalidation=MathMin(r[sweepBar].low,r[signalBar].low);
   else
      out.invalidation=MathMax(r[sweepBar].high,r[signalBar].high);

   // Intraday requires a correctly oriented minimum-2R target.
   // Scalping signals do not depend on SL/TP; execution-side safeguards
   // remain separate and order execution is disabled in this build.
   out.target=0.0;
   if(requireIntradayTarget)
   {
      double riskDistance=(direction>0 ? out.entry-out.invalidation :
                                         out.invalidation-out.entry);
      if(!MathIsValidNumber(riskDistance) || riskDistance<=0.0)
      {
         out.valid=false;
         return false;
      }
      int symbolDigits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
      out.target=NormalizeDouble(direction>0 ?
                                 out.entry+(2.0*riskDistance) :
                                 out.entry-(2.0*riskDistance),symbolDigits);
      if(!MathIsValidNumber(out.target) || out.target<=0.0)
      {
         out.valid=false;
         return false;
      }
   }

   if(out.sweep && (direction>0?bullMSS:bearMSS))
      out.model="Liquidity sweep -> MSS -> displacement";
   else if(out.structureBreak && out.displacement && out.fvg)
      out.model="Structure break -> displacement -> FVG";
   else if(out.breaker && out.structureBreak && out.displacement)
      out.model="Breaker -> structure -> displacement";
   else
      out.model="POI/structure -> displacement";
   return true;
}

#endif
