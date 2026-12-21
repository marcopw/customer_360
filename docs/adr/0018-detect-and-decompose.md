# 18. Detect and decompose

**Status:** proposed

## Context
Phase 1 slice 3 asks for operators `detect` and `decompose` as validated plan intents compiled to SQL. Slice 2 left four follow-ups: ratio nodes from counts, a structured goal target, lever side-effect nodes, and the as-of date in the daily volume series.

## Decision
* **Detect** compares a strategy node in the last Monday-start week of the asked period with the prior eight weeks. The normal range is the mean plus or minus two sample standard deviations. The answer is `outside` or `inside`.
* **Decompose** compares the asked period with the previous agreed period. Counts are summed first. A product node splits into its children's contributions. "Mix or rate" splits the net-revenue change by segment: mix is the customer-count change times the prior revenue per customer, rate is the current customer count times the change in revenue per customer. The two parts add up to the revenue change.
* Both intents read the role's `weekly_facts` view. The compiler writes the SQL; the model does not.
* Ratio nodes (`orders_per_customer`, `revenue_per_order`) have no weekly binding. The eval gate checks that each product identity holds after counts are aggregated, and that decompose contributions add up to the parent change.
* The goal target is `{ kind, value, baseline }`. A price-change lever names order frequency as a downward side effect.

## Consequences
* Slice 3 does not rank causes or assign evidence grades. Those stay in slice 4.
* The control-limit width and the week rule are recorded on the phase PR for Marco.
