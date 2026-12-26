# 20. Driver tree view

**Status:** proposed

## Context
Phase 1 slice 5 (#20) replaces the metric tree list on /models with a driver tree that shows what moved and lets the reader ask why. The phase 2 Strategy studio will edit the same tree, so the screen must be drawn from the strategy model and not from code per node.

## Decision
* `src/lib/strategy/tree.ts` computes everything the screen shows from the strategy model, weekly facts and order facts. The pipeline writes it to `data/artifacts/strategy-tree.json`; the screen does no maths.
* Layout comes from the model: the goal node, its product-formula parts (solid), then `driverOf` drivers (dashed), then levers on their node. A node with no binding and no computable ratio shows "planned".
* Periods are the last 4, 8 or 13 complete Monday weeks before as-of. Comparisons are the same weeks 52 weeks earlier, or the period just before. Period values count ordering customers once per period; ratio boxes are computed from counts.
* A formula part's share of its parent's change comes from the additive product decomposition (a: (a1 − a0) × b0, b: a1 × (b1 − b0)), so the two shares add up to 100%. When the parent moved less than 0.5%, no share is shown. Euro effects pass the parent's euro change down by share.
* A box is outside its normal range when its average weekly value in the period lies outside the mean ± 2 standard errors of the 26 weeks before the period.
* "Why did this move?" sends the why playbook a question in an agreed period: the months the tree period covers ("october to november"). Lever evidence is the playbook's answer for the months after the lever's most recent calendar event (start month and the next).
* The goal bar compares net revenue with the same weeks last year times (1 + target). The biggest drag is the formula part with the most negative euro effect against last year.

## Consequences
* A model edit in phase 2 re-renders the tree without code changes; an unbound box shows "planned".
* The why check on the panel can only explain changes that start inside the period's months; older causes show as normal variation or Associated.
