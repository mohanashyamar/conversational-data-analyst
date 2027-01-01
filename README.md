# Conversational Data Analyst

A full-stack app for asking banking questions in natural language and receiving answers from a structured SQLite database. Built for the Manuh Technologies AI Engineer screening assignment.

The four assignment questions work out of the box:

- Show monthly onboarding applications by customer segment.
- Which branches have the highest rejection rate?
- Compare retail and SME onboarding volumes.
- Show the top five customers by transaction value.

## Setup

Requirements: Node.js 20+ and npm.

```bash
npm install
cp .env.example .env   # optional; defaults already work
npm run seed
npm run dev
```

Then open [http://localhost:5173](http://localhost:5173). The API listens on [http://localhost:4000](http://localhost:4000).

| Command             | Purpose                                                  |
| ------------------- | -------------------------------------------------------- |
| `npm install`       | Install workspace dependencies                           |
| `npm run seed`      | Create `backend/data/banking.db` and load sample data    |
| `npm run dev`       | Start backend (`tsx watch`) and frontend (Vite) together |
| `npm test`          | Run backend and frontend tests                           |
| `npm run typecheck` | Typecheck shared, backend, and frontend                  |
| `npm run lint`      | ESLint                                                   |
| `npm run format`    | Prettier                                                 |

No API key is required. The default AI provider is a deterministic mock (`AI_PROVIDER=mock`).

## AI modes

The app has two interpreters behind the same `Analyst` interface. Both must return a typed `QuerySpec`. Neither is allowed to emit SQL that gets executed.

### Mock (default, no key)

`AI_PROVIDER=mock` is the default. The rule-based interpreter maps natural language onto an allow-listed catalog. It understands synonyms and alternate phrasing, for example:

- “rejection rate” and “how many were rejected vs total”
- “top customers” and “biggest clients by spend”
- “retail vs SME” and “compare onboarding volumes by segment”
- month / quarter / year groupings
- date-range, branch, and segment filters
- top-N with a varying N (`top 3`, `top ten`)

If confidence is low, the mock path does not guess. It returns the closest supported questions.

### Grok (optional, needs an xAI API key)

The real model path talks to the **xAI Grok API**. That API is OpenAI-compatible: the adapter posts to `{base URL}/chat/completions`.

1. Create an API key at [console.x.ai](https://console.x.ai).
2. Put these values in `.env`:

```bash
AI_PROVIDER=grok
XAI_API_KEY=xai-...
XAI_BASE_URL=https://api.x.ai/v1
XAI_MODEL=grok-4.7
```

3. Restart the API (`npm run dev`).

`XAI_BASE_URL` defaults to `https://api.x.ai/v1`. `XAI_MODEL` defaults to `grok-4.7` and can be overridden with another Grok model id. `GROK_API_KEY` is accepted as an alias for `XAI_API_KEY`. Mock mode needs none of these.

The adapter sends the question plus the allow-listed schema. Grok must return JSON (`dataset`, `measures`, `dimensions`, `filters`, optional `timeGrain`, `topN`, and `sort`). That JSON is coerced onto the existing `QuerySpec`, validated with the same allow-list as the mock path, and compiled into a parameterized `SELECT` on the read-only database.

Malformed, oversized, SQL-shaped, or off-allow-list model output is rejected. Raw AI SQL is never executed.

To go back to the no-key demo, set `AI_PROVIDER=mock` (or leave it unset).

## Architecture

```mermaid
flowchart LR
  UI[React chat UI] -->|POST /api/ask| API[Express API]
  API --> NLU[Analyst interface]
  NLU --> Mock[MockAnalyst]
  NLU --> Grok[GrokAnalyst]
  Mock --> Spec[Typed QuerySpec]
  Grok --> Spec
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
    src/nlu/       NL interpretation (mock + xAI Grok)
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

The Grok adapter uses that same contract. It prompts the model for `QuerySpec` JSON only. `parseModelInterpretation` validates the payload. If Grok returns SQL, unknown tables/columns/values, or a spec that fails schema checks, the request is rejected and nothing is executed.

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
- Optional xAI Grok mode that still returns only a validated `QuerySpec`
- Dataset selection, allow-listed query construction, and parameterized execution
- Text answers, tables, KPI cards, bar charts, and line charts, with view toggles
- Copy answer, CSV, JSON, and chart image
- “How I answered this” panel: tables, template, row count, filters, SQL preview
- Graceful handling of unsupported questions, raw SQL, validation errors, and a missing database
- Structured `{ success, data/error, meta }` API envelope
- Automated tests for allow-list rejection, example questions, mock phrasing, mocked Grok JSON, SQL blocking, and UI result views

## Assumptions

- Sample data is synthetic and denominated in INR.
- The mock analyst covers the assignment questions plus a catalog of related banking analyses. It is broader than a keyword matcher, and it is still not a general LLM.
- The Grok adapter trusts the model only as a `QuerySpec` planner. The allow-list, not the model, decides what can run.
- “This year” maps to 2026 and “last year” to 2025, matching the seeded window.
- A single local user is enough for the screening exercise; there is no authentication.

## Known limitations

- The mock interpreter is rule-based. Very unusual phrasing can still fall through to the unsupported path, which now suggests the closest supported question.
- Grok mode needs network access to `https://api.x.ai/v1` and a valid `XAI_API_KEY`.
- Chart image copy depends on the browser Clipboard API and may fail in restricted contexts.
- There is no write path, user accounts, or multi-tenant isolation.
- Query caching is in-memory and per process.

## Productionising

- Replace SQLite with PostgreSQL, keep the same allow-listed query builder, and use a read-only role.
- Keep the Grok adapter constrained to JSON `QuerySpec` output; add retries and audit logs of compiled template ids.
- Add authn/authz, audit logs of asked questions and compiled template ids, and rate limiting.
- Move secrets to a vault; keep `.env` out of source control.
- Add observability (request ids are already returned), contract tests, and CI for lint/typecheck/test.
- Serve the built frontend from the API or a CDN, and run migrations instead of a local seed script.

## AI development tools

This repository was built with AI assistance via Cursor / Grok Build (Grok 4.7). The candidate directed the architecture: React + Node + TypeScript, SQLite for a self-contained demo, a mocked-but-swappable analyst, and the safe-query design (NL → typed spec → allow-list → parameterized read-only SQL). Later AI-assisted work added a real xAI Grok adapter and a more robust mock interpreter; both still refuse to execute model-authored SQL. The assignment asked for a disclosure of tools used and which decisions were personal; the safe-query boundary and the refusal to execute model-authored SQL remain the core design choices.

## Usage walkthrough

1. Run `npm run seed && npm run dev`.
2. Click **Show monthly onboarding applications by customer segment.** Confirm a line chart with Retail, SME, and Corporate series.
3. Ask **Which branches have the highest rejection rate?** Confirm a bar chart ordered by rate.
4. Ask **Compare retail and SME onboarding volumes.** Confirm KPI cards and a comparison sentence.
5. Ask **Show the top five customers by transaction value.** Confirm a five-row table.
6. Toggle Table / Bar / Line / KPI where offered, then use the copy buttons.
7. Ask `SELECT * FROM customers` and confirm the app refuses to run it.
8. Ask an unrelated question and confirm suggestions appear.
