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

No API key is required. The default AI provider is a deterministic mock.

## Architecture

```mermaid
flowchart LR
  UI[React chat UI] -->|POST /api/ask| API[Express API]
  API --> NLU[Analyst interface]
  NLU --> Mock[MockAnalyst]
  NLU -.-> LLM[LlmAnalyst stub]
  Mock --> Spec[Typed QuerySpec]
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
    src/nlu/       NL interpretation (mock + LLM stub)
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

A future real LLM adapter must return the same `QuerySpec` JSON. `parseModelInterpretation` already validates that shape. If the model returns SQL or an off-list spec, the request is rejected.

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
- Natural-language questions, including synonyms and simple filters (segment, year, top-N)
- Dataset selection, allow-listed query construction, and parameterized execution
- Text answers, tables, KPI cards, bar charts, and line charts, with view toggles
- Copy answer, CSV, JSON, and chart image
- “How I answered this” panel: tables, template, row count, filters, SQL preview
- Graceful handling of unsupported questions, raw SQL, validation errors, and a missing database
- Structured `{ success, data/error, meta }` API envelope
- Automated tests for allow-list rejection, example questions, SQL blocking, and UI result views

## Assumptions

- Sample data is synthetic and denominated in INR.
- The mock analyst covers the assignment questions plus a small catalog of related banking analyses. It is not a general LLM.
- “This year” maps to 2026 and “last year” to 2025, matching the seeded window.
- A single local user is enough for the screening exercise; there is no authentication.

## Known limitations

- The mock interpreter is rule-based. Unusual phrasing can fall through to the unsupported path with suggestions.
- The LLM adapter is a stub. Enabling `AI_PROVIDER=llm` currently returns a configuration error.
- Chart image copy depends on the browser Clipboard API and may fail in restricted contexts.
- There is no write path, user accounts, or multi-tenant isolation.
- Query caching is in-memory and per process.

## Productionising

- Replace SQLite with PostgreSQL, keep the same allow-listed query builder, and use a read-only role.
- Implement a real LLM adapter that is constrained to JSON `QuerySpec` output, with schema validation and timeouts.
- Add authn/authz, audit logs of asked questions and compiled template ids, and rate limiting.
- Move secrets to a vault; keep `.env` out of source control.
- Add observability (request ids are already returned), contract tests, and CI for lint/typecheck/test.
- Serve the built frontend from the API or a CDN, and run migrations instead of a local seed script.

## AI development tools

This repository was built with AI assistance via Cursor / Grok Build. The candidate directed the architecture: React + Node + TypeScript, SQLite for a self-contained demo, a mocked-but-swappable analyst, and the safe-query design (NL → typed spec → allow-list → parameterized read-only SQL). The assignment asked for a disclosure of tools used and which decisions were personal; the safe-query boundary and the refusal to execute model-authored SQL are the core design choices.

## Usage walkthrough

1. Run `npm run seed && npm run dev`.
2. Click **Show monthly onboarding applications by customer segment.** Confirm a line chart with Retail, SME, and Corporate series.
3. Ask **Which branches have the highest rejection rate?** Confirm a bar chart ordered by rate.
4. Ask **Compare retail and SME onboarding volumes.** Confirm KPI cards and a comparison sentence.
5. Ask **Show the top five customers by transaction value.** Confirm a five-row table.
6. Toggle Table / Bar / Line / KPI where offered, then use the copy buttons.
7. Ask `SELECT * FROM customers` and confirm the app refuses to run it.
8. Ask an unrelated question and confirm suggestions appear.
