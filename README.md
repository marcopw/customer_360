# Customer 360 Engine

**Six messy systems. One trusted customer. And an AI agent that only answers through what the business has defined.**

An open-source, end-to-end customer data and AI system you can run in one command and host for free. It takes raw extracts from six fictional source systems through data contracts, quality monitoring, probabilistic identity resolution and golden profiles, then grounds an agent in a versioned, governed ontology whose quality is measured with evals.

Everything runs on synthetic data for **Kestrel Outdoor**, a fictional outdoor retailer in the Netherlands, Belgium and Germany (prices in euro). No real person is represented.

| | |
|---|---|
| Raw source rows | ~50,000 across 8 tables, with 1,900 planted defects |
| Identity records → golden profiles | 4,986 → 1,619 (1,500 real people in the answer key) |
| Matching quality | F1 96.6%, precision 99.7%, unsupervised |
| Agent eval score | 33% → 77% → 98% as the ontology matures (same agent, same data) |
| Full rebuild | about 2.5 seconds |

## What's inside

| Page | What it shows |
|---|---|
| **The story** | The business case, computed from the pipeline: wasted mail, overstated email reach, consent conflicts, hidden value |
| **Sources and lineage** | Six systems with real-world export quirks, their data contracts, raw sample rows (PII masked by role) and survivorship rules |
| **Data models** | Conceptual (ontology), logical (entities and keys) and physical (every table profiled on each run, with declared versus observed types) models, linked level to level |
| **Data quality** | 34 checks across six dimensions, quarantine with reasons, a replayed month of monitoring with robust z-score alerts and four incidents |
| **Entity resolution** | Fellegi-Sunter matching trained by EM without labels. A live threshold slider re-clusters in the browser; each pair has an evidence waterfall |
| **Customer profiles** | Golden records with per-attribute lineage, unified timeline, RFM, CLV, churn risk, next best action (with the deterministic rule that chose it) and an ego graph |
| **Audience builder** | Ontology-driven segments, consent resolved per person, household de-duplication, the audience listed on screen with the reason anyone was removed, the next best action rule catalogue, ID-only export |
| **Ontology studio** | Edit synonyms, definitions, conditions, PII classes and policies; validate, diff, save a version and see which eval cases it fixes or breaks |
| **Knowledge graph** | Ego networks and whole-graph counts that change with the ontology version |
| **Ask the agent** | Plain-English questions answered with a plan, trace, citations and policy decisions. Deterministic engine by default, Claude optional |
| **Evals** | 43 golden questions in eight capability areas, per version, with a live re-run |
| **Governance** | Role matrix, policies, PII catalogue, data card, model card and the controls a production deployment would add |

## Architecture

```
 generate (seeded)        contracts + checks        standardise         block + score          cluster + guardrails
 CRM, shop, orders,  ──►  quarantine critical  ──►  emails, phones, ──►  Fellegi-Sunter, EM ──►  union-find, DOB and
 loyalty, support,        failures, monitor         names, dates         Bayes factors          first-name guardrails
 email, web events        30 daily loads                                 in bits                        │
                                                                                                         ▼
   evals (43 golden)  ◄──  agent (parser or Claude) ◄──  ontology v1/v2/v3  ◄──  golden profiles + survivorship lineage
   CI gate at 90%          plan → validate → policy        classes, metrics,       RFM, CLV, churn, NBA,
                           → execute → cite                segments, policies      consent, households
```

* **Build time:** `scripts/pipeline.ts` runs the whole pipeline and writes JSON artifacts to `data/artifacts/`. Pure TypeScript functions in `src/lib/`, no database.
* **Run time:** Next.js App Router. Server routes read the artifacts and apply governance (masking, consent, minimum group size) before anything reaches the browser.
* **Agent:** both engines produce a `Plan` that the same executor validates against the ontology and runs under the same policies. Claude never sees raw rows; it gets the ontology catalogue and policy-filtered tool results.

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
npm run build        # pipeline + production build
```

### Optional: the Claude engine

Create `.env.local` with `ANTHROPIC_API_KEY=...` (server-side only, never exposed to the browser). The engine uses `claude-opus-5-5` by default; override with `CLAUDE_MODEL`. Without a key the app is fully functional on the deterministic engine.

## Deploy to Vercel

Import the repository in Vercel with default settings. The build command (`npm run build`) runs the pipeline, so the artifacts are generated during the build and bundled with the server functions. Optionally set `ANTHROPIC_API_KEY` and `NEXT_PUBLIC_REPO_URL`.

## Production mapping

| Here | In production |
|---|---|
| Seeded generator | Fivetran or Airbyte into Snowflake, BigQuery or Databricks |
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
* Nickname and similarity rules are anglocentric; see the model card on the Governance page.

## Licence

MIT. Synthetic data only.
