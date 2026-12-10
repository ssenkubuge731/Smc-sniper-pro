import http from "node:http";

const PORT = Number(process.env.PORT || 10000);
const HOST = "0.0.0.0";
const MAX_BODY_BYTES = 40_000;
const MAX_TEXT_CHARS = 30_000;

const send = (res, status, data) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(JSON.stringify(data));
};

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
      const error = new Error("Request body too large");
      error.status = 413;
      throw error;
    }
  }
  try { return JSON.parse(raw || "{}"); }
  catch {
    const error = new Error("Invalid JSON body");
    error.status = 400;
    throw error;
  }
}

async function callOpenAI(instructions, input) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY is not configured");
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "authorization": `Bearer ${key}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-6.2-astra",
      instructions,
      input,
      store: false
    }),
    signal: AbortSignal.timeout(90_000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`OpenAI API ${response.status}: ${data.error?.message || "request failed"}`);
  }
  const text = data.output_text || (data.output || [])
    .flatMap(item => item.content || [])
    .filter(item => item.type === "output_text")
    .map(item => item.text)
    .join("\n");
  if (!text) throw new Error("OpenAI returned no text");
  return text;
}

async function callGemini(prompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not configured");
  const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "x-goog-api-key": key,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 4096 }
    }),
    signal: AbortSignal.timeout(90_000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Gemini API ${response.status}: ${data.error?.message || "request failed"}`);
  }
  const text = (data.candidates?.[0]?.content?.parts || [])
    .map(part => part.text || "")
    .join("\n").trim();
  if (!text) throw new Error("Gemini returned no text");
  return text;
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/api/health") {
    return send(res, 200, {
      service: "SMC Sniper Pro AI Collaboration",
      status: "ok",
      demoOnly: true,
      brokerOrders: false,
      liveTrading: false,
      keysConfigured: {
        openai: Boolean(process.env.OPENAI_API_KEY),
        gemini: Boolean(process.env.GEMINI_API_KEY),
        appAccessToken: Boolean(process.env.APP_ACCESS_TOKEN)
      }
    });
  }

  if (req.method !== "POST" || req.url !== "/api/collaborate") {
    return send(res, 404, { error: "Not found" });
  }

  const expected = process.env.APP_ACCESS_TOKEN;
  if (!expected) return send(res, 503, { error: "APP_ACCESS_TOKEN is not configured" });
  const supplied = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!supplied || supplied !== expected) return send(res, 401, { error: "Unauthorized" });

  try {
    const body = await readJson(req);
    const task = typeof body.task === "string" ? body.task.trim() : "";
    const context = typeof body.context === "string" ? body.context.trim() : "";
    if (!task) return send(res, 400, { error: "task is required" });
    if (task.length > MAX_TEXT_CHARS || context.length > MAX_TEXT_CHARS) {
      return send(res, 413, { error: "task/context exceeds the 30,000 character limit" });
    }

    const shared = [
      "You are an independent reviewer for SMC Sniper Pro, a DEMO-ONLY trading research project.",
      "Do not propose or execute broker orders. Live trading is permanently out of scope.",
      "Do not claim tests were run unless evidence is provided. Separate facts, assumptions, risks, and recommendations.",
      "Review the request critically and identify missing evidence."
    ].join("\n");
    const gptInstructions = shared + "\nYou are the lead analyst. Produce a clear technical assessment with acceptance criteria.";
    const geminiPrompt = shared + "\nYou are an independent skeptical reviewer. Do not assume the lead analyst is correct. Find flaws, edge cases, and alternative interpretations.\n\nTASK:\n" + task + (context ? "\n\nCONTEXT:\n" + context : "");

    const settled = await Promise.allSettled([
      callOpenAI(gptInstructions, "TASK:\n" + task + (context ? "\n\nCONTEXT:\n" + context : "")),
      callGemini(geminiPrompt)
    ]);
    const gpt = settled[0].status === "fulfilled" ? settled[0].value : null;
    const gemini = settled[1].status === "fulfilled" ? settled[1].value : null;
    const errors = {
      openai: settled[0].status === "rejected" ? settled[0].reason.message : null,
      gemini: settled[1].status === "rejected" ? settled[1].reason.message : null
    };
    if (!gpt && !gemini) return send(res, 502, { error: "Both model calls failed", details: errors });

    let synthesis = null;
    if (gpt && gemini) {
      try {
        synthesis = await callOpenAI(
          "Compare two independent technical reviews. Identify agreement, disagreement, overlooked risks, and a cautious next step. Do not invent evidence. Demo only; no broker orders or live trading.",
          "TASK:\n" + task + "\n\nGPT REVIEW:\n" + gpt + "\n\nGEMINI REVIEW:\n" + gemini
        );
      } catch (error) {
        errors.synthesis = error.message;
      }
    }

    return send(res, 200, {
      status: "completed",
      demoOnly: true,
      brokerOrders: false,
      liveTrading: false,
      reviews: { gpt, gemini },
      synthesis,
      errors
    });
  } catch (error) {
    return send(res, error.status || 502, { error: error.message || "Request failed" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`AI collaboration service listening on ${HOST}:${PORT}`);
});
