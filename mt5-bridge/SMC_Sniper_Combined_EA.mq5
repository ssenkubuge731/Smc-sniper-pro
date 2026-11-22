#property strict
#property version "0.13"
#property description "SMC Sniper Pro combined APA + SMC DEMO signal EA"


#include "SMC_Sniper_SMC_Engine.mqh"

#include "SMC_Sniper_APA_Module.mqh"

enum ENUM_SMC_MODE
{
   SMC_SCALPING=0,
   SMC_INTRADAY=1
};
enum ENUM_SMC_STRATEGY { STRATEGY_APA=0, STRATEGY_SMC=1, STRATEGY_BOTH=2 };
input ENUM_SMC_STRATEGY InpStrategy=STRATEGY_BOTH;
input ENUM_SMC_MODE InpTradingMode=SMC_SCALPING;
input int InpSMCLookback=20;
input int InpScanSeconds=2;
input int InpMaxSymbolsPerCycle=12;
input bool InpRequireDemoAccount=true;
input string InpCommandURL="https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev/mt5/commands";
input string InpBridgeToken="";
input int InpCommandTimeoutMs=5000;

struct SMCScanState
{
   string symbol;
   ENUM_TIMEFRAMES timeframe;
   datetime lastClosedBar;
   datetime lastSignalBar;
};
SMCScanState g_states[];
int g_symbolCursor=0;
bool g_apaInitialized=false;
datetime g_lastSymbolRefresh=0;

bool SMCIsDemo()
{
   return (ENUM_ACCOUNT_TRADE_MODE)AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_DEMO;
}

// Pre-trade guard: reject a candidate if this symbol already has exposure
// in the opposite direction. This is a safety check only; it does not trade.
struct SharedSignalRecord
{
   string symbol;
   string strategy;
   ENUM_TIMEFRAMES timeframe;
   int direction;
   datetime candleTime;
};
SharedSignalRecord g_sharedSignals[];
bool SMCHasOpposingExposure(const string symbol,const int direction);


string SharedFrameText(const ENUM_TIMEFRAMES timeframe)
{
   switch(timeframe)
   {
      case PERIOD_M1:return "1m";
      case PERIOD_M5:return "5m";
      case PERIOD_M15:return "15m";
      case PERIOD_M30:return "30m";
      case PERIOD_H1:return "1h";
   }
   return "";
}
string SharedJsonEscape(const string value)
{
   string out=value;
   StringReplace(out,"\\","\\\\");
   StringReplace(out,"\"","\\\"");
   StringReplace(out,"\r","");
   StringReplace(out,"\n"," ");
   return out;
}
bool SharedSendCommand(const string symbol,const string strategy,
                       const ENUM_TIMEFRAMES timeframe,const int direction,
                       const double entry,const double sl,const double tp,
                       const datetime candleTime)
{
   if(StringLen(InpBridgeToken)<24 || InpCommandTimeoutMs<1000 ||
      InpCommandTimeoutMs>10000)
   {
      Print("COMMAND QUEUE: token/timeout not configured; signal remains local only.");
      return false;
   }
   if(!SMCIsDemo() || !InpRequireDemoAccount)
   {
      Print("COMMAND QUEUE BLOCKED: demo-only safeguard.");
      return false;
   }
   string mode=(InpTradingMode==SMC_SCALPING?"scalping":"intraday");
   string side=(direction>0?"BUY":"SELL");
   string frame=SharedFrameText(timeframe);
   if(frame=="")return false;
   string signalKey=symbol+"|"+strategy+"|"+mode+"|"+frame+"|"+side+"|"+
                    IntegerToString((int)candleTime);
   string slJson=(mode=="scalping"?"null":DoubleToString(sl,(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS)));
   string tpJson=(mode=="scalping"?"null":DoubleToString(tp,(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS)));
   string strategyLower=strategy;
   StringToLower(strategyLower);
   string payload="{\"signal\":{"+
      "\"signalKey\":\""+SharedJsonEscape(signalKey)+"\","+
      "\"symbol\":\""+SharedJsonEscape(symbol)+"\","+
      "\"strategy\":\""+strategyLower+"\","+
      "\"mode\":\""+mode+"\","+
      "\"timeframe\":\""+frame+"\","+
      "\"side\":\""+side+"\","+
      "\"entry\":"+DoubleToString(entry,(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS))+","+
      "\"sl\":"+slJson+",\"tp\":"+tpJson+"}}";
   char data[],result[];
   int count=StringToCharArray(payload,data,0,WHOLE_ARRAY,CP_UTF8);
   if(count>0)ArrayResize(data,count-1);
   string responseHeaders,headers="Content-Type: application/json\r\n"+
      "Authorization: Bearer "+InpBridgeToken+"\r\n";
   ResetLastError();
   int status=WebRequest("POST",InpCommandURL,headers,InpCommandTimeoutMs,
                         data,result,responseHeaders);
   if(status==-1)
   {
      Print("COMMAND QUEUE transport failed: WebRequest error ",GetLastError());
      return false;
   }
   string response=CharArrayToString(result,0,-1,CP_UTF8);
   if(status<200 || status>=300)
   {
      Print("COMMAND QUEUE rejected candidate. HTTP ",status,": ",response);
      return false;
   }
   Print("COMMAND QUEUE accepted candidate. HTTP ",status,": ",response);
   return true;
}

bool SharedValidateCandidate(const string symbol,const string strategy,
                             const ENUM_TIMEFRAMES timeframe,const int direction,
                             const double entry,const double sl,const double tp,
                             const datetime candleTime)
{
   if(!SMCIsDemo())
   {
      Print("SHARED PIPELINE BLOCKED: demo account required.");
      return false;
   }
   if(symbol=="" || direction==0 || candleTime<=0 || entry<=0.0 ||
      !MathIsValidNumber(entry) || !MathIsValidNumber(sl) || !MathIsValidNumber(tp))
   {
      Print("SHARED PIPELINE BLOCKED: malformed candidate | ",strategy," ",symbol);
      return false;
   }
   if(InpTradingMode==SMC_SCALPING)
   {
      if(strategy!="SMC" || (timeframe!=PERIOD_M1 && timeframe!=PERIOD_M5))
      {
         Print("SHARED PIPELINE BLOCKED: Scalping accepts SMC M1/M5 only.");
         return false;
      }
   }
   else
   {
      if(strategy=="APA" && timeframe!=PERIOD_M5 && timeframe!=PERIOD_M15)
      {
         Print("SHARED PIPELINE BLOCKED: APA entry timeframe must be M5 or M15.");
         return false;
      }
      if(sl<=0.0 || tp<=0.0)
      {
         Print("SHARED PIPELINE BLOCKED: Intraday candidate requires SL and TP.");
         return false;
      }
      double risk=MathAbs(entry-sl);
      double reward=MathAbs(tp-entry);
      if(risk<=0.0 || reward/risk<2.0)
      {
         Print("SHARED PIPELINE BLOCKED: Intraday reward/risk below 2R.");
         return false;
      }
      if((direction>0 && !(sl<entry && tp>entry)) ||
         (direction<0 && !(sl>entry && tp<entry)))
      {
         Print("SHARED PIPELINE BLOCKED: Intraday price direction invalid.");
         return false;
      }
   }

   for(int i=0;i<ArraySize(g_sharedSignals);i++)
   {
      SharedSignalRecord prior=g_sharedSignals[i];
      if(prior.symbol!=symbol || prior.timeframe!=timeframe ||
         prior.candleTime!=candleTime)continue;
      if(prior.strategy==strategy)
      {
         Print("SHARED PIPELINE BLOCKED: duplicate candidate | ",strategy," ",symbol);
         return false;
      }
      if(prior.direction!=direction)
      {
         Print("SHARED PIPELINE BLOCKED: APA/SMC opposing candidates | ",symbol,
               " ",EnumToString(timeframe));
         return false;
      }
   }

   if(SMCHasOpposingExposure(symbol,direction))
   {
      Print("SHARED PIPELINE BLOCKED: opposing MT5 position/pending order | ",symbol);
      return false;
   }

   int n=ArraySize(g_sharedSignals);
   if(n>=512)
   {
      for(int i=1;i<n;i++)g_sharedSignals[i-1]=g_sharedSignals[i];
      ArrayResize(g_sharedSignals,n-1);
      n--;
   }
   if(ArrayResize(g_sharedSignals,n+1)!=n+1)return false;
   g_sharedSignals[n].symbol=symbol;
   g_sharedSignals[n].strategy=strategy;
   g_sharedSignals[n].timeframe=timeframe;
   g_sharedSignals[n].direction=direction;
   g_sharedSignals[n].candleTime=candleTime;
   Print("SHARED PIPELINE ACCEPTED: ",strategy," ",(direction>0?"BUY":"SELL"),
         " | ",symbol," ",EnumToString(timeframe)," | forwarding command; execution disabled.");
   SharedSendCommand(symbol,strategy,timeframe,direction,entry,sl,tp,candleTime);
   return true;
}

bool SMCHasOpposingExposure(const string symbol,const int direction)
{
   for(int i=0;i<PositionsTotal();i++)
   {
      string positionSymbol=PositionGetSymbol(i);
      if(positionSymbol!=symbol)continue;
      ENUM_POSITION_TYPE type=(ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE);
      if((direction>0 && type==POSITION_TYPE_SELL) ||
         (direction<0 && type==POSITION_TYPE_BUY))return true;
   }

   for(int i=0;i<OrdersTotal();i++)
   {
      ulong ticket=OrderGetTicket(i);
      if(ticket==0 || OrderGetString(ORDER_SYMBOL)!=symbol)continue;
      ENUM_ORDER_TYPE type=(ENUM_ORDER_TYPE)OrderGetInteger(ORDER_TYPE);
      bool sellPending=(type==ORDER_TYPE_SELL_LIMIT ||
                        type==ORDER_TYPE_SELL_STOP ||
                        type==ORDER_TYPE_SELL_STOP_LIMIT);
      bool buyPending=(type==ORDER_TYPE_BUY_LIMIT ||
                       type==ORDER_TYPE_BUY_STOP ||
                       type==ORDER_TYPE_BUY_STOP_LIMIT);
      if((direction>0 && sellPending) || (direction<0 && buyPending))return true;
   }
   return false;
}

int SMCFrames(ENUM_TIMEFRAMES &frames[])
{
   ArrayResize(frames,0);
   if(InpTradingMode==SMC_SCALPING)
   {
      ArrayResize(frames,2);frames[0]=PERIOD_M1;frames[1]=PERIOD_M5;
      return 2;
   }
   ArrayResize(frames,5);
   frames[0]=PERIOD_M1;frames[1]=PERIOD_M5;frames[2]=PERIOD_M15;
   frames[3]=PERIOD_M30;frames[4]=PERIOD_H1;
   return 5;
}
string SMCFrameName(const ENUM_TIMEFRAMES tf)
{
   switch(tf)
   {
      case PERIOD_M1:return "M1";
      case PERIOD_M5:return "M5";
      case PERIOD_M15:return "M15";
      case PERIOD_M30:return "M30";
      case PERIOD_H1:return "H1";
   }
   return EnumToString(tf);
}
int SMCFindState(const string symbol,const ENUM_TIMEFRAMES tf)
{
   for(int i=0;i<ArraySize(g_states);i++)
      if(g_states[i].symbol==symbol&&g_states[i].timeframe==tf)return i;
   return -1;
}
void SMCAddState(const string symbol,const ENUM_TIMEFRAMES tf)
{
   if(SMCFindState(symbol,tf)>=0)return;
   int n=ArraySize(g_states);ArrayResize(g_states,n+1);
   g_states[n].symbol=symbol;g_states[n].timeframe=tf;
   g_states[n].lastClosedBar=0;g_states[n].lastSignalBar=0;
}
void SMCBuildState()
{
   ArrayResize(g_states,0);
   ENUM_TIMEFRAMES frames[];int frameCount=SMCFrames(frames);
   if(InpTradingMode==SMC_SCALPING)
   {
      for(int f=0;f<frameCount;f++)SMCAddState(_Symbol,frames[f]);
      return;
   }
   int total=SymbolsTotal(true);
   for(int s=0;s<total;s++)
   {
      string symbol=SymbolName(s,true);
      if(symbol=="")continue;
      for(int f=0;f<frameCount;f++)SMCAddState(symbol,frames[f]);
   }
}

void SMCRefreshIntradaySymbols()
{
   if(InpTradingMode!=SMC_INTRADAY)return;

   // Rebuild from the current Market Watch list, preserving each existing
   // symbol/timeframe candle guard so refreshing cannot create duplicate signals.
   ENUM_TIMEFRAMES frames[];
   int frameCount=SMCFrames(frames);
   SMCScanState refreshed[];
   int total=SymbolsTotal(true);

   for(int s=0;s<total;s++)
   {
      string symbol=SymbolName(s,true);
      if(symbol=="")continue;

      for(int f=0;f<frameCount;f++)
      {
         int oldIndex=SMCFindState(symbol,frames[f]);
         int n=ArraySize(refreshed);
         if(ArrayResize(refreshed,n+1)!=n+1)continue;

         refreshed[n].symbol=symbol;
         refreshed[n].timeframe=frames[f];
         refreshed[n].lastClosedBar=(oldIndex>=0?g_states[oldIndex].lastClosedBar:0);
         refreshed[n].lastSignalBar=(oldIndex>=0?g_states[oldIndex].lastSignalBar:0);
      }
   }

   int refreshedCount=ArraySize(refreshed);
   ArrayResize(g_states,refreshedCount);
   for(int i=0;i<refreshedCount;i++)g_states[i]=refreshed[i];

   if(refreshedCount>0)g_symbolCursor%=refreshedCount;
   else g_symbolCursor=0;
   g_lastSymbolRefresh=TimeCurrent();
   Print("SMC scanner refreshed Market Watch: ",refreshedCount,
         " symbol/timeframe states.");
}
void SMCEvaluateState(const int index)
{
   if(index<0||index>=ArraySize(g_states))return;
   string symbol=g_states[index].symbol;
   ENUM_TIMEFRAMES tf=g_states[index].timeframe;
   datetime closedBar=iTime(symbol,tf,1);
   if(closedBar<=0||closedBar==g_states[index].lastClosedBar)return;
   g_states[index].lastClosedBar=closedBar;

   SMCSignal signal;
   if(!SMCEvaluate(symbol,tf,InpSMCLookback,signal)||!signal.valid)return;
   if(signal.candleTime==g_states[index].lastSignalBar)return;
   if(!SharedValidateCandidate(symbol,"SMC",tf,signal.direction,signal.entry,
                                signal.invalidation,signal.target,signal.candleTime))
   {
      g_states[index].lastSignalBar=signal.candleTime;
      return;
   }
   g_states[index].lastSignalBar=signal.candleTime;

   int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   Print("SMC ",(signal.direction>0?"BUY":"SELL")," SIGNAL | ",
         symbol," ",SMCFrameName(tf)," | model=",signal.model,
         " | score=",DoubleToString(signal.score,1),
         " | entry=",DoubleToString(signal.entry,digits),
         " | invalidation=",DoubleToString(signal.invalidation,digits),
         " | sweep=",signal.sweep,
         " structure=",signal.structureBreak,
         " displacement=",signal.displacement,
         " FVG=",signal.fvg,
         " OB=",signal.orderBlock,
         " breaker=",signal.breaker,
         " | SIGNAL ONLY - NO ORDER SENT");
}
void SMCScanCycle()
{
   if(InpTradingMode==SMC_INTRADAY &&
      (g_lastSymbolRefresh==0 || TimeCurrent()-g_lastSymbolRefresh>=60))
      SMCRefreshIntradaySymbols();

   int total=ArraySize(g_states);
   if(total<1)return;
   int budget=(InpTradingMode==SMC_SCALPING?total:MathMax(1,MathMin(InpMaxSymbolsPerCycle*5,total)));
   for(int n=0;n<budget;n++)
   {
      int index=(g_symbolCursor+n)%total;
      SMCEvaluateState(index);
   }
   g_symbolCursor=(g_symbolCursor+budget)%total;
}
int OnInit()
{
   if(InpRequireDemoAccount&&!SMCIsDemo())
   {
      Print("SMC EA BLOCKED: DEMO account required. Live trading is locked.");
      return INIT_FAILED;
   }
   if(InpSMCLookback<8||InpSMCLookback>80||InpScanSeconds<1||
      InpMaxSymbolsPerCycle<1||InpMaxSymbolsPerCycle>100)
      return INIT_PARAMETERS_INCORRECT;
   if(InpStrategy==STRATEGY_APA && InpTradingMode==SMC_SCALPING)
   {
      Print("Combined EA: APA currently supports Intraday M5/M15 entries only. Select Intraday mode.");
      return INIT_PARAMETERS_INCORRECT;
   }
   if((InpStrategy==STRATEGY_APA || InpStrategy==STRATEGY_BOTH) && InpTradingMode==SMC_INTRADAY)
   {
      if(!APAInitialize())return INIT_FAILED;
      g_apaInitialized=true;
   }
   else if(InpStrategy==STRATEGY_BOTH && InpTradingMode==SMC_SCALPING)
      Print("Combined EA: Scalping mode runs SMC only; APA Intraday module is paused.");
   SMCBuildState();
   g_lastSymbolRefresh=TimeCurrent();
   if(ArraySize(g_states)<1)
   {
      Print("SMC EA BLOCKED: no symbols/timeframes configured.");
      return INIT_FAILED;
   }
   EventSetTimer(InpScanSeconds);
   Print("SMC Sniper Pro Combined APA/SMC EA started. Strategy=",
         (InpStrategy==STRATEGY_APA?"APA":InpStrategy==STRATEGY_SMC?"SMC":"BOTH"),
         " mode=",(InpTradingMode==SMC_SCALPING?"SCALPING":"INTRADAY"),
         " states=",ArraySize(g_states),
         ". Scalping uses chart symbol M1/M5; Intraday rotates Market Watch M1/M5/M15/M30/H1.");
   Print("Signal-only integration prototype. No OrderSend/CTrade/position execution is implemented; live trading locked.");
   if(InpStrategy==STRATEGY_SMC || InpStrategy==STRATEGY_BOTH)SMCScanCycle();
   return INIT_SUCCEEDED;
}
void OnTick()
{
   // Strategy evaluation is centralized on the bounded timer cycle below.
}
void OnTimer()
{
   if(InpStrategy==STRATEGY_SMC || InpStrategy==STRATEGY_BOTH)SMCScanCycle();

   if(g_apaInitialized)
   {
      APACandidate candidate;
      if(APAProcessTick(candidate))
         SharedValidateCandidate(_Symbol,"APA",candidate.timeframe,candidate.direction,
                                 candidate.entry,candidate.sl,candidate.tp,candidate.candleTime);
   }
}
void OnDeinit(const int reason)
{
   EventKillTimer();
   if(g_apaInitialized)APADeinitialize();
}
