# ADR 0058: The goal in Ask, the weekly brief and the customer profile, and one definition of revenue

Status: proposed (Marco asked for the rest of the strategy proposal on 2027-01-02 and reviews the details in the pull request)

## Context

The goal, its forecast and the plans lived on the strategy screens only. Ask could not say whether the goal will be
made, the weekly brief never mentioned it, and a customer profile did not show that somebody is held out of a plan.
The driver tree also defined net revenue a second time, next to the ontology.

## Decision

* **Ask has a goal question** (`src/lib/agent/goal.ts`). It reads daily totals from the role's own view and runs the
  function behind the scorecard, so both give the same figures. It uses the model approved in this browser. It says no
  to a country, a customer group or another month, because the forecast exists only for the whole goal.
* **The weekly brief opens with the goal**: the scorecard's verdict, the expected result with its range, and a link.
* **A customer profile lists the plans from this browser** that the customer is in, and whether they get the action or are
  held out. Without any plans the card is not shown.
* **The ontology owns revenue.** The tree's revenue measure is read from the ontology metric "Order revenue"
  (`src/lib/strategy/shared-metrics.ts`). Placed orders, fulfilled orders and average order value are checked against
  theirs in the tests. A box in the tree names the metric it shares, and warns when an edited ontology differs.

## Consequences

* A language model may retell the goal answer, but has to keep the expected result, the goal and the low end of the range.
* A goal that counts distinct customers can't be answered in Ask, since days do not add up. The scorecard shows it.
* An ontology edited in the browser does not change the tree. The tree warns instead: changing what the goal counts is
  a decision for the strategy model.
* The profile needs the whole customer list to know who is held out, and loads it only when there are plans.
