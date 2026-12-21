# Strategic business co-pilot: global plan

Version of 20 December 2026, decisions included. Source of truth for the co-pilot build; changes go through a PR.

## Summary

The co-pilot should grow from answering “what happened” to running one loop: notice a change, explain why, size the options, recommend one with a test, and learn from the result. The way to get there is the same idea that made the current agent trustworthy: give the model a governed contract and let deterministic code do the maths.

Today the agent turns one question into one validated plan and one SQL query over the ontology. That is why “Compare Germany and the Netherlands in terms of growth opportunities” abstains: nothing in the ontology says what a growth opportunity is, so there is nothing safe to compute.

The plan adds a **strategy layer** next to the ontology. It describes how the business works, not only what its things are:

- **Goals**: the outcome, a target and a date (for example repeat revenue +10% by end of Q2).
- **Metric tree**: how the goal breaks down into drivers by arithmetic (revenue = active customers × orders per customer × average order value).
- **Levers**: the buttons the company can turn (a win-back campaign, a loyalty threshold, a free-shipping rule), each tied to the tree node it moves, its cost, its constraints and its owner.
- **Evidence**: what past tests showed each lever really did, with a confidence range.
- **Decision log**: what was decided, why, and what happened.

With that contract, “growth opportunity” stops being an unknown word. It becomes a defined analysis: for each country, the gap to a benchmark on every node of the tree, times the size of the base, in euros.

The language model keeps the roles it is good at: understanding the question, choosing the playbook, proposing hypotheses, and writing the answer. It never invents a cause or a number. Every “why” claim carries an evidence grade, and every recommendation comes with a holdout test so the company learns whether it worked.

The synthetic data gives this project an edge most demos lack. We can plant real causes (a paused email programme, a price change, a data-quality glitch) and score whether the co-pilot finds them, the same way resolution and answers are scored today.

## Best practices we build on

The practices that work share one pattern: an explicit model of how outcomes are driven, a weekly habit of reviewing it, and tests as the final word on cause. Language models help with the conversation around that model, but they are weak at causal reasoning on their own.

| Practice | What it says | What we take from it |
| --- | --- | --- |
| [Metric trees](https://mixpanel.com/blog/metric-trees-benefits-guide/) | Break the top goal into two or three drivers, then their drivers. Follow the branches like a “five whys” to find what moved. Review the tree every quarter. | The metric tree is the backbone of “why” answers and of opportunity sizing. |
| [Controllable input metrics and the weekly business review](https://commoncog.com/the-amazon-weekly-business-review/) (Amazon) | Outputs like revenue are only reported. Teams drive the inputs they control. The weekly review is exception-driven: routine variation gets “nothing to see here”, only real exceptions get explained. | Each lever is tied to an input metric. The co-pilot writes the weekly brief and separates signal from normal noise. |
| [Model, identify, estimate, refute](https://github.com/py-why/dowhy) (DoWhy) | A causal claim needs a stated causal model, an estimate, and robustness checks that try to break it. | Every “why” answer names the assumed path, shows the estimate and runs a refutation check before it is called a cause. |
| [Uplift modelling with holdouts](https://cmr.berkeley.edu/2025/11/to-treat-or-not-to-treat-five-lessons-learned-from-using-uplift-modeling-to-optimize-marketing-campaigns/) | Only a randomised control group shows what a campaign caused. Some customers buy anyway, some never, some are put off. With 10,000 customers and a 1.17% average effect, the best case is about 117 extra conversions. | Holdouts on every campaign. Simple treated-versus-holdout uplift first, per-customer uplift models only when campaign volume justifies them. |
| [Geo experiments and media mix models](https://developers.google.com/meridian/geox) (Google GeoX, Meridian) | Geo tests measure what paid media adds and calibrate a mix model. | Optional later step, only for a company with real paid-media spend. |
| [Workflows before agents](https://www.anthropic.com/engineering/building-effective-agents) (Anthropic) | Use the simplest pattern that works. Fixed code paths (workflows) are more predictable than free agents. Add human checkpoints and stopping rules. | Each capability is a fixed playbook the model routes to, with a human approval before any action. |
| [Language models and causal pitfalls](https://arxiv.org/html/2505.13770v2) | On a benchmark of causal traps, the best model tested reached about 41% reliability with direct prompting and 43% with code, under 33% on the hardest questions. | The model proposes hypotheses. Deterministic checks and tests decide. |

Adoption sets the bar for realism. In 2025, [20% of EU enterprises with 10 or more employees used AI](https://ec.europa.eu/eurostat/web/products-eurostat-news/w/ddn-20251211-2), up from 13.5% in 2024, and the top uses were text analysis and content generation. Decision support for small companies is still rare, which makes it a strong story, and it means the tool must work with little data, little staff time and no data scientist.

## The co-pilot loop

The co-pilot runs five steps around one strategy model, and each step has its own playbook, its own output and its own evals. Today’s agent covers the first half of the first step.

*Diagram: Five steps share one strategy model, and test results flow back into it (co-pilot loop · 5 steps around one strategy model)*

Every step reads the same model (dotted lines). Only measured test results write back into it, so the co-pilot’s estimates improve with each campaign.

| Step | Typical question at Kestrel | What the co-pilot does | Output |
| --- | --- | --- | --- |
| 1. Monitor | “What changed this week, and does it matter?” | Compares every tree node with its normal range and its target. Flags only real exceptions. Checks data quality first, so a broken feed is not reported as a trend. | Weekly brief: three exceptions at most, the rest “normal variation” |
| 2. Diagnose | “Why did repeat revenue fall in Belgium in Q3?” | Walks the metric tree: which driver moved (customers, frequency, order value), then which segment (mix or rate). Matches the timing with known events: campaigns, price changes, stock-outs, data issues. | Ranked explanations, each with its evidence grade and the check that would confirm it |
| 3. Decide | “What should we do to grow repeat revenue 10% by Q2?” or “Where is the growth in Germany versus the Netherlands?” | Sizes the headroom on each node against a benchmark, lists the levers that move it, estimates each lever’s effect from evidence, applies constraints (budget, consent, contact limits). | Options memo: 3 options with expected euros, cost, confidence and risk, one recommended |
| 4. Act | “Plan the win-back for lapsed Belgian members.” | Builds the audience and the campaign plan with a random holdout. A person approves. Nothing is sent from the app. | Approved plan with holdout, success metric and review date |
| 5. Learn | “Did the win-back work?” | Compares treated and holdout customers, with a confidence range. Writes the result into the evidence library, which updates the next estimate for that lever. | Result card and an updated lever estimate |

### Evidence grades

Every claim about cause carries one of four grades, shown on screen beside the answer:

1. **Observed**: the number moved. No claim about why.
2. **Associated**: the move lines up with a driver or an event in time and segment. A hypothesis, not a cause.
3. **Supported**: the association survives refutation checks (a placebo period, an unaffected comparison segment, the data-quality check).
4. **Tested**: a randomised holdout measured the effect.

The co-pilot may recommend on “Supported” evidence, but the recommendation then always includes a test. Only “Tested” evidence updates a lever’s estimate.

### Small-company realism

Small samples mean wide ranges. The co-pilot says “not enough data to tell” when a holdout is too small, suggests a longer window or pooling countries, and shows the minimum group size it needs before a test is worth running. This honesty is the same stance as abstaining on unknown terms today.

## Architecture

The co-pilot reuses the current pipeline (question, validated plan, compiled SQL, checked wording) and adds three things: a strategy layer in the governed model, a set of deterministic analysis operators, and playbooks that chain them. No agent framework is needed, in line with the thin-adapter choice already made.

### 1. Strategy layer in the governed model

Stored and versioned like the ontology in `src/lib/ontology/versions.ts`, so it has the same maturity levels, the same review screens and the same eval gate.

| Object | Holds | Kestrel example |
| --- | --- | --- |
| Goal | Output metric, target, date, owner | Repeat revenue +10% by 30 June 2027, owner: commercial lead |
| Tree node | Metric, formula to its children (×, +, ratio), grain, normal range | Repeat revenue = repeat customers × orders per repeat customer × average order value |
| Lever | Action type, tree node it moves, cost model, constraints, owner, scope (countries and roles) | Win-back email to lapsed members: moves reactivation rate; cost per send; consent required; max 2 contacts a month |
| Evidence | Lever, effect estimate, range, grade, source, date | Win-back 2026-09: +2.1 points reactivation (range 0.4 to 3.8), Tested |
| Benchmark | Reference value per node: best segment, last year, target | Order frequency of NL loyalty members as the benchmark for DE |
| Decision | Question, options shown, choice, reason, review date, result | “Run win-back in BE with 15% holdout”, review 2027-02-01 |

**Levers are configured per country and per role.** Not every lever exists or is allowed everywhere: Germany may have stricter contact limits, Belgium may have no loyalty programme, and a marketer may pull campaign levers while only the commercial lead may change prices. Each lever therefore carries a scope: the countries where it is available, the constraint values per country (discount cap, contacts per month, budget), and the roles allowed to propose or approve it. The co-pilot only offers levers that are in scope for the country in question and for the role of the person asking. All of this is edited in the Strategy studio screen, with defaults in code and edits kept in browser storage, the same way as model edits today.

### 2. Deterministic operators

New plan intents, validated and compiled to SQL like the current ones (ADR 0014), so the model can only ask for them, never compute them.

- **detect**: a node’s value against its normal range (control limits over trailing weeks) and its target.
- **decompose**: splits a change in a node into its children’s contributions, and a segment change into mix (who) versus rate (how much).
- **headroom**: gap to a benchmark on each node × the base it applies to, in euros. This is what “growth opportunities” means.
- **simulate**: pushes a lever’s estimated effect up the tree to the goal (“+2 points reactivation in BE = about €X repeat revenue”).
- **refute**: placebo period, unaffected comparison segment and data-quality check for a candidate cause.
- **measure**: treated versus holdout difference with a confidence range, plus the minimum group size check.

### 3. Playbooks, not a free agent

Each loop step is a fixed sequence of operators (a workflow). The model routes the question to a playbook, fills its slots, proposes candidate causes or levers from the strategy layer only, and writes the answer. Existing guards stay: no personal data to the model (ADR 0008), every number in the wording must come from a computed result, unknown terms abstain or become a requirement proposal.

One new model role is the **critic**: a second, cheap call that reads the draft answer and the evidence grades and flags any sentence that claims more than its grade allows. Its findings are checked by code before the answer is shown.

### 4. Data the co-pilot needs

The order grain and time windows already exist (ADR 0013). Still missing: a weekly fact table per node and segment, campaign exposures with a holdout flag, an event calendar (campaigns, price changes, stock-outs, holidays), margins per category, and targets. In the synthetic data these come from the generator. For a real company they come from the shop, the email tool and a small spreadsheet of targets and events.

### 5. Planted causes and evals

The generator plants causal stories with an answer key, extending ADR 0002. Phase 1 plants four stories: a Dutch spring email campaign (with a random holdout) lifts repeat orders in April and May; a paused Belgian win-back programme lowers reactivation from September; a German price rise lifts order value but cuts frequency; a feed outage looks like a sales drop but is a data-quality issue. A noise-only period is added as a control. Phase 4 adds a second campaign with a true uplift of zero (customers who would have bought anyway), and reuses the Dutch campaign’s holdout to check that the measured uplift matches the planted one. Golden questions then score whether the co-pilot ranks the true cause first, refuses to name a cause for pure noise, flags the outage as data quality, and recovers the planted uplift within its range.

## Roadmap

Four phases build the loop in the order trust is earned: first explain the past honestly, then size the options, then recommend, then measure. Each phase ends at an eval gate in CI, like `scripts/eval-gate.ts` today, and each is a series of small PRs merged in order. A fifth phase is for a real company and sits outside the portfolio app.

| Phase | What ships | Gate to pass |
| --- | --- | --- |
| 1. Why it moved (monitor, diagnose) | Weekly fact tables and event calendar; four planted causal stories with answer key; revenue metric tree; operators detect, decompose, refute; evidence grades on every answer; a driver tree view of the metric tree (values, change, contributions, normal-range flags, levers, click-through to “why”); a weekly brief on the home page | Each planted cause ranked first; no cause named on noise-only questions; the feed outage reported as data quality |
| 2. Where the growth is (strategy model, sizing) | Goals, levers, benchmarks in the governed model; operators headroom and simulate; a Strategy studio that is the edit mode of the driver tree, to configure goals, boxes and levers per country and per role (defaults in code, draft versions in browser storage, JSON export and import) | “Compare Germany and the Netherlands in terms of growth opportunities” answers with headroom in euros that matches the answer key |
| 3. What to do next (decide, act) | Options memo playbook with constraints; test design with minimum group size; critic check; decision log in browser storage; campaign plan with holdout (plan and approve only) | Picks the lever with the highest true expected value in planted scenarios; every recommendation carries a test; the critic catches seeded overclaims |
| 4. Did it work (learn) | Past and running campaigns with holdout uplift and ROI (the earlier campaigns phase lands here); evidence library that updates lever estimates; weekly review brief that ties all steps together | Planted uplift recovered within its range; the zero-effect campaign reported as no effect |
| 5. Real-company pilot (optional) | Connectors to the shop, the email tool and a targets sheet; a 90-day pilot on one goal; media mix and geo tests only if paid media spend is material | Agreed with the pilot company: decisions logged, tests run, measured euros |

### Driver tree (added 2026-12-21)

Marco found the first metric tree screen (a nested list on /models) too thin and not configurable. The tree becomes the main working screen of the co-pilot. Mockup: https://claude.ai/artifact/GGdWx5UD7tgw48ygid6LKD.

- **Phase 1, driver tree view.** A left-to-right branching tree built from the strategy model: outcome, formula splits, drivers, levers. Every box shows its value for the period, the change against the comparison, an 8-week sparkline, its share of the parent's change (from decompose) and an outside-normal-range mark (from detect). A goal bar sits above the tree. Controls for period, comparison and country re-scope every number. Levers sit on their box with status, per-country constraints, roles and side effects. Clicking a box opens a panel with a 52-week trend, events, a split by country and a "Why did this move?" button that runs the why playbook and shows its evidence grade.
- **Phase 2, Strategy studio = edit mode of the same tree.** It has a box editor (formula, data column or "planned", normal-range method, roles) and a lever editor (per-country on or off, constraint values, propose and approve roles, side effects, cost). The model is validated before save (identities, no cycles, constraints within hard limits). Edits are saved as draft versions in localStorage with a diff against the shipped version. Steward approval is simulated with the Viewing-as role switch. There is reset to defaults, and JSON export and import. The approved version drives the tree, the operators and the agent, while CI evals always run on the shipped default.
- **Storage.** Marco accepted browser-only storage: no database, no sign-in and no shared versions between visitors. A real multi-user setup (database and auth) is a later choice for Marco, because of hosting cost and storing visitor data.

Phase 1 is the right first step even if “what next” is the more exciting question. A recommendation built on a wrong “why” is worse than none, and the planted causes make phase 1 easy to demonstrate to a recruiter or client in two minutes.

## Running it in a small company

A small company gets value from this only if it becomes a weekly habit with clear owners, starting with one goal and a handful of levers. The software is the easy part. The operating rhythm is what turns answers into decisions.

### Roles

| Role | Who in a 20 to 100 person company | Does |
| --- | --- | --- |
| Goal owner | Managing director | Sets the goal and target, chairs the monthly decision review, approves tests |
| Node owners | Heads of sales, marketing, customer service | Own one branch of the tree and its levers; explain exceptions in the weekly review |
| Analytics champion | One person, a few hours a week (often in finance or marketing) | Keeps the tree, levers, events and targets up to date; reviews requirement proposals from the co-pilot |
| Co-pilot | The app | Writes the weekly brief, answers why and what next, drafts tests, tracks results |

### Cadence

- **Weekly, 30 minutes**: the co-pilot’s brief on screen. Normal variation is skipped. Each exception gets an owner and, if needed, a follow-up question.
- **Monthly, 60 minutes**: decision review. Pick from the options memo, approve one or two tests, read the results of finished tests.
- **Quarterly**: review the tree, the levers and the targets. Retire levers that stopped working, add what the exceptions taught.

### Minimum data to start

1. Orders with date, customer, amount and margin or category.
2. Customers with country or region and signup date.
3. Email or campaign sends, with a holdout flag from now on.
4. A small sheet of targets and events (price changes, promotions, stock-outs).

Most small shops already have 1 to 3 in their shop and email tools. Item 4 is a habit, and the co-pilot can prompt for it when it sees an unexplained exception.

### First 90 days

1. Weeks 1 to 2: connect data, agree the goal and the first tree with the managing director.
2. Weeks 3 to 6: run the weekly brief, fix definitions, add events. No recommendations yet.
3. Weeks 7 to 12: first options memo, first one or two tests with holdouts, first decision log entries.

Success after 90 days is measured in behaviour and euros: weekly reviews held, decisions logged, tests run, and the measured effect of those tests. Time from “why did this move?” to an answer is a good secondary measure.

## Risks and guardrails

The biggest risk is a confident wrong “why” that leads to a confident wrong decision. Most guardrails exist to stop that.

| Risk | Guardrail |
| --- | --- |
| A correlation presented as a cause | Evidence grades on every claim; the critic check; “Associated” claims cannot drive a recommendation without a test |
| A plausible story the model invents | Candidate causes come only from the tree and the event calendar; the model cannot add a cause that has no data behind it |
| Small samples, wide ranges | Minimum group size check; “not enough data to tell” as an allowed answer; pooled windows suggested |
| Chasing a metric at the expense of the business (a discount that lifts conversion but kills margin) | Levers carry cost and margin effects; options are ranked on euros of margin, not on the node they move |
| A data glitch read as a trend | Data-quality check runs before every diagnosis; outages are planted and tested |
| People trusting the tool too much | A person approves every action; the decision log records the reason; results are reviewed against the prediction |
| Personal data reaching the model | Existing redaction stays (ADR 0008); levers respect consent and contact limits |

### Out of scope

- The app sending campaigns or changing prices on its own.
- Black-box machine-learning recommendations without a stated mechanism.
- A Python data-science platform in the first phases. Decomposition, control limits and holdout comparisons fit in SQL and TypeScript, keeping ADR 0001. A Python side job (for example DoWhy or Meridian) is a phase 5 option.
- Long chat memory or storing conversations on the server.

## Decisions for Marco

Marco took all five decisions on 20 December 2026. Decision 2 was extended: levers must be easy to configure in the UI and can differ by country and by user role. Decision 4 was extended: one of the planted stories is a marketing campaign.

| Decision | Options | Decided | Why |
| --- | --- | --- | --- |
| Where to start | Phase 1 “why” first, or jump to “what next” | Phase 1 first | A recommendation on a wrong cause is worse than none; planted causes make it demonstrable |
| Where the strategy model lives | In code, versioned like the ontology; or editable in the browser; or both | Both: defaults in code, edits in browser storage, easy to configure in the UI, levers scoped per country and role | Same pattern as model edits today; reviewers see a governed default and can play with it |
| Where the causal maths runs | SQL and TypeScript; or a Python side service | SQL and TypeScript | Keeps one language and the Vercel deploy simple; the methods needed in phases 1 to 4 are simple enough |
| Which causal stories to plant | The four in the architecture section, or your own | Four stories, one of them a marketing campaign with a holdout | Your own story makes the demo yours to defend |
| How visible evidence grades are | A badge on every answer; or only on “why” and “what next” answers | Only on “why” and “what next” | Descriptive answers are already exact; grades there would add noise |

## Sources

- [Mixpanel: Metric trees 101](https://mixpanel.com/blog/metric-trees-benefits-guide/)
- [Commoncog: The Amazon weekly business review](https://commoncog.com/the-amazon-weekly-business-review/)
- [PyWhy DoWhy on GitHub](https://github.com/py-why/dowhy)
- [California Management Review: Five lessons from uplift modelling (2025)](https://cmr.berkeley.edu/2025/11/to-treat-or-not-to-treat-five-lessons-learned-from-using-uplift-modeling-to-optimize-marketing-campaigns/)
- [Google Meridian GeoX](https://developers.google.com/meridian/geox)
- [Anthropic: Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)
- [Du et al.: Benchmarking LLMs against statistical pitfalls in causal inference](https://arxiv.org/html/2505.13770v2)
- [Eurostat: 20% of EU enterprises use AI technologies (Dec 2025)](https://ec.europa.eu/eurostat/web/products-eurostat-news/w/ddn-20251211-2)
