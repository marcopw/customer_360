# 21. Weekly brief

**Status:** proposed

## Context
Phase 1 slice 6 (#20) asks for a weekly brief on the home page that shows exceptions only, at most three. It must be computed from the strategy model, like the driver tree, so it keeps working after a model edit or with other data.

## Decision
* `src/lib/strategy/brief.ts` checks the last complete Monday week before as-of. It checks every computable box of the strategy model, for all countries together and for each country (8 boxes × 4 scopes = 32 checks on the default model).
* A check is an exception when detect puts the week outside the mean ± 2 standard deviations of the 8 weeks before (ADR 0018). The brief uses detect's weekly rule, not the tree's period rule: one week against weekly variation.
* Per box, one item. The whole company wins over a country when both are outside. Otherwise the country with the largest deviation wins. The other countries that are outside are named on the item.
* A day with no rows in the shop order feed during the week comes first, as a data-quality item, because it makes the other numbers unreliable.
* Items are sorted by the size of the deviation, and at most three are shown. The card says how many checks were outside, so nothing is hidden silently.
* Each item links to the box in the driver tree (`/strategy?node=…&scope=…&weeks=4`), where the why check runs. A feed gap links to /quality.
* The pipeline writes the brief to `data/artifacts/weekly-brief.json`.

## Consequences
* The brief never names a cause. Causes come from the why check, which has evidence grades.
* With 32 checks at 2 standard deviations, about one false alarm a week is expected by chance. The three-item cap and the sort by deviation keep the noisiest ones at the bottom.
