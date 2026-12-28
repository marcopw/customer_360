# 26. Simulate operator for levers

**Status:** proposed

## Context
Slice 2.3 of #30: "what if we raise German prices by 5%?" must run a lever through the driver tree with its side effects and its limits per country, be refused beyond a limit or a role, and give a range marked as an estimate.

## Decision
* A lever is simulated only if it has `sizing` in the strategy model: a unit (`pct` for a price change, `contacts_per_month` for a contact lever) and `testedSize`, the size of its past use. Effects scale linearly from that past use.
* Limits come from the lever's scope and are checked before any query runs. Beyond the country's price cap or contact cap, outside the lever's countries, or by a role not allowed to propose it, the answer is refused with policy `lever-scope`. Every answer names the role that has to approve.
* The effect per unit comes from the lever's past uses in the event calendar (`eventIds`), never from a hand-typed elasticity:
  * a campaign with recorded exposures: extra repeat orders per exposed customer over 61 days against the random holdout, with its 95% interval. The low end is clipped at zero. Grade Tested when the interval is above zero, else Associated. A send's effect is spread over those 61 days, not stacked month after month.
  * any other past use: difference in differences, the event country against the other countries and against the same days a year earlier, for the lever's node and each side effect. A pause is read in reverse. Grade Associated, range half to one and a half times the point.
* Each effect lands on the goal's product path: a node on the path moves in proportion; a rate driver (average order value) moves its part in proportion; a count driver (repeat orders, reactivated customers) adds its units to its part. A contact lever reaches the customers in the country who may be contacted (email consent when the country requires it).
* The euro range is the minimum and maximum over every combination of low and high per node, so a side effect pulling the other way widens the range. Base period: the last 90 days unless one is named. The text says it is a range on the tree's formula, not a forecast.
* No past use with data: the agent abstains rather than guess.

* **Changed 2026-12-28 (Marco):** simulating is its own right, `roles.simulate`, next to propose and approve. Analysts may simulate every shipped lever, because an estimate changes nothing; they still may not propose one. Whoever may propose may also simulate. Limits per country apply to everyone.

## Checks
* Eval gate against the planted German price rise (15%): a 5% rise must give an order value range holding +5% and an orders-per-customer range below zero; an analyst must get an answer; 15% and a marketer must both be refused. The price lever's tested size must match the planted factor.
* Golden S1: an analyst asking for a 15% German price rise is refused with `lever-scope`.

## Consequences
* With Kestrel's small volumes the ranges are wide (the German order value moved +25% for a 15% price rise against the other countries). That is the honest size of the evidence.
* Linear scaling and the 61-day read window are assumptions; the studio (slice 2.4) will let the owner edit sizing and limits.
* The holdout read only measures repeat orders, the contract's campaign exposure table. Other outcomes need their own read.
