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
input string InpConfigURL="https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev/mt5/config";
input string InpBridgeToken=""; // Set locally in MT5; never commit a real token.
input int InpConfigPollSeconds=30;

ENUM_SMC_STRATEGY g_strategy;
ENUM_SMC_MODE g_mode;
string g_configSymbols[];
string g_configFrames[];
bool g_autoDiscoverSymbols=false;
bool g_cloudConfigLoaded=false;
double g_riskPercent=0.5;
int g_maxOpenTrades=2;
double g_dailyLossLimitPercent=2.0;
int g_maxConsecutiveLosses=3;
datetime g_lastConfigPoll=0;
string g_configUpdatedAt="";

input string InpCommandURL="https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev/mt5/commands";
input string InpCommandNextURL="https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev/mt5/commands/next";
input string InpCommandAckURL="https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev/mt5/commands/ack";
input int InpCommandTimeoutMs=5000;
input int InpCommandPollSeconds=5;
input bool InpEnableQueueTransportTest=false; // Opt-in; valid queued commands are rejected until execution is separately approved.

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


string JsonValueStart(const string json,const string key)
{
   string needle=CharToString(34)+key+CharToString(34)+":";
   int p=StringFind(json,needle); if(p<0)return "";
   p+=StringLen(needle);
   while(p<StringLen(json)&&(StringGetCharacter(json,p)==' '||StringGetCharacter(json,p)== '\n'))p++;
   return StringSubstr(json,p);
}
string ConfigString(const string json,const string key)
{
   string raw=JsonValueStart(json,key); if(StringLen(raw)<2||StringGetCharacter(raw,0)!=34)return "";
   int e=StringFind(raw,CharToString(34),1); if(e<0)return "";
   return StringSubstr(raw,1,e-1);
}
bool ConfigBool(const string json,const string key,bool &value)
{
   string raw=JsonValueStart(json,key);
   if(StringFind(raw,"true")==0){value=true;return true;}
   if(StringFind(raw,"false")==0){value=false;return true;}
   return false;
}
bool ConfigNumber(const string json,const string key,double &value)
{
   string raw=JsonValueStart(json,key); if(raw=="")return false;
   int e=StringFind(raw,","); if(e<0)e=StringFind(raw,"}");
   if(e<0)return false;
   value=StringToDouble(StringSubstr(raw,0,e));
   return MathIsValidNumber(value);
}
bool ConfigInteger(const string json,const string key,int &value)
{
   double d=0; if(!ConfigNumber(json,key,d)||MathFloor(d)!=d)return false;
   value=(int)d; return true;
}
bool ConfigArray(const string json,const string key,string &items[])
{
   ArrayResize(items,0);
   string raw=JsonValueStart(json,key); int a=StringFind(raw,"[");
   if(a<0)return false;
   int end=StringFind(raw,"]",a); if(end<0)return false;
   int p=a+1;
   while(p<end)
   {
      int q1=StringFind(raw,CharToString(34),p); if(q1<0||q1>=end)break;
      int q2=StringFind(raw,CharToString(34),q1+1); if(q2<0||q2>end)return false;
      int n=ArraySize(items); if(ArrayResize(items,n+1)!=n+1)return false;
      items[n]=StringSubstr(raw,q1+1,q2-q1-1); p=q2+1;
   }
   return true;
}
ENUM_TIMEFRAMES ConfigFrame(const string tf)
{
   if(tf=="1m")return PERIOD_M1; if(tf=="5m")return PERIOD_M5;
   if(tf=="15m")return PERIOD_M15; if(tf=="30m")return PERIOD_M30;
   if(tf=="1h")return PERIOD_H1; if(tf=="4h")return PERIOD_H4;
   if(tf=="1d")return PERIOD_D1; return PERIOD_CURRENT;
}
bool HasConfigFrame(const string tf)
{
   for(int i=0;i<ArraySize(g_configFrames);i++)if(g_configFrames[i]==tf)return true;
   return false;
}

bool ConfigHasFrameInArray(const string &frames[],const string tf)
{
   for(int i=0;i<ArraySize(frames);i++)if(frames[i]==tf)return true;
   return false;
}
bool ValidateConfigFrameSet(const string mode,const string strategy,const string &frames[])
{
   string expected[];
   if(mode=="scalping")
   {
      ArrayResize(expected,2);expected[0]="1m";expected[1]="5m";
   }
   else if(strategy=="apa")
   {
      ArrayResize(expected,5);expected[0]="1d";expected[1]="4h";
      expected[2]="1h";expected[3]="15m";expected[4]="5m";
   }
   else if(strategy=="both")
   {
      ArrayResize(expected,7);expected[0]="1d";expected[1]="4h";expected[2]="1h";
      expected[3]="15m";expected[4]="5m";expected[5]="1m";expected[6]="30m";
   }
   else
   {
      ArrayResize(expected,5);expected[0]="1m";expected[1]="5m";
      expected[2]="15m";expected[3]="30m";expected[4]="1h";
   }
   if(ArraySize(frames)!=ArraySize(expected))return false;
   for(int i=0;i<ArraySize(expected);i++)
      if(!ConfigHasFrameInArray(frames,expected[i]))return false;
   return true;
}
bool FetchAndApplyCloudConfig()
{
   g_lastConfigPoll=TimeCurrent();
   if(StringLen(InpBridgeToken)<24){Print("Cloud config not loaded: set private bridge token in EA inputs.");return false;}
   char data[],result[]; string responseHeaders;
   string headers="Authorization: Bearer "+InpBridgeToken+"\r\n";
   ResetLastError();
   int status=WebRequest("GET",InpConfigURL,headers,8000,data,result,responseHeaders);
   if(status==-1){Print("Cloud config request failed. WebRequest error ",GetLastError());return false;}
   string response=CharArrayToString(result,0,-1,CP_UTF8);
   if(status<200||status>=300){Print("Cloud config HTTP ",status);return false;}
   if(StringFind(response,"\"status\":\"CONFIGURED\"")<0)
   {Print("Cloud config has no saved configuration.");return false;}
   int cfg=StringFind(response,"\"configuration\":{");
   if(cfg<0){Print("Cloud config payload malformed.");return false;}
   string body=StringSubstr(response,cfg+StringLen("\"configuration\":"));
   string mode=ConfigString(body,"mode"),strategy=ConfigString(body,"strategy");
   string updatedAt=ConfigString(body,"updatedAt");
   if(g_cloudConfigLoaded&&updatedAt!=""&&updatedAt==g_configUpdatedAt)return false;
   bool demoOnly=false,liveLocked=false,discover=false;
   if(!ConfigBool(body,"demoOnly",demoOnly)||!ConfigBool(body,"liveLocked",liveLocked)||
      !ConfigBool(body,"autoDiscoverSymbols",discover)||!demoOnly||!liveLocked)
   {Print("Cloud config REJECTED: demoOnly/liveLocked flags invalid.");return false;}
   if(mode!="scalping"&&mode!="intraday"){Print("Cloud config REJECTED: invalid mode.");return false;}
   if(strategy!="apa"&&strategy!="smc"&&strategy!="both")
   {Print("Cloud config REJECTED: unsupported strategy (News is not supported by this EA).");return false;}
   if(mode=="scalping"&&strategy=="apa")
   {Print("Cloud config REJECTED: APA is intraday-only.");return false;}
   string symbols[],frames[];
   if(!ConfigArray(body,"symbols",symbols)||!ConfigArray(body,"timeframes",frames)||ArraySize(frames)<1)
   {Print("Cloud config REJECTED: symbols/timeframes missing.");return false;}
   if(!discover&&ArraySize(symbols)<1){Print("Cloud config REJECTED: no selected symbols.");return false;}
   if(mode=="scalping"&&(discover||ArraySize(symbols)!=1))
   {Print("Cloud config REJECTED: Scalping requires exactly one selected symbol.");return false;}
   if(!ValidateConfigFrameSet(mode,strategy,frames))
   {Print("Cloud config REJECTED: timeframe set does not exactly match selected mode/strategy.");return false;}
      for(int i=0;i<ArraySize(frames);i++)
   {
      ENUM_TIMEFRAMES tf=ConfigFrame(frames[i]);
      if(tf==PERIOD_CURRENT){Print("Cloud config REJECTED: unknown timeframe ",frames[i]);return false;}
      if(mode=="scalping"&&tf!=PERIOD_M1&&tf!=PERIOD_M5)
      {Print("Cloud config REJECTED: Scalping permits M1/M5 only.");return false;}
      if(mode=="intraday"&&strategy=="smc"&&tf!=PERIOD_M1&&tf!=PERIOD_M5&&tf!=PERIOD_M15&&tf!=PERIOD_M30&&tf!=PERIOD_H1)
      {Print("Cloud config REJECTED: invalid SMC Intraday timeframe.");return false;}
   }
   double risk=0,daily=0; int maxTrades=0,maxLosses=0;
   if(!ConfigNumber(body,"riskPercent",risk)||risk<0.01||risk>5||
      !ConfigNumber(body,"dailyLossLimitPercent",daily)||daily<0.1||daily>10||
      !ConfigInteger(body,"maxOpenTrades",maxTrades)||maxTrades<1||maxTrades>10||
      !ConfigInteger(body,"maxConsecutiveLosses",maxLosses)||maxLosses<1||maxLosses>10)
   {Print("Cloud config REJECTED: risk controls invalid.");return false;}
   if(mode=="scalping"&&!SymbolSelect(symbols[0],true))
   {Print("Cloud config REJECTED: selected scalp symbol unavailable in this MT5 terminal: ",symbols[0]);return false;}
   if((strategy=="apa"||strategy=="both")&&mode=="intraday"&&
      (ArraySize(symbols)<1||symbols[0]!=_Symbol))
   {Print("Cloud config REJECTED: APA module currently analyses the chart symbol; attach EA to ",symbols[0]);return false;}
   g_mode=(mode=="scalping"?SMC_SCALPING:SMC_INTRADAY);
   g_strategy=(strategy=="apa"?STRATEGY_APA:strategy=="smc"?STRATEGY_SMC:STRATEGY_BOTH);
   ArrayResize(g_configSymbols,ArraySize(symbols)); for(int i=0;i<ArraySize(symbols);i++)g_configSymbols[i]=symbols[i];
   ArrayResize(g_configFrames,ArraySize(frames)); for(int i=0;i<ArraySize(frames);i++)g_configFrames[i]=frames[i];
   g_autoDiscoverSymbols=discover; g_riskPercent=risk; g_maxOpenTrades=maxTrades;
   g_dailyLossLimitPercent=daily; g_maxConsecutiveLosses=maxLosses;
   g_cloudConfigLoaded=true; g_configUpdatedAt=updatedAt;
   Print("CLOUD CONFIG APPLIED: ",strategy," / ",mode,", symbols=",ArraySize(symbols),
         ", timeframes=",ArraySize(frames),", risk=",DoubleToString(risk,2),
         "%, max trades=",maxTrades,", daily loss=",DoubleToString(daily,2),
         "%, loss streak=",maxLosses,". Demo-only; signal-only.");
   return true;
}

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
   if(!InpEnableQueueTransportTest)
   {
      Print("COMMAND QUEUE disabled by default; signal remains local only.");
      return false;
   }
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
   string mode=(g_mode==SMC_SCALPING?"scalping":"intraday");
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

// Extract a complete JSON object by balanced braces, respecting quoted strings.
string SharedJsonObject(const string json,const string key)
{
   string needle=CharToString(34)+key+CharToString(34)+":";
   int pos=StringFind(json,needle);
   if(pos<0)return "";
   pos=StringFind(json,"{",pos+StringLen(needle));
   if(pos<0)return "";
   int depth=0;bool quoted=false,escaped=false;
   for(int i=pos;i<StringLen(json);i++)
   {
      ushort ch=StringGetCharacter(json,i);
      if(quoted)
      {
         if(escaped)escaped=false;
         else if(ch==92)escaped=true;
         else if(ch==34)quoted=false;
         continue;
      }
      if(ch==34){quoted=true;continue;}
      if(ch==123)depth++;
      else if(ch==125){depth--;if(depth==0)return StringSubstr(json,pos,i-pos+1);}
   }
   return "";
}

// Phase 3 queue transport verification only. This EA intentionally does not execute orders.
datetime g_lastCommandPoll=0;

bool SharedAcknowledgeCommand(const string commandId,const string status,const string message)
{
   if(commandId=="" || (status!="REJECTED" && status!="FAILED"))return false;
   string payload="{\"commandId\":\""+SharedJsonEscape(commandId)+"\",\"status\":\""+status+"\",\"message\":\""+SharedJsonEscape(message)+"\"}";
   char data[],result[];
   int count=StringToCharArray(payload,data,0,WHOLE_ARRAY,CP_UTF8);
   if(count>0)ArrayResize(data,count-1);
   string responseHeaders,headers="Content-Type: application/json\r\nAuthorization: Bearer "+InpBridgeToken+"\r\n";
   ResetLastError();
   int http=WebRequest("POST",InpCommandAckURL,headers,InpCommandTimeoutMs,data,result,responseHeaders);
   if(http<200 || http>=300)
   {
      Print("COMMAND ACK failed. HTTP ",http," error=",GetLastError());
      return false;
   }
   Print("COMMAND ACK accepted for ",commandId," status=",status);
   return true;
}

void SharedPollAndRejectCommand()
{
   if(TimeCurrent()-g_lastCommandPoll<MathMax(1,InpCommandPollSeconds))return;
   g_lastCommandPoll=TimeCurrent();
   if(!InpEnableQueueTransportTest || !g_cloudConfigLoaded || !SMCIsDemo() || !InpRequireDemoAccount ||
      StringLen(InpBridgeToken)<24)return;
   char data[],result[];
   string responseHeaders,headers="Authorization: Bearer "+InpBridgeToken+"\r\n";
   ResetLastError();
   int http=WebRequest("GET",InpCommandNextURL,headers,InpCommandTimeoutMs,data,result,responseHeaders);
   if(http==-1){Print("COMMAND POLL transport failed. WebRequest error ",GetLastError());return;}
   string response=CharArrayToString(result,0,-1,CP_UTF8);
   if(http<200 || http>=300)
   {
      Print("COMMAND POLL returned HTTP ",http,": ",response);
      return;
   }
   if(ConfigString(response,"status")!="COMMAND")return;
   string command=SharedJsonObject(response,"command");
   if(command==""){Print("COMMAND POLL rejected malformed command envelope.");return;}
   string commandId=ConfigString(command,"commandId");
   if(commandId==""){Print("COMMAND POLL received a command without an ID; no acknowledgement possible.");return;}
   bool demoOnly=false,liveLocked=false;
   bool flagsOk=ConfigBool(command,"demoOnly",demoOnly)&&ConfigBool(command,"liveLocked",liveLocked);
   string symbol=ConfigString(command,"symbol"),side=ConfigString(command,"side");
   string strategy=ConfigString(command,"strategy"),mode=ConfigString(command,"mode");
   string timeframe=ConfigString(command,"timeframe"),type=ConfigString(command,"type");
   bool shapeOk=(type=="OPEN_MARKET" && symbol!="" &&
      (side=="BUY" || side=="SELL") &&
      (strategy=="apa" || strategy=="smc") &&
      (mode=="scalping" || mode=="intraday") &&
      (timeframe=="1m" || timeframe=="5m" || timeframe=="15m" ||
       timeframe=="30m" || timeframe=="1h"));
   if(!flagsOk || !demoOnly || !liveLocked || !shapeOk || !SMCIsDemo())
   {
      SharedAcknowledgeCommand(commandId,"REJECTED","Command failed EA demo-only/schema validation.");
      return;
   }
   // Deliberately reject even a valid command until a separately reviewed,
   // demo-tested order execution module is approved and compiled.
   SharedAcknowledgeCommand(commandId,"REJECTED","Queue transport verified; order execution is not enabled in this EA build.");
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
   if(g_mode==SMC_SCALPING)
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
      // APA and SMC remain independent engines in BOTH mode. Opposing
      // candidates from different engines are both retained as signal-only
      // records; existing account exposure is checked separately below.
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
   if(g_mode==SMC_SCALPING)
   {
      ArrayResize(frames,0);
      if(!g_cloudConfigLoaded || HasConfigFrame("1m")){int n=ArraySize(frames);ArrayResize(frames,n+1);frames[n]=PERIOD_M1;}
      if(!g_cloudConfigLoaded || HasConfigFrame("5m")){int n=ArraySize(frames);ArrayResize(frames,n+1);frames[n]=PERIOD_M5;}
      return ArraySize(frames);
   }
   ArrayResize(frames,0);
   ENUM_TIMEFRAMES all[5]={PERIOD_M1,PERIOD_M5,PERIOD_M15,PERIOD_M30,PERIOD_H1};
   string names[5]={"1m","5m","15m","30m","1h"};
   for(int i=0;i<5;i++)if(!g_cloudConfigLoaded || HasConfigFrame(names[i])){int n=ArraySize(frames);ArrayResize(frames,n+1);frames[n]=all[i];}
   return ArraySize(frames);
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
   if(g_mode==SMC_SCALPING)
   {
      string scalpSymbol=(g_cloudConfigLoaded&&ArraySize(g_configSymbols)>0?g_configSymbols[0]:_Symbol);
      if(!SymbolSelect(scalpSymbol,true)){Print("Selected scalp symbol unavailable: ",scalpSymbol);return;}
      for(int f=0;f<frameCount;f++)SMCAddState(scalpSymbol,frames[f]);
      return;
   }
   int total=(g_cloudConfigLoaded&&!g_autoDiscoverSymbols?ArraySize(g_configSymbols):SymbolsTotal(true));
   for(int s=0;s<total;s++)
   {
      string symbol=(g_cloudConfigLoaded&&!g_autoDiscoverSymbols?g_configSymbols[s]:SymbolName(s,true));
      if(symbol==""||!SymbolSelect(symbol,true))continue;
      for(int f=0;f<frameCount;f++)SMCAddState(symbol,frames[f]);
   }
}

void SMCRefreshIntradaySymbols()
{
   if(g_mode!=SMC_INTRADAY)return;

   // Rebuild from the current Market Watch list, preserving each existing
   // symbol/timeframe candle guard so refreshing cannot create duplicate signals.
   ENUM_TIMEFRAMES frames[];
   int frameCount=SMCFrames(frames);
   SMCScanState refreshed[];
   int total=(g_cloudConfigLoaded&&!g_autoDiscoverSymbols?ArraySize(g_configSymbols):SymbolsTotal(true));

   for(int s=0;s<total;s++)
   {
      string symbol=(g_cloudConfigLoaded&&!g_autoDiscoverSymbols?g_configSymbols[s]:SymbolName(s,true));
      if(symbol==""||!SymbolSelect(symbol,true))continue;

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
   if(g_mode==SMC_INTRADAY &&
      (g_lastSymbolRefresh==0 || TimeCurrent()-g_lastSymbolRefresh>=60))
      SMCRefreshIntradaySymbols();

   int total=ArraySize(g_states);
   if(total<1)return;
   int budget=(g_mode==SMC_SCALPING?total:MathMax(1,MathMin(InpMaxSymbolsPerCycle*5,total)));
   for(int n=0;n<budget;n++)
   {
      int index=(g_symbolCursor+n)%total;
      SMCEvaluateState(index);
   }
   g_symbolCursor=(g_symbolCursor+budget)%total;
}
int OnInit()
{
   g_strategy=InpStrategy; g_mode=InpTradingMode;
   if(InpRequireDemoAccount&&!SMCIsDemo())
   {
      Print("SMC EA BLOCKED: DEMO account required. Live trading is locked.");
      return INIT_FAILED;
   }
   FetchAndApplyCloudConfig();
   if(InpConfigPollSeconds<5||InpConfigPollSeconds>3600||InpCommandPollSeconds<1||InpCommandPollSeconds>60||InpCommandTimeoutMs<1000||InpCommandTimeoutMs>10000||InpSMCLookback<8||InpSMCLookback>80||InpScanSeconds<1||
      InpMaxSymbolsPerCycle<1||InpMaxSymbolsPerCycle>100)
      return INIT_PARAMETERS_INCORRECT;
   if(g_strategy==STRATEGY_APA && g_mode==SMC_SCALPING)
   {
      Print("Combined EA: APA currently supports Intraday M5/M15 entries only. Select Intraday mode.");
      return INIT_PARAMETERS_INCORRECT;
   }
   if((g_strategy==STRATEGY_APA || g_strategy==STRATEGY_BOTH) && g_mode==SMC_INTRADAY)
   {
      if(!APAInitialize())return INIT_FAILED;
      g_apaInitialized=true;
   }
   else if(g_strategy==STRATEGY_BOTH && g_mode==SMC_SCALPING)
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
         (g_strategy==STRATEGY_APA?"APA":g_strategy==STRATEGY_SMC?"SMC":"BOTH"),
         " mode=",(g_mode==SMC_SCALPING?"SCALPING":"INTRADAY"),
         " states=",ArraySize(g_states),
         ". Scalping uses chart symbol M1/M5; Intraday rotates Market Watch M1/M5/M15/M30/H1.");
   Print("Signal-only integration prototype. No OrderSend/CTrade/position execution is implemented; live trading locked.");
   if(g_strategy==STRATEGY_SMC || g_strategy==STRATEGY_BOTH)SMCScanCycle();
   return INIT_SUCCEEDED;
}
void OnTick()
{
   // Strategy evaluation is centralized on the bounded timer cycle below.
}
void OnTimer()
{
   SharedPollAndRejectCommand();
   if(TimeCurrent()-g_lastConfigPoll>=InpConfigPollSeconds)
   {
      if(FetchAndApplyCloudConfig())
      {
         if(g_apaInitialized){APADeinitialize();g_apaInitialized=false;}
         if((g_strategy==STRATEGY_APA||g_strategy==STRATEGY_BOTH)&&g_mode==SMC_INTRADAY)g_apaInitialized=APAInitialize();
         SMCBuildState();
         g_lastSymbolRefresh=TimeCurrent();
      }
   }
   if(g_strategy==STRATEGY_SMC || g_strategy==STRATEGY_BOTH)SMCScanCycle();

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
