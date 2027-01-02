# Customer 360 Engine

**Six messy systems. One trusted customer. And an AI agent that only answers through what the business has defined.**

An open-source, end-to-end customer data and AI system you can run in one command and host for free. It takes raw extracts from six fictional source systems through data contracts, quality monitoring, probabilistic identity resolution and golden profiles, then grounds an agent in a versioned, governed ontology whose quality is measured with evals.

Everything runs on synthetic data for **Kestrel Outdoor B.V.**, a fictional outdoor retailer in the Netherlands, Belgium and Germany (prices in euro). No real person is represented.

| | |
|---|---|
| Raw source rows | ~64,000 across 8 tables, with 2,400 planted defects |
| Identity records → golden profiles | 5,058 → 1,614 (1,500 real people in the answer key) |
| Matching quality | F1 96.7%, precision 99.7%, unsupervised, on Dutch, Flemish and German names |
| Warehouse | One DuckDB file: raw, staging, core, marts and masked role views (33 tables, 30 views) |
| Agent eval score | 44% → 83% → 99% as the ontology matures (same agent, same data, 103 golden questions) |
| Full rebuild | about 3 seconds, including the DuckDB file |

## What's inside

| Page | What it shows |
|---|---|
| **Cover** | One screen for visitors, with three short routes into the app |
| **Today** | Where the goal stands, what needs a decision, what was unusual last week and what was learned |
| **The story** (About this project) | The eight business questions and the business case, computed from the pipeline: wasted mail, overstated email reach, consent conflicts, hidden value |
| **Sources** | Six systems with real-world export quirks, their data contracts, raw sample rows (PII masked by role) and survivorship rules |
| **Data models** (Definitions) | Conceptual (ontology and revenue metric tree), logical (entities and keys) and physical (read from the DuckDB catalogue, layer by layer, with inferred versus declared types) models, linked level to level |
| **SQL console** | Read-only SQL on the DuckDB warehouse, limited to the schemas of your role |
| **Data quality** | 34 checks across six dimensions, quarantine with reasons, a replayed month of monitoring with robust z-score alerts and four incidents |
| **Matching** | Fellegi-Sunter matching trained by EM without labels. A live threshold slider re-clusters in the browser; each pair has an evidence waterfall |
| **Customers** | Golden records with per-attribute lineage, unified timeline, RFM, CLV, churn risk, next best action (with the deterministic rule that chose it) and an ego graph |
| **Audiences** | Ontology-driven segments, consent resolved per person, household de-duplication, the audience listed on screen with the reason anyone was removed, the next best action rule catalogue, ID-only export |
| **Ontology** (Definitions) | Edit synonyms, definitions, conditions, PII classes and policies; validate, diff, save a version and see which eval cases it fixes or breaks |
| **Knowledge graph** (Definitions) | Ego networks and whole-graph counts that change with the ontology version, a benchmark of each customer against their segment, place, loyalty tier and categories, and similar customers with the reason |
| **Ask** | Plain-English questions answered with a plan, trace, citations and policy decisions. Deterministic engine by default, Claude optional |
| **Evals** | 103 golden questions in eight capability areas, per version, with a live re-run; breakdowns are also checked for the right metric and grouping, and every answer for the expected chart (or no chart) |
| **Policies** (Definitions) | Role matrix, policies and PII catalogue |
| **Data and model cards** (About this project) | What the data and the models are good for, and the controls a production deployment would add |

## Architecture

```
 generate (seeded)        contracts + checks        standardise         block + score          cluster + guardrails
 CRM, shop, orders,  ──►  quarantine critical  ──►  emails, phones, ──►  Fellegi-Sunter, EM ──►  union-find, DOB and
 loyalty, support,        failures, monitor         names, dates         Bayes factors          first-name guardrails
 email, web events        30 daily loads                                 in bits                        │
                                                                                                         ▼
   evals (98 golden)  ◄──  agent (parser or Claude) ◄──  ontology v1/v2/v3  ◄──  golden profiles + survivorship lineage
   CI gate at 90%          plan → validate → policy        classes, metrics,       RFM, CLV, churn, NBA,
                           → execute → cite                segments, policies      consent, households
```

* **Build time:** `scripts/pipeline.ts` runs the whole pipeline (pure TypeScript in `src/lib/`), then writes every layer into `data/artifacts/kestrel.duckdb`: `raw` (extracts as delivered), `staging` (rows that passed the contracts, standardised identity records, quarantine), `core` (match pairs, lineage, golden profiles, orders), `marts` (profile summary, order facts, weekly facts, event calendar, campaign exposures and source daily volume), `answer_key`, and one schema of masked views per role. JSON artifacts are still written for the visual pages (charts, graph, linkage explorer).
* **Run time:** Next.js App Router. The agent, customer list, customer profiles, evals and the SQL console query DuckDB, opened read-only with file access switched off. Governance (masking, consent, minimum group size) is applied on the server before anything reaches the browser.
* **SQL console:** `/sql` runs one SELECT at a time (500 rows, 5 seconds). DuckDB parses the query and every table it touches is checked against the schemas of the role in the top bar: analysts and marketers only reach their masked views; stewards read every layer.
* **Agent:** both engines produce a `Plan` that the same executor validates against the ontology and runs under the same policies. Claude never sees raw rows; it gets the ontology catalogue and policy-filtered tool results.
* **What the agent can answer:** customer questions (counts, totals, averages, medians, rankings, Pareto) and order questions (revenue, orders and return rate by period, channel, store and product category). Periods are fixed windows from one calendar module ("last month" is 1 to 31 October 2026), and the answer always names the window, the metric and the grouping. It can break a number down by one or two groupings, compare named groups ("champions and lapsed customers"), compare a period with the one before, and show a monthly series. Every term the question names is either applied or the agent abstains and says which term it could not use, so it never answers a smaller question than the one asked. Every plan runs as one parameterised SQL query over the role's DuckDB views (ADRs 0012 to 0015).
* **Questions no plan can hold:** events in order, days between events and free date ranges ("bought within two weeks of opening an email"). With Mistral or Claude, the model writes the SQL and marks where a defined term goes; the server fills in the ontology's definition, checks columns, joins, percentages and group sizes, and only then runs it. The answer is labelled *Checked SQL* and shows its reading, definitions, choices and query ([ADR 0043](docs/adr/0043-checked-sql.md)).

Design decisions are recorded in [`docs/adr`](docs/adr).

## Run it

```bash
npm install
npm run dev          # open http://localhost:3000
```

`npm run dev` generates the synthetic data first (a few seconds) whenever `data/artifacts/` is missing or older than the pipeline code, and skips that step when the data is up to date.

Other scripts:

```bash
npm run pipeline     # force-regenerate data/artifacts
npm test             # unit + end-to-end tests
npm run evals        # eval gate: fails if the default ontology drops below 90% or any governance case fails
npm run evals:model  # asks a real Mistral model 144 everyday questions; needs MISTRAL_API_KEY and costs about $1 to $3
npm run build        # pipeline + production build
```

### Optional: language-model engines (Claude, Mistral)

Copy `.env.example` to `.env.local` and set `ANTHROPIC_API_KEY` and/or `MISTRAL_API_KEY`. Keys are read on the server only and never reach the browser. Each provider is a small adapter over its official SDK (`src/lib/agent/llm/`), and every provider plans through the same `run_plan` tool, so the ontology and the policies govern all of them. Adding OpenAI later is one more adapter file.

Visitors can use the configured models for free within limits:

- one global daily budget (`AI_DAILY_REQUESTS`, `AI_DAILY_TOKENS`, weighed by what each kind of token costs); nothing that identifies a visitor is stored,
- per-request caps: 300 characters per question, 3 tool rounds, 2,000 output tokens, at most 25 customers per answer,
- a light bot check (signed, timestamped challenge, same-origin check, honeypot field),
- when the budget is spent, a key is missing or the provider fails, the question is answered by the deterministic engine with a notice.

Set a monthly spend limit in each provider's console as the hard stop: on serverless hosting each instance counts its own budget.

### Optional: keep the questions (Langfuse)

Set `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` to send every question, its plan, its outcome and its cost to [Langfuse](https://langfuse.com). Ask then tells visitors so. Result rows and the answers' own text are not sent, and nothing identifies the visitor. Questions from one open page share a random id that a reload replaces. Without the keys nothing is sent. See ADR 0048.

### Connect another AI assistant (MCP)

The governed semantic layer is also an MCP server at `/api/mcp` (Streamable HTTP, no sign-in, read-only):

- `list_concepts` returns the metrics, segments, properties, periods, policies and plan shapes,
- `run_plan` checks a plan against the ontology, applies the policies and runs it,
- `explain_change` tests why a number moved and grades the evidence,
- `find_headroom` estimates where a country could grow against a benchmark,
- `simulate_lever` estimates a price or campaign change as a range, within each country's limits.
- `draft_options` drafts a country's options memo for a role that may propose levers (roll out, test first or don't do it), and `design_test` designs a holdout test of one lever. Both pass the what-next check and decide nothing; decisions are logged in the app only.
- `measure_campaign` reads a campaign against its random holdout (uplift range, margin after cost, return on margin, and a verdict), or lists the campaigns when none is named. A campaign without a holdout gets no uplift claim.

In Claude Code: `claude mcp add --transport http kestrel https://portfoliocustomer360.vercel.app/api/mcp`. In Claude on the web, add the same URL as a custom connector. Every caller has the analyst role, and personal values are placeholders that are never filled in ([ADR 0028](docs/adr/0028-mcp-server.md)).

## Deploy to Vercel

Import the repository in Vercel with default settings. The build command (`npm run build`) runs the pipeline, so the artifacts are generated during the build and bundled with the server functions. Optionally set `ANTHROPIC_API_KEY`, `MISTRAL_API_KEY` and `NEXT_PUBLIC_REPO_URL` as environment variables (not prefixed with `NEXT_PUBLIC_` for keys).

Add a firewall rate-limit rule for the path `/api/mcp`, because that endpoint is open to anyone. The rule lives in the Vercel project, not in this repository.

## Production mapping

| Here | In production |
|---|---|
| Seeded generator | Fivetran or Airbyte into Snowflake, BigQuery or Databricks |
| DuckDB file with layer schemas | The same layers as dbt models in Snowflake, BigQuery or Databricks; role views become row and column access policies |
| Data contracts and checks | dbt tests, Soda or Great Expectations; contracts owned by producers |
| Monitoring | Monte Carlo, Elementary or Bigeye, alerting the owning team |
| Fellegi-Sunter in TypeScript | Splink on Spark or DuckDB, or a CDP identity graph |
| Golden profiles | dbt models feeding a CDP or composable customer table |
| Ontology versions | A semantic layer (dbt Semantic Layer, Cube) plus a graph store |
| Agent | Claude with tool use over the semantic layer; policies enforced in the tool |
| Evals | Golden and mined questions in CI on every ontology or prompt change |

## Honest limitations

* CLV and churn are transparent RFM heuristics, not trained models.
* Roles are a dropdown for demonstration; a real deployment uses SSO groups.
* Custom ontology versions are stored in the browser; in production they would be pull requests gated by `npm run evals`.
* Call-name and similarity rules cover common Dutch, Flemish and German cases only; see the model card on the Governance page.
* The warehouse is rebuilt on every deploy and is read-only; there is no incremental loading.
* Role views are built from the shipped v3 policies. Policies edited in the browser change the agent and screens, not the views.

## Licence

MIT. Synthetic data only.
