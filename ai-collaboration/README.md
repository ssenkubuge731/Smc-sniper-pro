# SMC Sniper Pro AI Collaboration (review only)

Separate Node.js API for independent GPT and Gemini reviews and a GPT comparison summary.

## Safety

- DEMO ONLY. No broker connectivity, order execution, or live trading.
- This service does not deploy, merge, or modify the SMC Sniper Pro application.
- API keys are read only from server-side environment variables.
- The collaboration endpoint requires an `APP_ACCESS_TOKEN`.
- Requests are stateless; OpenAI requests set `store: false`.

## Runtime

- Node.js 20+
- Start command: `npm start`
- Health check: `/api/health`
- Review endpoint: `POST /api/collaborate`

## Environment variables

Set these as private Render environment variables. Never commit actual values.

- `OPENAI_API_KEY` — OpenAI API key
- `GEMINI_API_KEY` — Gemini API key
- `APP_ACCESS_TOKEN` — long random secret used by the caller
- `OPENAI_MODEL` — optional; defaults to `gpt-6.2-astra`
- `GEMINI_MODEL` — optional; defaults to `gemini-3.8-flash`

## Request

Send JSON with a `task` string and optional `context` string. Authenticate with
`Authorization: Bearer <APP_ACCESS_TOKEN>`.

The service asks GPT and Gemini independently in parallel. If both succeed,
GPT produces a comparison highlighting agreements, disagreements, and risks.
A failed provider is reported separately; no result is described as tested
unless evidence was supplied.

This is a review prototype, not a trading signal service.
