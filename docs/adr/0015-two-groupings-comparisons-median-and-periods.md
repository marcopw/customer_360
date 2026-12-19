# 15. Two groupings, named comparisons, median, period change and monthly series

**Status:** accepted

## Context
Commercial reviews ask "revenue by region and country", "compare champions and lapsed customers", "the median lifetime value", "how did revenue change last month" and "revenue by month this year". Before this step the plan had one grouping, comparisons only against the overall value, averages but no median, and no way to put two periods side by side. Coverage (ADR 0012) made those questions abstain instead of answering a smaller question; this step makes them answerable without loosening the contract.

## Decision
* **Two groupings at most.** `groupBy` is one property or an ordered pair, on `group` plans only. `top_group`, `top_per_group`, `compare` and named groups stay on one grouping, so "which region and country has the most revenue" abstains and names the second grouping. Each row carries both keys (`keys`) and the customers behind it; pairs under the minimum group size are hidden and counted. There is no grouped chart yet, so a two-way breakdown has no chart (`two_groupings`) and the table is the answer.
* **Named comparison is a group plan with `only`.** "Compare A and B on M" keeps only the named values of one grouping, in the order named, and returns both values and the difference (`pair`). Segments with a single equality condition (Champions, Lapsed) and plain values (Germany, web) both become named groups. `compare: "spread"` is still the full breakdown against the overall value.
* **Median is a metric kind.** `median_clv` is DuckDB's `median`, which takes the mean of the two middle values for an even count. It is not additive: share of total is refused and no part-of-whole chart is drawn.
* **Period change is an operator on an aggregate order metric.** `compare: "period_change"` needs a period; the baseline is the previous calendar month for a whole month and otherwise the same number of days just before (`previousPeriod` in the calendar module). The answer gives both values, the absolute change and the percent change; with a baseline of 0 the percent is stated as undefined. Two numbers are not a trend, so there is no chart (`period_comparison`).
* **A monthly series is a grouping by `order_month`.** Months are labelled `YYYY-MM`. Every month of the period is shown; a month without orders is 0 for a total (left out, and said so, for an average or a ratio). A month with no customers identifies nobody, so the minimum group size hides only months with one to four customers. The series is drawn as ordered bars in calendar order, chosen by `decideChart`.
* **A period is read before linking.** "last month" is a period even though "month" is now a concept, unless a longer ontology phrase contains it.

## Consequences
* Golden Q48 ("How did revenue change last month?") now expects the period change; it is the brief's C6, so C6 is not added twice. A4 is answered with both groupings.
* The model sees the new slots in `run_plan` and `PlanSchema`; a retry that drops one of two groupings, the named groups or the period counts as dropping a part (ADR 0010).
