# Value Hypothesis Card: "Ask the agent"

A one-page start contract for the grounded customer agent, in the eight blocks of the Guardrailed AI framework. Kestrel Outdoor B.V. is fictional. Numbers marked **measured** come from the pipeline and evals in this repository; numbers marked *illustrative* are what a real team would fill in before building.

**Hypothesis.** If managers can ask customer questions in plain language through a governed ontology, the time to a trusted answer drops from days to minutes, without a single privacy incident and without the data team writing ad-hoc SQL.

| # | Block | Card |
| --- | --- | --- |
| 1 | Capability and sponsor | Customer insight self-service (business question Q6). Sponsor: Commercial Director. Build the ontology, executor and evals (they encode Kestrel's own definitions); buy the language model (commodity, swappable: Claude or Mistral). |
| 2 | As-Is to To-Be | **As-Is:** every question is a ticket for the data team; teams define "active customer" differently (90 vs 365 days); answers come back as spreadsheets nobody can trace. **To-Be:** a manager asks in plain English, gets an answer with plan, citations and the policies applied; unknown terms are refused and routed to the Ontology Studio. |
| 3 | Human-agent orchestration | **Agent alone:** plan, validate and answer read-only questions on aggregates. **Human in the loop:** data stewards own definitions and approve ontology versions through the eval gate; borderline identity matches are reviewed. **Human only:** exporting an audience for a campaign (external action, tier 3). |
| 4 | Baseline and target | Eval score on the golden set: 33% with only the warehouse schema (**measured**), target at least 90%, reached 98% with the governed ontology (**measured**, 42 of 43). Time to answer: about 2 working days per ticket to under 5 minutes (*illustrative*). Data-team tickets for standard questions: minus 50% (*illustrative*). |
| 5 | Data product and ontology | Golden profiles: 1,643 people from 5,084 records across six systems (**measured**), each source under a contract with owner and freshness SLA. Ontology v3 (governed): classes, metrics, segments, synonyms, PII classes and policies; one agreed definition of "active customer" (365 days). |
| 6 | Risk tier and controls | Tier 2 (internal, read-only advice). Tier 3 for anything that leaves the company. Controls: the model never sees raw rows; PII masked per role, consent required for activation, groups under 5 hidden; all enforced in the executor, not the prompt. |
| 7 | Cost ceiling | Shared daily budget of 150 requests and 600,000 tokens; at most 3 tool rounds and 2,000 output tokens per question; fallback to the deterministic engine at zero model cost (**configured** in `src/lib/server/ai-guard.ts`). Ceiling: EUR 0.05 per answer (*illustrative*). |
| 8 | Kill criteria and champions | **Kill or roll back** if the eval score drops below 90% or any governance case fails (enforced in CI); if under 40% of champions use it weekly by week 4; if analysts override more than 10% of answers; if more than 25% of real questions end in "I don't know"; if cost per answer exceeds the ceiling (*illustrative thresholds except the CI gate*). **Champions:** 6 people: 2 campaign managers, 2 store managers, 1 CRM analyst, 1 privacy officer. |

## 90-day decision (mock)

| Part | Evidence | Decision |
| --- | --- | --- |
| Read-only questions for analysts | 98% on the golden set, 0 governance failures | SCALE |
| Audience export for campaigns | Consent enforced, but no approval step yet | ITERATE: add a steward approval before export |
| Free-text questions outside the ontology | Refused by design | Keep refusing; add terms through the studio |

See also: [ADR 0004](adr/0004-ontology-as-the-agent-contract.md) (the ontology as the agent's only interface) and [ADR 0005](adr/0005-evals-as-a-ci-gate.md) (evals as a CI gate).
