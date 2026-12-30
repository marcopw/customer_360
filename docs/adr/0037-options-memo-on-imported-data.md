# ADR 0037: Options memos on imported data, and roll-outs no test can tell

Status: proposed (Marco reviews in the PR that closes phase 3)

## Context

Issue #41 asks that examples/alder "gets an options memo without code changes". It did not: the import
dropped every lever (they named Kestrel's events and countries), so there was nothing to weigh. Giving
alder levers then showed two more gaps:

1. The test design counted customers from the customer list, which the data contract does not have.
   Every imported test had 0 customers.
2. In Austria a 5% price rise pays even at its low end (a roll-out), but on Associated evidence, and no
   test can tell an effect that small. The memo attached no holdout, so the critic (ADR 0034, rule 3)
   stopped the answer. Kestrel never hit this case.

## Decision

- `dataset.json` may hold `levers` and `economics`, in the strategy model's shape. `importModel` uses
  them and never Kestrel's. The import report gets an options memo per country for each role that may
  propose a lever there, read as the analyst. /import shows them, and the eval gate requires that alder
  gets memos and at least one recommendation.
- Without a customer list, the test design's customers are those who ever ordered in the country.
  Nobody's consent is known, so a lever that needs consent reaches no one.
- **A roll-out needs a holdout, not a test that can tell.** "Roll out" means the low end pays (Marco,
  2026-12-28), so the test isn't needed for the decision. Below Tested, such a roll-out keeps the
  default 10% random holdout on its reach, as its campaign plan already did (ADR 0035), and says so.
  Critic rule 3 now reads: "test first" needs a test that can tell; a roll-out below Tested needs a
  random holdout of at least 10% and the minimum group.

## Consequences

- A company can get options from its own levers by editing its import config.
- Without consent data, email levers on imported data are never recommended.
