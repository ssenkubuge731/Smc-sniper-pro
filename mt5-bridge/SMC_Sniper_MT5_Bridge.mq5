#property strict
#property version   "1.00"
#property description "SMC Sniper Pro MT5 read-only connectivity agent"

input string InpBridgeURL = "https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev/mt5/heartbeat";
input string InpConfigURL = "https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev/mt5/config";
input string InpMarketDataURL = "https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev/mt5/market-data";
input string InpControlURL = "https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev/mt5/control";
input string InpSymbolsURL = "https://smc-sniper-mt5-bridge.henryssenkubuge38.workers.dev/mt5/symbols";
input int InpCandlesToSend = 80;
input string InpBridgeToken = ""; // Enter locally in MT5; never commit a real token.
input int    InpHeartbeatSeconds = 30;
input int    InpRequestTimeoutMs = 8000;
input int    InpRequestsPerCycle = 3;
input int    InpMarketDataTimeoutMs = 3000;

int g_highPriorityPairCursor = 0;
int g_setupPairCursor = 0;
int g_contextPairCursor = 0;
int g_feedSlotCursor = 0;
bool g_lastCommandRunning = false;
bool g_heartbeatUnavailable = false;
bool g_marketDataUnavailable = false;
datetime g_lastUniversePublish = 0;

string JsonEscape(const string value)
{
   string out = value;
   StringReplace(out, "\\", "\\\\");
   StringReplace(out, "\"", "\\\"");
   StringReplace(out, "\r", "");
   StringReplace(out, "\n", " ");
   return out;
}

bool SendHeartbeat()
{
   if(StringLen(InpBridgeToken) < 24)
   {
      Print("SMC bridge token is missing. Enter it locally in the EA inputs.");
      return false;
   }

   string server = AccountInfoString(ACCOUNT_SERVER);
   string company = AccountInfoString(ACCOUNT_COMPANY);
   string payload = "{"
      "\"service\":\"SMC Sniper Pro APA\","
      "\"agentVersion\":\"1.00\","
      "\"terminalConnected\":" + (TerminalInfoInteger(TERMINAL_CONNECTED) ? "true" : "false") + ","
      "\"tradeAllowed\":" + (TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) ? "true" : "false") + ","
      "\"commandRunning\":" + (g_lastCommandRunning ? "true" : "false") + ","
      "\"brokerCompany\":\"" + JsonEscape(company) + "\","
      "\"server\":\"" + JsonEscape(server) + "\","
      "\"accountMode\":\"" + (AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_DEMO?"DEMO":AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_REAL?"REAL":AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_CONTEST?"CONTEST":"UNKNOWN") + "\","
      "\"terminalBuild\":" + IntegerToString((int)TerminalInfoInteger(TERMINAL_BUILD)) +
      "}";

   char data[];
   int count = StringToCharArray(payload, data, 0, WHOLE_ARRAY, CP_UTF8);
   if(count > 0) ArrayResize(data, count - 1);

   char result[];
   string resultHeaders;
   string headers = "Content-Type: application/json\r\n"
                    "Authorization: Bearer " + InpBridgeToken + "\r\n";

   ResetLastError();
   int status = WebRequest("POST", InpBridgeURL, headers,
                           InpRequestTimeoutMs, data, result, resultHeaders);

   if(status == -1)
   {
      g_heartbeatUnavailable = true;
      Print("SMC bridge heartbeat failed. WebRequest error: ", GetLastError(),
            ". Allow the bridge HTTPS origin in MT5 Tools > Options > Expert Advisors.");
      return false;
   }

   string response = CharArrayToString(result, 0, -1, CP_UTF8);
   if(status < 200 || status >= 300)
   {
      g_heartbeatUnavailable = true;
      Print("SMC bridge rejected heartbeat. HTTP ", status, ": ", response);
      return false;
   }

   if(g_heartbeatUnavailable) Print("SMC bridge heartbeat recovered. HTTP ",status);
   g_heartbeatUnavailable = false;
   Print("SMC bridge heartbeat accepted. HTTP ", status);
   return true;
}

string GetJsonString(const string json,const string key)
{
   string quote=CharToString(34);
   string needle=quote+key+quote+":";
   int pos=StringFind(json,needle);
   if(pos<0)return "";
   pos+=StringLen(needle);
   while(pos<StringLen(json)&&StringGetCharacter(json,pos)==' ')pos++;
   if(pos>=StringLen(json)||StringGetCharacter(json,pos)!=34)return "";
   pos++;
   int end=StringFind(json,quote,pos);
   if(end<0)return "";
   return StringSubstr(json,pos,end-pos);
}
bool FetchConfigurationRaw(string &response)
{
   if(StringLen(InpBridgeToken)<24)return false;
   char data[],result[];
   string resultHeaders,headers="Authorization: Bearer "+InpBridgeToken+"\r\n";
   ResetLastError();
   int status=WebRequest("GET",InpConfigURL,headers,InpRequestTimeoutMs,data,result,resultHeaders);
   if(status==-1){Print("SMC bridge config fetch failed. WebRequest error ",GetLastError());return false;}
   response=CharArrayToString(result,0,-1,CP_UTF8);
   if(status<200||status>=300){Print("SMC bridge config returned HTTP ",status);return false;}
   return true;
}
bool FetchConfiguration()
{
   string response;
   if(!FetchConfigurationRaw(response))return false;
   string config=GetJsonObject(response,"configuration");
   if(config==""){Print("SMC bridge config: no saved configuration yet.");return true;}
   string mode=GetJsonString(config,"mode"),strategy=GetJsonString(config,"strategy"),updated=GetJsonString(config,"updatedAt");
   if(mode==""){Print("SMC bridge config response is missing configuration fields.");return false;}
   Print("SMC bridge config received (read-only): mode=",mode,", strategy=",strategy,", updatedAt=",updated,", demoOnly=true, liveLocked=true.");
   return true;
}
string GetJsonObject(const string json,const string key)
{
   string needle=CharToString(34)+key+CharToString(34)+":";
   int pos=StringFind(json,needle);
   if(pos<0)return "";
   pos=StringFind(json,"{",pos);
   if(pos<0)return "";
   int depth=0;
   bool inString=false,escaped=false;
   for(int i=pos;i<StringLen(json);i++)
   {
      ushort ch=StringGetCharacter(json,i);
      if(inString)
      {
         if(escaped)escaped=false;
         else if(ch=='\\\\')escaped=true;
         else if(ch==34)inString=false;
         continue;
      }
      if(ch==34){inString=true;continue;}
      if(ch=='{')depth++;
      else if(ch=='}'){depth--;if(depth==0)return StringSubstr(json,pos,i-pos+1);}
   }
   return "";
}
string GetJsonArray(const string json,const string key)
{
   string needle=CharToString(34)+key+CharToString(34)+":";
   int pos=StringFind(json,needle);if(pos<0)return "";
   pos=StringFind(json,"[",pos);if(pos<0)return "";
   int depth=0;
   bool inString=false,escaped=false;
   for(int i=pos;i<StringLen(json);i++)
   {
      ushort ch=StringGetCharacter(json,i);
      if(inString)
      {
         if(escaped)escaped=false;
         else if(ch=='\\\\')escaped=true;
         else if(ch==34)inString=false;
         continue;
      }
      if(ch==34){inString=true;continue;}
      if(ch=='[')depth++;
      else if(ch==']'){depth--;if(depth==0)return StringSubstr(json,pos,i-pos+1);}
   }
   return "";
}

bool PublishMarketWatchUniverse()
{
   int total=SymbolsTotal(true);
   if(total<1)return false;
   string payload="{\"symbols\":[";
   int added=0;
   for(int i=0;i<total&&added<500;i++)
   {
      string symbol=SymbolName(i,true);
      if(StringLen(symbol)<1)continue;
      if(added>0)payload+=",";
      payload+="\""+JsonEscape(symbol)+"\"";
      added++;
   }
   if(added<1)return false;
   payload+="]}";
   char data[],result[];int n=StringToCharArray(payload,data,0,WHOLE_ARRAY,CP_UTF8);if(n>0)ArrayResize(data,n-1);
   string resultHeaders,headers="Content-Type: application/json\r\nAuthorization: Bearer "+InpBridgeToken+"\r\n";
   ResetLastError();
   int status=WebRequest("POST",InpSymbolsURL,headers,InpRequestTimeoutMs,data,result,resultHeaders);
   if(status<200||status>=300){Print("MT5 Market Watch discovery failed. HTTP ",status," error=",GetLastError());return false;}
   g_lastUniversePublish=TimeCurrent();
   Print("MT5 Market Watch discovery published ",added," symbols to cloud.");
   return true;
}
void ParseStringArray(const string raw,string &items[])
{
   ArrayResize(items,0);int pos=0;
   while(pos<StringLen(raw))
   {
      int q1=StringFind(raw,CharToString(34),pos);if(q1<0)break;
      int q2=StringFind(raw,CharToString(34),q1+1);if(q2<0)break;
      string v=StringSubstr(raw,q1+1,q2-q1-1);
      int n=ArraySize(items);ArrayResize(items,n+1);items[n]=v;pos=q2+1;
   }
}
ENUM_TIMEFRAMES FrameFromText(const string text)
{
   if(text=="1m")return PERIOD_M1;if(text=="5m")return PERIOD_M5;
   if(text=="15m")return PERIOD_M15;if(text=="30m")return PERIOD_M30;
   if(text=="1h")return PERIOD_H1;if(text=="4h")return PERIOD_H4;
   if(text=="1d")return PERIOD_D1;return PERIOD_CURRENT;
}
bool SendMarketData(const string symbol,const string timeframe,const ENUM_TIMEFRAMES tf)
{
   int count=MathMax(30,MathMin(150,InpCandlesToSend));
   MqlRates rates[];ArraySetAsSeries(rates,false);
   int copied=CopyRates(symbol,tf,1,count,rates); // shift 1 excludes the still-forming candle
   if(copied<30){Print("MT5 candle publish: insufficient history ",symbol," ",timeframe," count=",copied);return false;}
   int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   string payload="{"+CharToString(34)+"symbol"+CharToString(34)+":"+CharToString(34)+JsonEscape(symbol)+CharToString(34)+","+CharToString(34)+"timeframe"+CharToString(34)+":"+CharToString(34)+timeframe+CharToString(34)+","+CharToString(34)+"candles"+CharToString(34)+":[";
   for(int i=0;i<copied;i++)
   {
      if(i>0)payload+=",";
      // A completed bar's conservative boundary is the next broker bar open.
      // For the newest completed bar, use the current forming bar open. This
      // avoids assuming fixed 24-hour D1 sessions across weekends/DST.
      datetime closeBoundary=(i+1<copied)?rates[i+1].time:iTime(symbol,tf,0);
      if(closeBoundary<=rates[i].time)
      {
         Print("MT5 candle publish: close boundary unavailable/invalid for ",symbol," ",timeframe,
               " epoch=",rates[i].time," boundary=",closeBoundary);
         return false;
      }
      payload+="{"+CharToString(34)+"epoch"+CharToString(34)+":"+IntegerToString((long)rates[i].time)+","+CharToString(34)+"closeTimestamp"+CharToString(34)+":"+IntegerToString((long)closeBoundary)+","+CharToString(34)+"open"+CharToString(34)+":"+DoubleToString(rates[i].open,digits)+","+CharToString(34)+"high"+CharToString(34)+":"+DoubleToString(rates[i].high,digits)+","+CharToString(34)+"low"+CharToString(34)+":"+DoubleToString(rates[i].low,digits)+","+CharToString(34)+"close"+CharToString(34)+":"+DoubleToString(rates[i].close,digits)+"}";
   }
   payload+="]}";
   char data[],result[];int n=StringToCharArray(payload,data,0,WHOLE_ARRAY,CP_UTF8);if(n>0)ArrayResize(data,n-1);
   string resultHeaders,headers="Content-Type: application/json\r\nAuthorization: Bearer "+InpBridgeToken+"\r\n";
   ResetLastError();int status=WebRequest("POST",InpMarketDataURL,headers,InpMarketDataTimeoutMs,data,result,resultHeaders);
   if(status==-1){g_marketDataUnavailable=true;Print("MT5 candle publish failed ",symbol," ",timeframe," err=",GetLastError());return false;}
   if(status<200||status>=300){g_marketDataUnavailable=true;Print("MT5 candle publish HTTP ",status," ",CharArrayToString(result,0,-1,CP_UTF8));return false;}
   if(g_marketDataUnavailable) Print("MT5 market-data publishing recovered for ",symbol," ",timeframe);
   g_marketDataUnavailable=false;
   return true;
}
bool GetJsonBoolean(const string json,const string key)
{
   string needle=CharToString(34)+key+CharToString(34)+":";
   int pos=StringFind(json,needle);if(pos<0)return false;
   pos+=StringLen(needle);
   while(pos<StringLen(json)&&StringGetCharacter(json,pos)==' ')pos++;
   return StringSubstr(json,pos,4)=="true";
}
void PollWebsiteControl()
{
   if(StringLen(InpBridgeToken)<24)return;
   char data[],result[];string resultHeaders;
   string headers="Authorization: Bearer "+InpBridgeToken+"\r\n";
   ResetLastError();
   int status=WebRequest("GET",InpControlURL,headers,InpRequestTimeoutMs,data,result,resultHeaders);
   if(status==-1){Print("Website control poll failed. WebRequest error ",GetLastError());return;}
   if(status<200||status>=300){Print("Website control poll HTTP ",status);return;}
   string response=CharArrayToString(result,0,-1,CP_UTF8);
   bool requested=GetJsonBoolean(response,"running");
   if(requested&&!g_lastCommandRunning)
      Print("WEBSITE START received: demo-only monitoring/analysis is enabled. ORDER EXECUTION IS NOT IMPLEMENTED.");
   if(!requested&&g_lastCommandRunning)
      Print("WEBSITE STOP received: new analysis/entries are paused. Existing broker positions are not changed.");
   g_lastCommandRunning=requested;
}

int FeedPriorityClass(const string frame)
{
   if(frame=="1m"||frame=="5m")return 2; // fast entry triggers
   if(frame=="15m"||frame=="30m")return 1; // setup frames
   return 0; // higher-timeframe context
}
int FindNextFeedPair(const int symbolCount,string &frames[],const int frameCount,const int priorityClass,bool &selected[])
{
   int totalPairs=symbolCount*frameCount;
   if(totalPairs<1)return -1;
   int start=priorityClass==2?g_highPriorityPairCursor:(priorityClass==1?g_setupPairCursor:g_contextPairCursor);
   start=((start%totalPairs)+totalPairs)%totalPairs;
   for(int offset=0;offset<totalPairs;offset++)
   {
      int pair=(start+offset)%totalPairs;
      if(selected[pair]||FeedPriorityClass(frames[pair%frameCount])!=priorityClass)continue;
      selected[pair]=true;
      if(priorityClass==2)g_highPriorityPairCursor=(pair+1)%totalPairs;
      else if(priorityClass==1)g_setupPairCursor=(pair+1)%totalPairs;
      else g_contextPairCursor=(pair+1)%totalPairs;
      return pair;
   }
   return -1;
}
void PublishConfiguredMarketData()
{
   string response;if(!FetchConfigurationRaw(response))return;
   string config=GetJsonObject(response,"configuration");
   if(config==""){Print("MT5 feed: Worker has no saved configuration yet.");return;}
   string symbolsRaw=GetJsonArray(config,"symbols"),framesRaw=GetJsonArray(config,"timeframes");
   string symbols[],frames[];ParseStringArray(symbolsRaw,symbols);ParseStringArray(framesRaw,frames);
   bool autoDiscover=GetJsonBoolean(config,"autoDiscoverSymbols");
   if(autoDiscover)
   {
      if(g_lastUniversePublish==0||TimeCurrent()-g_lastUniversePublish>=60)PublishMarketWatchUniverse();
      int total=SymbolsTotal(true),count=0;ArrayResize(symbols,0);
      for(int i=0;i<total&&count<500;i++)
      {
         string symbol=SymbolName(i,true);if(StringLen(symbol)<1)continue;
         ArrayResize(symbols,count+1);symbols[count]=symbol;count++;
      }
   }
   int symbolCount=ArraySize(symbols),frameCount=ArraySize(frames);
   if(symbolCount==0||frameCount==0)return;

   // Weighted rotation: two fast-trigger slots, one setup slot, one context slot.
   // Separate cursors keep every priority class moving without starving context feeds.
   int totalPairs=symbolCount*frameCount;
   int batch=MathMax(1,MathMin(InpRequestsPerCycle,totalPairs));
   bool selected[];ArrayResize(selected,totalPairs);ArrayInitialize(selected,false);
   int attempted=0,accepted=0;
   for(int slot=0;slot<batch;slot++)
   {
      int scheduleSlot=g_feedSlotCursor%4;
      g_feedSlotCursor++;
      int priorityClass=(scheduleSlot==0||scheduleSlot==1)?2:(scheduleSlot==2?1:0);
      int pair=FindNextFeedPair(symbolCount,frames,frameCount,priorityClass,selected);
      if(pair<0)pair=FindNextFeedPair(symbolCount,frames,frameCount,priorityClass==2?1:(priorityClass==1?0:2),selected);
      if(pair<0)pair=FindNextFeedPair(symbolCount,frames,frameCount,priorityClass==2?0:2,selected);
      if(pair<0)break;
      int symbolIndex=pair/frameCount;
      int frameIndex=pair%frameCount;
      string symbol=symbols[symbolIndex],frame=frames[frameIndex];
      ENUM_TIMEFRAMES tf=FrameFromText(frame);
      attempted++;
      if(tf==PERIOD_CURRENT)
      {
         Print("MT5 unsupported configured timeframe: ",frame);
         continue;
      }
      if(!SymbolSelect(symbol,true))
      {
         Print("MT5 symbol not available: ",symbol);
         continue;
      }
      if(SendMarketData(symbol,frame,tf))accepted++;
   }
   Print("MT5 prioritised read-only feed: attempted ",attempted," pair(s), accepted ",accepted,
         " of ",totalPairs,"; weighted rotation prioritises M1/M5, then M15/M30, while refreshing context frames.");
}
int OnInit()
{
   if(InpHeartbeatSeconds < 10 || InpRequestsPerCycle < 1 || InpRequestsPerCycle > 10 || InpMarketDataTimeoutMs < 1000 || InpMarketDataTimeoutMs > 10000)
   {
      Print("Heartbeat interval must be at least 10 seconds, market-data requests per cycle 1–10, and market-data timeout 1000–10000 ms.");
      return INIT_PARAMETERS_INCORRECT;
   }

   EventSetTimer(InpHeartbeatSeconds);
   Print("SMC Sniper Pro MT5 agent started in READ-ONLY mode. No order functions are included.");
   SendHeartbeat();
   FetchConfiguration();
   PollWebsiteControl();
   // Keep read-only market data available even before the website starts analysis.
   if(TerminalInfoInteger(TERMINAL_CONNECTED)) PublishConfiguredMarketData();
   return INIT_SUCCEEDED;
}

void OnTimer()
{
   PollWebsiteControl();
   SendHeartbeat(); // reports the polled website command state for acknowledgement
   // STOP pauses analysis/entries, not the read-only broker market-data feed.
   if(TerminalInfoInteger(TERMINAL_CONNECTED)) PublishConfiguredMarketData();
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   Print("SMC Sniper Pro MT5 agent stopped.");
}

// SAFETY: No OrderSend, CTrade, position-open, position-close,
// or pending-order functions exist in this first-phase agent.
