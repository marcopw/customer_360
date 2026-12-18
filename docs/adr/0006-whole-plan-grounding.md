# 6. Ground the whole plan, not just its terms

**Status:** accepted

## Context
ADR 0004 checked that every id in a plan exists. That let a language model send "group customers by region, ranked by lifetime value": both terms were real, the executor ignored the ranking, defaulted to a customer count and answered with 90% confidence. The model's prose could also add claims ("the High value segment is the top 10%") that no tool result supported.

## Decision
* Each intent has a contract of required and optional slots (`src/lib/agent/validate.ts`). A filled slot the intent does not use is rejected, never ignored. `top_per_group` covers "best customers in each region".
* Slots are typed: metrics only in `metric`, groupable single-valued properties in `groupBy`, numeric properties in `rank`, allowed values and datatype-compatible operators in filters.
* Aggregations must name their metric; there is no default count. The parser maps "spends" to the metric that sums that property, or abstains if the ontology has none.
* The executor records which slots it applied. Any filled slot left unapplied turns the answer into a refusal, and every answer shows what was computed in plain words.
* Figures in a model's wording must appear in the question, plan or result; otherwise the executor's own answer is shown with a notice.
* Golden questions can assert the plan (metric, grouping, intent), not only the number.

## Consequences
* A question the contracts cannot express (percentiles, differences, time periods) is refused instead of answered as a nearby question.
* The language-model engines need a retry when their first plan breaks a contract; the tool result says which slot was wrong.
* The number check is strict: a model that rounds a figure differently falls back to the executor's text.
