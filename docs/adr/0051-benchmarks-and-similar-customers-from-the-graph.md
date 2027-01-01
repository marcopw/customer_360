# ADR 0051: Benchmarks and similar customers from shared graph nodes

Status: proposed (Marco agreed to the plan on 2027-01-01 and reviews the details in the pull request)

## Context

A node in a customer's graph showed the customer's own figures or the group's averages, never both. The three
"lookalikes" only shared a segment and a top category, and the graph did not say why they were there.

## Decision

* **Benchmark on every group node** (segment, city, region, loyalty tier, product category): orders, net revenue,
  average order and days since the last order, next to the median of the others in that group, and the share of them
  this customer is above or below. Only customers who ordered are compared, never the customer with themselves, and
  a group needs at least 10 others.
* **Similar customers share product categories.** The score is the weight of the shared categories divided by the
  weight of all categories of the two customers. A category weighs ln(1 + buyers / buyers of that category), so a
  rare one counts more. Ties go to who shares the most other nodes (segment, city, loyalty tier), then to the closest
  lifetime value. Household members are left out, because the graph already shows them.
* **The reason is always shown**, as links to the shared nodes and in words.
* **No graph database.** This is a two-step walk over 1,643 customers, which takes milliseconds in TypeScript.
* **The ontology still decides.** Without product categories in the ontology there are no similar customers.

## Consequences

* A similar customer can be in another segment: it says what people buy, not how much or how recently.
* Customers without a bought category have no similar customers.
* There is no "similar customers also bought". In a backtest that guessed a hidden category right 13% of the time,
  against 15% for random guessing, because the synthetic data has no taste patterns.
