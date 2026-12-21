# 18. Detect and decompose

**Status:** proposed

## Context
Phase 1 slice 3 asks for operators `detect` and `decompose` as validated plan intents compiled to SQL. Slice 2 left four follow-ups: ratio nodes from counts, a structured goal target, lever side-effect nodes, and the as-of date in the daily volume series.

## Decision
* **Detect** compares a strategy node in the last Monday-start week of the asked period with the prior eight weeks. The normal range is the mean plus or minus two sample standard deviations. The answer is `outside` or `inside`.
* **Decompose** compares the asked period with the previous agreed period. Additive counts are summed first. Ordering customers are distinct `profile_id` values on placed orders whose Monday week falls in the window, because summing `weekly_facts.customers` counts customer-weeks. A product node splits into its children's contributions, returned as answer groups. "Mix or rate" splits the net-revenue change by segment: mix is the customer-count change times the prior revenue per customer, rate is the current customer count times the change in revenue per customer. The two parts add up to the revenue change.
* Detect reads the role's `weekly_facts` view. Period customer counts also read `order_facts`. The compiler writes the SQL; the model does not.
* The strategy planner runs only when the question names a tree node. Country adjectives (Dutch, Belgian, German) set the country. An unrecognised word abstains instead of widening the answer.
* Ratio nodes (`orders_per_customer`, `revenue_per_order`) have no weekly binding. The eval gate checks that each product identity holds after counts are aggregated, and that decompose contributions add up to the parent change.
* The goal target is `{ kind, value, baseline }`. A price-change lever names order frequency as a downward side effect.

## Consequences
* Slice 3 does not rank causes or assign evidence grades. Those stay in slice 4.
* The control-limit width and the week rule are recorded on the phase PR for Marco.
