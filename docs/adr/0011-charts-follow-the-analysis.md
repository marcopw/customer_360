# 11. Charts follow the analysis

**Status:** accepted

## Context
The Ask page drew one horizontal bar chart whenever an answer carried groups, and nothing otherwise. A comparison had no line for the overall value it compared against, the winning group was not marked, loyalty tiers were sorted by value instead of Gold, Silver, Bronze, and a Pareto answer had no concentration curve. Plan: https://claude.ai/artifact/SQqiga53D1b5tcxcmPrz26

## Decision
* **One deterministic function picks the chart:** `decideChart(plan, answer, ontology)` in `src/lib/agent/chart-spec.ts` runs at the end of `execute()`, after the coverage check. Every engine gets the same chart for the same plan. The language model never names a chart and is never sent the spec.
* **A closed set of kinds, each for one analysis:** ranked bars (group, top group with the winner highlighted), ordered bars (group by a property marked `ordered` in the ontology), deviation dots around the overall value (group + spread), concentration curve (pareto), part-of-whole bar (share of total, additive metrics only).
* **No chart is the default.** Ordered rules with reason codes: not answered, table is the answer (list, lookup), no chart kind yet (rankings), single value, fewer than 3 groups, groups within 1% of each other, not additive, the kind's own test. The reason is a trace step.
* **One source of numbers:** chart rows are copied from `groups`, `comparison`, `shareOfTotal` and `pareto`. The executor adds group sizes, display labels, hidden-group counts and a 101-point Pareto curve. Truncation (top 15 of more than 20 groups) and hidden groups are stated under the chart; "Unknown" goes last, muted, never highlighted.
* **Privacy:** group keys come from groupable non-personal properties; minimum group size applies to every mark; charts carry no names or contact details for any role.
* **Reader control:** a Chart / Table switch on each answer that has a chart, remembered in the browser (localStorage); nothing is sent to the server. Answers without their own table (Pareto, share of total) get a table built from the spec.
* **Accessibility:** each chart is a figure with `role="img"` and a generated one-sentence summary; the table is one click away.
* **Tests:** unit tests per kind and per suppression reason; invariants over every golden answer (values copied, no personal data, under 10 KB, same spec on every engine); every golden question has an expected chart, and the eval gate requires all to match.

## Not built, on purpose
* Charts chosen or written by a language model (for example a Vega-Lite spec): unrepeatable and a path for invented numbers.
* Pies beyond two parts, gauges, 3D, dual axes, maps of regions.
* Top-N, per-group dot strips and distributions: Phase 2, because they need a new plan intent. Trends need order dates in the warehouse.
