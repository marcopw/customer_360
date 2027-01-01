# ADR 0053: People have interests, seasons and journeys

Status: proposed (Marco asked for diverse data with real insights on 2027-01-01 and reviews the details in the pull request)

## Context

Every order was drawn from the same flat lists. Each category held 9 to 11% of the orders in every month and city,
orders were spread evenly over the day, and visits, emails, orders and tickets were drawn apart from each other. No
breakdown said anything, so a demo question about the business had no interesting answer.

## Decision

* **Behaviour follows from the person** (`src/lib/data/behaviour.ts`). Everyone has an interest (hiker, family,
  cyclist, climber, festival camper, gift buyer) that depends on city and age. Season, price, discount, channel,
  returns, visits, email opens and support tickets follow from the person and the order.
* **Patterns have an answer key** (`src/lib/evals/patterns.ts`). Nineteen checks in the eval gate fail when a planted
  pattern disappears, such as climbing in Bavaria, cooking gear after a tent, or the faulty tent batch of 2026.
* **Planted causes come last and stay findable.** Total demand has a mild season only, no day is without orders by
  accident, and the July sale skips Germany, where the price rise starts.
* **Three random streams**: who people are, what they buy, and everything around the purchase. A change to one no
  longer reshuffles the others.
* **The draw was chosen.** With 1,500 people, a planted effect can be lost in noise. The offsets of the last two
  streams (82 and 38) were picked from a few hundred draws as one where every planted story shows. The stories are
  therefore clearer here than in a random draw, and the data must not be used to claim how often the method finds them.
* **Two answer keys changed with the season.** The German price rise is now compared with the other countries over the
  same months. "Why did repeat orders rise in April and May?" now expects the Dutch spring campaign, which is planted
  and carries most of the rise. Before, it expected no cause.

## Consequences

* Tests work figures out from the data where they can, so a later change breaks fewer of them.
* The reasons in ADR 0051 and ADR 0052 against "similar customers also bought" and "this email led to this order"
  described the old data. Both can be reconsidered, in a decision of their own.
* The model baseline (`evals/model-baseline.json`) was measured on the old data. Measuring again costs money and
  waits for Marco.
