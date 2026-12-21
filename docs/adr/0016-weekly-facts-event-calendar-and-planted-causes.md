# 16. Weekly facts, event calendar and planted causal stories

**Status:** proposed

## Context
Phase 1 asks the co-pilot why a number moved. That needs a weekly grain, a calendar of known events, and synthetic causes with an answer key, extending ADR 0002. Order facts already exist at order grain (ADR 0013).

## Decision
* **Weekly facts** (`marts.weekly_facts`, `src/lib/profile/weekly-facts.ts`): one row per Monday-start week, country and segment. Metrics are placed orders, net revenue, customers, repeat orders, fulfilled orders, average order value, reactivated customers (180 days without an order) and orders per customer. Role views expose the same columns; the table has no personal data.
* **Event calendar** (`marts.event_calendar`): campaigns, the Belgian win-back pause, the German price rise and the shop feed outage, plus the existing email campaign sends.
* **Campaign exposures** (`marts.campaign_exposures`): one row per golden profile in the NL spring campaign, with the random holdout flag.
* **Planted stories** live in the generator (`src/lib/data/causal.ts`) and are scored from `answer_key.causal_stories`, `answer_key.campaign_holdout` and `answer_key.withheld_orders`. The matcher never reads them.
* The eval gate checks that each planted effect is visible in the order facts and that January 2026 names no cause.

## Consequences
* Later operators (`detect`, `decompose`, `refute`) read these marts. Slice 1 does not add "why" answers.
* Dates, holdout share and effect sizes that the brief did not fix are recorded on the phase PR for Marco.
