# 25. Headroom operator

**Status:** proposed

## Context
Slice 2.2 of #30. Marco's first question for the co-pilot was "Compare Germany and the Netherlands in terms of growth opportunities". The agent abstained, because "growth opportunity" is not a term in the ontology. It is not a term: it is an operation on the strategy model.

## Decision
* A new intent `headroom` with slots country (required), period (required, defaults to the last 90 days and says so), benchmarkCountry and node (optional). The planner reads "growth opportunity", "headroom" and "room to grow". The first country named is the country, the second the benchmark country.
* For each rate node with a benchmark (`benchmarks/<dataset>.json`, or best-country on every rate node when a dataset has no file), the operator compiles one SQL window per country (`compileWindow`) and computes:
  * the benchmark: the best other country in the same period, the named other country, or a plan target when no country is named
  * euros: goal value × (benchmark / value − 1), holding the other parts of the formula fixed
* Two countries named: headroom is sized both ways and the biggest opportunity leads.
* Only nodes on the goal's product path add up. A driver of such a node (average order value under revenue per order) is shown, marked "part of", and left out of the total, so nothing is counted twice. Asked on its own ("headroom for German average order value") it is sized directly.
* When the benchmark country's figure was moved by its own calendar event in or up to six months before the period (the German price change), the benchmark carries that caveat.
* The answer always says these are estimates on the tree's formula, not forecasts.

## Checks
* Golden H1 to H3 (expected label computed in TypeScript, independently of the SQL).
* The eval gate asks Marco's question for January to June and requires German orders per customer first, with euros between 50% and 150% of the revenue the planted repeat gap withheld (€11,555). Today: €9,846.

## Consequences
* The 50% to 150% band replaces "within 10%" in #30. The planted gap removes orders from customers who also buy less in other ways, so a formula on rates cannot recover the exact figure; the ranking is exact, the size is a range.
* Without a period the last 90 days lead with the Dutch revenue per order against Germany, because the German price rise lifts German order value. The caveat names that. A better benchmark for that case is a market figure, which needs an external source.
* Headroom is not causal. It says what closing a gap would be worth, not that it can be closed. Slice 2.3 (simulate) adds limits and side effects.
