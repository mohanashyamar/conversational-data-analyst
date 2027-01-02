# Conversational Data Analyst

## Quick start (Docker)

```bash
docker compose up --build
```

Open [http://localhost:8080](http://localhost:8080). The API is on [http://localhost:4000](http://localhost:4000). This works with no API key: the default provider is the mock analyst, and the SQLite database is seeded automatically on first start.

To enable a live LLM, pass the provider chain and keys through the environment, for example `AI_PROVIDERS=groq,gemini,openrouter LLM_API_KEY=... GEMINI_API_KEY=... OPENROUTER_API_KEY=... docker compose up --build`.

A full-stack app for asking banking questions in natural language and receiving answers from a structured SQLite database. Built for the Manuh Technologies AI Engineer screening assignment.

The four assignment questions work out of the box:

- Show monthly onboarding applications by customer segment.
- Which branches have the highest rejection rate?
- Compare retail and SME onboarding volumes.
- Show the top five customers by transaction value.

## Setup

The npm path below is the local development quickstart. Docker users can skip it and use the command at the top of this file.

Requirements: Node.js 20+ and npm.

```bash
npm install
cp .env.example .env   # optional; defaults already work
npm run seed
npm run dev
```

Then open [http://localhost:5173](http://localhost:5173). The API listens on [http://localhost:4000](http://localhost:4000).

| Command               | Purpose                                                  |
| --------------------- | -------------------------------------------------------- |
| `npm install`         | Install workspace dependencies                           |
| `npm run seed`        | Create `backend/data/banking.db` and load sample data    |
| `npm run dev`         | Start backend (`tsx watch`) and frontend (Vite) together |
| `npm test`            | Run backend and frontend tests                           |
| `npm run typecheck`   | Typecheck shared, backend, and frontend                  |
| `npm run eval:strict` | Offline strict eval with a failing LLM and a stub LLM    |
| `npm run lint`        | ESLint                                                   |
| `npm run format`      | Prettier                                                 |

No API key is required. The default AI provider is a deterministic mock (`AI_PROVIDER=mock`).

## AI modes

The app has a mock interpreter plus live providers behind the same `Analyst` interface: Groq, Gemini, OpenRouter, xAI Grok, and a generic OpenAI-compatible host. Every path must return a typed `QuerySpec`. None of them is allowed to emit SQL that gets executed.

### Mock (default, no key)

`AI_PROVIDER=mock` is the default. The rule-based interpreter maps natural language onto an allow-listed catalog. It understands synonyms and alternate phrasing, for example:

- “rejection rate” and “how many were rejected vs total”
- “top customers” and “biggest clients by spend”
- “retail vs SME” and “compare onboarding volumes by segment”
- month / quarter / year groupings
- date-range, branch, and segment filters
- top-N with a varying N (`top 3`, `top ten`)
- common typos such as “ofices” and “rejecton”
- record lists such as “give me the customer list”, “show all customers”, and “list branches”

If a question is ambiguous, the analyst does not guess. It returns a `clarify` result with two or three concrete “Did you mean?” questions. If a question is under-specified but clearly one analysis, it still answers and states the defaults it used, such as grouping by branch, using all dates in 2025–2026, or taking the top 5. Greetings, thanks, and empty questions get a short description of what the dataset can answer. Unknown branches, a top-N outside 1–20, and years outside 2025–2026 are refused with a short explanation instead of being answered as a different question. Raw SQL is still rejected before any query runs.

## Unclear questions

The mock analyst and the LLM adapters share the same interpretation kinds: `query`, `clarify`, `chat`, `unsupported`, and `unsafe`.

- **Disambiguation.** When the top analyses score close together, or the best score is only moderate, the API returns `status: "clarify"` and candidate questions. The chat UI shows those candidates as buttons. Clicking one submits that concrete question. No query runs until the question maps to one allow-listed spec.
- **Stated assumptions.** An under-specified question such as “show rejections” is answered with the default grouping and date window, and the answer lists those assumptions. Follow-up chips can switch the grouping or limit the dates.
- **Typos and synonyms.** Normalization corrects near-miss spellings and expands common banking synonyms before matching. The result is still a typed `QuerySpec`.
- **Out of scope.** Questions the dataset cannot answer get guidance and suggestion chips. SQL-shaped input still takes the unsafe path and is never executed.

Real providers share one code path: base URL + model + API key → chat completions → strict JSON `QuerySpec` (never SQL) → allow-list validation → parameterized read-only `SELECT`. JSON parsing strips code fences, extracts the first balanced object, and validates before use.

If a real provider is selected without a key, or the configured model is rejected by the host, the API logs a warning and falls back to the mock interpreter instead of crashing.

## Live Gen AI mode

Set `AI_PROVIDERS` to an ordered chain. The API uses the first provider that has a key, then falls back on timeout, HTTP 429, HTTP 5xx, or invalid model output. If every live provider fails, the mock analyst answers. The response includes `provider` / `providerLabel`, and the chat UI shows a quiet “Answered with …” line.

```bash
AI_PROVIDERS=groq,gemini,openrouter
LLM_API_KEY=<groq key>
GEMINI_API_KEY=<gemini key>
OPENROUTER_API_KEY=<openrouter key>
```

`AI_PROVIDER=grok` and `AI_PROVIDER=openai-compatible` still work as single-provider shortcuts.

### Free Groq option (`AI_PROVIDER=openai-compatible` or `AI_PROVIDERS=groq`)

Groq has a free tier and does not require a credit card. Create a key at [console.groq.com](https://console.groq.com). The API is OpenAI-compatible at `https://api.groq.com/openai/v1`.

`llama-3.3-70b-versatile` was deprecated for Groq free and developer tiers on 16 August 2026. The current free-tier replacement is `openai/gpt-oss-120b`. Override `LLM_MODEL` if your key can call a different model.

1. Create a free key at [console.groq.com](https://console.groq.com).
2. Put these values in `.env`:

```bash
AI_PROVIDER=openai-compatible
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_MODEL=openai/gpt-oss-120b
LLM_API_KEY=<free groq key>
```

3. Restart the API (`npm run dev`).

`GROQ_API_KEY` is accepted as an alias for `LLM_API_KEY`. The same `openai-compatible` mode works with any other host that implements `POST {LLM_BASE_URL}/chat/completions`.

### Gemini (optional, free-tier Flash)

1. Create a key at [Google AI Studio](https://aistudio.google.com/apikey).
2. Put these values in `.env`:

```bash
AI_PROVIDERS=gemini
GEMINI_API_KEY=<gemini key>
GEMINI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
GEMINI_MODEL=gemini-3.8-flash
```

The OpenAI-compatible Gemini base URL is the documented `https://generativelanguage.googleapis.com/v1beta/openai/` endpoint. `gemini-3.8-flash` is the current free-tier Flash model and can be overridden with `GEMINI_MODEL`.

### OpenRouter (optional, free router)

1. Create a key at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys).
2. Put these values in `.env`:

```bash
AI_PROVIDERS=openrouter
OPENROUTER_API_KEY=<openrouter key>
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
OPENROUTER_MODEL=google/gemma-4-31b-it:free
OPENROUTER_FALLBACK_MODELS=openrouter/free,z-ai/glm-5.3:free,nvidia/nemotron-3-ultra-550b-a55b:free
```

The default OpenRouter model is the non-reasoning free Gemma 4 31B instruct model `google/gemma-4-31b-it:free`. Override it with `OPENROUTER_MODEL`. If that model is unavailable, the adapter also sends `OPENROUTER_FALLBACK_MODELS`. Requests include OpenRouter’s `HTTP-Referer`, `X-Title`, and `X-OpenRouter-Title` headers, use a 4096-token completion budget, and read planner JSON from `reasoning` when a model leaves `content` null.

### Grok (optional, needs an xAI API key)

1. Create an API key at [console.x.ai](https://console.x.ai).
2. Put these values in `.env`:

```bash
AI_PROVIDER=grok
XAI_API_KEY=xai-...
XAI_BASE_URL=https://api.x.ai/v1
XAI_MODEL=grok-4.7
```

3. Restart the API (`npm run dev`).

`XAI_BASE_URL` defaults to `https://api.x.ai/v1`. `XAI_MODEL` defaults to `grok-4.7` and can be overridden. `GROK_API_KEY` is accepted as an alias for `XAI_API_KEY`.

## Prompt design

Live providers share one planner prompt in `backend/src/nlu/prompts.ts`. The prompt states the role, the allow-listed datasets, metrics, dimensions, list columns, and date window; shows the JSON spec with examples; and tells the model to use only allowed fields, never invent numbers, pick a sensible default when a question is under-specified, and ask one clarifying question only when two analyses are genuinely plausible. It also covers chart choice, follow-ups from conversation history, greetings, off-topic questions, record lists, rate questions, and refusal of SQL, writes, and prompt injection.

The adapter sends the question plus that prompt. The model must return JSON (`kind`, `spec` with `dataset`, `measures`, `dimensions`, `filters`, optional list `columns`, `timeGrain`, `topN`, and `sort`). That JSON is coerced onto the existing `QuerySpec`, validated with the same allow-list as the mock path, and compiled into a parameterized `SELECT` on the read-only database. If validation fails, the adapter retries once with the detailed validation error. Narrative numbers still come from the executed rows, not from the model. Provider timeouts default to 15 seconds, Groq 429 responses retry with backoff, and a failed live chain only uses the mock analyst when that mock match is high-confidence.

Malformed, oversized, SQL-shaped, or off-allow-list model output is rejected. Raw AI SQL is never executed.

To go back to the no-key demo, set `AI_PROVIDER=mock` (or leave it unset).

## Architecture

```mermaid
flowchart LR
  UI[React chat UI] -->|POST /api/ask| API[Express API]
  API --> NLU[Analyst interface]
  NLU --> Mock[MockAnalyst]
  NLU --> LLM[OpenAI-compatible adapter]
  Mock --> Spec[Typed QuerySpec]
  LLM --> Spec
  Spec --> Guard[Allow-list + zod]
  Guard --> Builder[Parameterized SQL builder]
  Builder --> DB[(SQLite read-only)]
  DB --> Presenter[Text / table / KPI / charts]
  Presenter --> UI
```

```
conversational-data-analyst/
  shared/          Shared TypeScript contracts
  backend/
    src/nlu/       NL interpretation (mock + Grok + OpenAI-compatible)
    src/query/     Spec validation, SQL builder, executor, cache
    src/security/  Table/column/value allow-lists
    src/db/        Schema, seed, read-only connection
    src/api/       Routes, validation, error envelope
  frontend/        React chat UI, charts, copy controls
```

Request flow:

1. The UI sends a natural-language question.
2. Zod validates length and shape.
3. The analyst maps the question to a **typed query spec**, never to SQL.
4. The spec is checked against allow-listed datasets, dimensions, measures, filters, and values.
5. The builder emits a `SELECT` with `?` placeholders.
6. SQLite runs on a **read-only** connection.
7. The presenter chooses text, table, KPI cards, bar chart, and/or line chart.

## Safe-query security model

This is a deliberate control, not an accident of the mock.

- The model / mock **never** produces SQL that is executed.
- Natural language is mapped to a bounded `QuerySpec` (dataset, dimensions, measures, filters, order, limit).
- Every identifier is looked up in an allow-list. Unknown tables, columns, measures, or filter values are rejected.
- User-controlled values are bound as parameters. Branch names and segments are never concatenated into SQL.
- The runtime connection is opened with `readonly: true` and `PRAGMA query_only = ON`.
- A final `assertSelectOnly` check rejects non-SELECT text, comments, and write keywords.
- Raw SQL typed into the chat (`SELECT * FROM customers`, `DROP TABLE …`) is classified as unsafe and is not executed.
- Request bodies are size-limited; CORS is restricted to the configured origin.

The Grok and OpenAI-compatible adapters use that same contract. They prompt the model for `QuerySpec` JSON only. `parseModelInterpretation` validates the payload. If the model returns SQL, unknown tables/columns/values, or a spec that fails schema checks, the request is rejected and nothing is executed.

## Data

`npm run seed` builds four related tables:

| Table                     | Role                                                    |
| ------------------------- | ------------------------------------------------------- |
| `branches`                | 10 branches across Indian cities                        |
| `customers`               | Retail / SME / Corporate customers linked to a branch   |
| `onboarding_applications` | 24 months of approved / rejected / pending applications |
| `transactions`            | Customer transactions with amount, channel, and date    |

Indexes cover the common filters and groupings (segment, branch, status, month/date, customer).

Rejection rate is `rejected / (approved + rejected)` so pending files do not dilute the ratio.

## Completed functionality

- Chat-style UI with suggested questions, session history, light/dark mode, and loading states
- Natural-language questions, including synonyms, date ranges, time grains, and filters (segment, branch, year, top-N)
- Optional xAI Grok and free Groq / OpenAI-compatible modes that still return only a validated `QuerySpec`
- Dataset selection, allow-listed query construction, parameterized execution, and limited record lists with total counts
- Ordered live provider chain with automatic fallback and a visible provider label
- Text answers, tables, KPI cards, bar charts, and line charts, with view toggles
- Copy answer, CSV, JSON, and chart image
- “How I answered this” panel: tables, template, row count, filters, SQL preview
- Disambiguation chips for ambiguous questions, stated assumptions for under-specified questions, and graceful handling of unsupported questions, raw SQL, validation errors, and a missing database
- Structured `{ success, data/error, meta }` API envelope
- Automated tests for allow-list rejection, example questions, mock phrasing, mocked Grok and OpenAI-compatible HTTP, SQL blocking, and UI result views

## Assumptions

- Sample data is synthetic and denominated in INR.
- The mock analyst covers the assignment questions plus a catalog of related banking analyses. It is broader than a keyword matcher, and it is still not a general LLM.
- Real LLM adapters trust the model only as a `QuerySpec` planner. The allow-list, not the model, decides what can run.
- “This year” maps to 2026 and “last year” to 2025, matching the seeded window.
- A single local user is enough for the screening exercise; there is no authentication.

## Known limitations

- The mock interpreter is rule-based. Very unusual phrasing can still fall through to clarification or the unsupported path, which suggests concrete supported questions instead of guessing.
- Clarification candidates are ready-to-run questions, not a second query planner. The chosen question still has to pass the same allow-list and read-only execution path.
- Grok mode needs network access to `https://api.x.ai/v1` and a valid `XAI_API_KEY`.
- Groq / OpenAI-compatible mode needs network access to the configured base URL and a valid `LLM_API_KEY`.
- Chart image copy depends on the browser Clipboard API and may fail in restricted contexts.
- There is no write path, user accounts, or multi-tenant isolation.
- Query caching is in-memory and per process.

## Productionising

- Replace SQLite with PostgreSQL, keep the same allow-listed query builder, and use a read-only role.
- Keep the real LLM adapters constrained to JSON `QuerySpec` output; add retries and audit logs of compiled template ids.
- Add authn/authz, audit logs of asked questions and compiled template ids, and rate limiting.
- Move secrets to a vault; keep `.env` out of source control.
- Add observability (request ids are already returned), contract tests, and CI for lint/typecheck/test.
- Serve the built frontend from the API or a CDN, and run migrations instead of a local seed script.

## Voice and conversation

Asha can greet you, say thanks, and explain what this app can answer. Pure conversation stays inside the banking dataset and never invents figures. A greeting mixed with a data question, such as “hi, how many customers?”, still runs the query.

The app answers in English only. The composer has a microphone button when the browser supports the Web Speech API. Speech recognition and read-aloud use English (India). You can edit the transcript or turn on auto-send. Read aloud speaks only the answer summary. If speech is unavailable, the mic stays disabled and typing still works. A question that is clearly in another language or script is not answered; the app asks for the question in English and gives two examples.

## Free AI services

Live planning rotates across configured OpenAI-compatible services. A service is used only when its key is present. `npm run qualify` checks a 12-question golden set and writes `backend/data/qualified-models.json`. With `QUALIFIED_ONLY=true`, only qualified models rotate after that file exists.

| Service               | Key                                | Where to get it                       | Limits used by the rotator                                                                       |
| --------------------- | ---------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Groq                  | `GROQ_API_KEY` or `LLM_API_KEY`    | https://console.groq.com              | Per-model; `openai/gpt-oss-120b` is treated as 100 requests/day on the free cap observed in eval |
| OpenRouter            | `OPENROUTER_API_KEY`               | https://openrouter.ai/settings/keys   | Free models, about 20 RPM / 50 RPD                                                               |
| Cerebras              | `CEREBRAS_API_KEY`                 | https://cloud.cerebras.ai             | About 5 RPM                                                                                      |
| Gemini                | `GEMINI_API_KEY`                   | https://aistudio.google.com/apikey    | About 10 RPM / 250 RPD                                                                           |
| Mistral               | `MISTRAL_API_KEY`                  | https://console.mistral.ai            | Conservative 10 RPM / 100 RPD                                                                    |
| GitHub Models         | `GITHUB_MODELS_TOKEN`              | https://github.com/marketplace/models | About 10 RPM / 50 RPD                                                                            |
| Cloudflare Workers AI | `CF_ACCOUNT_ID` and `CF_API_TOKEN` | https://dash.cloudflare.com           | About 20 RPM / 200 RPD                                                                           |
| NVIDIA NIM            | `NVIDIA_API_KEY`                   | https://build.nvidia.com              | About 20 RPM / 200 RPD                                                                           |
| SambaNova             | `SAMBANOVA_API_KEY`                | https://cloud.sambanova.ai            | 20 RPM / 20 RPD                                                                                  |
| xAI                   | `XAI_API_KEY`                      | https://console.x.ai                  | Conservative 10 RPM / 100 RPD                                                                    |

`GET /api/health/providers` lists each model with enabled, qualified, remaining quota, cooldown, and last error. No secrets are returned.

## Live evaluation

`npm run eval` is opt-in and is not run in CI. Set `RUN_LIVE_EVAL=1` plus the provider keys, then run `npm run eval`. The held-out questions and reference SQL live in `backend/src/eval/questions.ts`. This README does not publish an accuracy number until that live run has actually been executed with keys.

## Deployment

The root `Dockerfile` builds the frontend and backend into one image, serves both on port 8080, and runs as a non-root user. `deploy/docker-compose.prod.yml` adds a restart policy. See `deploy/AWS_EC2_CLOUDFLARE.md` for an EC2 plus Cloudflare Tunnel deployment.

## AI development tools

This repository was built with AI assistance via Cursor / Grok Build (Grok 4.7). The candidate directed the architecture: React + Node + TypeScript, SQLite for a self-contained demo, a mocked-but-swappable analyst, and the safe-query design (NL → typed spec → allow-list → parameterized read-only SQL). Later AI-assisted work added real Grok and OpenAI-compatible adapters plus a more robust mock interpreter; every path still refuses to execute model-authored SQL. The assignment asked for a disclosure of tools used and which decisions were personal; the safe-query boundary and the refusal to execute model-authored SQL remain the core design choices.

## Usage walkthrough

1. Run `npm run seed && npm run dev`.
2. Click **Show monthly onboarding applications by customer segment.** Confirm a line chart with Retail, SME, and Corporate series.
3. Ask **Which branches have the highest rejection rate?** Confirm a bar chart ordered by rate.
4. Ask **Compare retail and SME onboarding volumes.** Confirm KPI cards and a comparison sentence.
5. Ask **Show the top five customers by transaction value.** Confirm a five-row table.
6. Ask **give me the customer list.** Confirm a 50-row table and a total customer count.
7. Toggle Table / Bar / Line / KPI where offered, then use the copy buttons.
8. Ask `SELECT * FROM customers` and confirm the app refuses to run it.
9. Ask an unrelated question and confirm suggestions appear.
