# 24. Benchmarks from config and the headroom answer key

**Status:** proposed

## Context
Slice 2.1 of #30. Headroom ("how much could Germany gain?") needs a benchmark for each driver. It also needs planted truth to score answers against, as the why playbook has.

## Decision
* Benchmarks live in `benchmarks/<dataset>.json`, never in code. There are three kinds:
  * `internal_best`: the best country's value for the same period, computed from the data. Date "live".
  * `target`: a figure from the company's own plan, with source and date.
  * `external`: a market figure, with source, date and a link.
* `validateBenchmarks` refuses:
  * a figure without a source
  * a target or external figure without an ISO date
  * an external figure without a link
  * unknown nodes or countries
  * non-positive values
  * an internal best-country comparison on a count or a sum, because those grow with country size, so only rates are compared

  The eval gate fails on any issue in the shipped file.
* Kestrel ships the best-country benchmark for orders per customer, revenue per order and average order value, plus one plan target (average order value €215) from a fictional 2026 commercial plan. An orders-per-customer target was dropped in slice 2.2: a yearly rate is not comparable to the same rate over a shorter window (see ADR 0025). No external figure ships, because none could be sourced honestly for a fictional company.
* **Planted headroom story:** 30% of German repeat orders (not a customer's first) are never placed, over the whole history. A separate random stream draws them, so the other stories' draws don't change. In January to June 2026, German orders per customer is 1.55 against 1.92 in the Netherlands. The withheld orders go to `answer_key.withheld_repeats`.
* **Answer key** (`headroomAnswerKey`): for "Compare Germany and the Netherlands in terms of growth opportunities in January to June", a correct answer ranks orders per customer first. The gap cost €11,555 (66 orders) in that window.

## Consequences
* Slice 2.2 scores the headroom operator against this key.
* The euro check can't be "within 10% of the withheld revenue". Headroom against a benchmark (Germany at the Dutch rate) and the planted loss (Germany without the gap) are different quantities: the Netherlands differs from Germany by chance too, and dropping repeat orders also drops customers whose only orders in the window were repeats. On this data a simple estimate gives about €8,400 against €11,555. Slice 2.2 will score the ranking strictly and the euro amount against a band, and report both numbers.
* At a 40% gap the why check for the German price rise in July lost its comparison check, because Germany got too few orders. 30% keeps every why case passing. The German sample is small, so the price-rise case is the most fragile one in the eval set.
