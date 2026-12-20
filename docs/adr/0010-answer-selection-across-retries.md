# 10. Answer selection across plan retries

**Status:** accepted (2026-12-19: a retry that drops part of a rejected plan is refused, not warned about)

## Context
Mistral was asked "How many customers in percentage vs the total comprise 20 percent of revenue in north holland" and answered **245**, the number of all customers in Noord-Holland. Its trace went the right way:

1. A group plan with a top-20% operator and `compare: spread`, refused because the comparison could not be applied.
2. The same question as "top 20% of customers by revenue" (49 customers), without the comparison. Answered.
3. A bare customer count in Noord-Holland (245), most likely the total behind the percentage. Answered.

Then it ran out of its 3 rounds before writing an answer, and the engine showed the result of whichever plan ran last. Two gaps let that through:

* The coverage check (ADR 6) compares a result with its own plan. Nothing compared plans with each other, so a looser retry passed.
* The headline was the last tool run, not the run that answers the question.

The right reading is a Pareto question: 9 customers (3.7% of 245) make up 20% of revenue in Noord-Holland. The `pareto` intent and the prompt line that tells "X% of customers" from "X% of revenue" come with ADR 9; production did not have them yet.

## Decision
* **Headline = the most complete answered plan.** A plan that has the same intent and metric as another answered plan but a strict subset of its parts (filters by property, segments, grouping, operators, comparison, ranking) is a supporting number, never the answer.
* **A retry may fix, not loosen.** If the shown plan leaves out a part of an earlier rejected plan, the agent refuses, as the coverage check does for one plan. Correcting a filter value or replacing an id the ontology doesn't have is a fix, not a drop.
* **Out of rounds is said out loud.** When the model writes no answer, the notice says the executor's answer to the most complete plan is shown.
* Rounds go from 3 to 4: room for one fix, one supporting plan and the written answer.
* The model's wording may quote numbers from supporting plans (the total behind a percentage); the number check allows them.

## Consequences
* Some questions that used to get a nearby answer are now refused, when the model's only answer came from dropping part of its first plan. That first plan can itself have been wrong (here, `spread` was not what was asked), so this errs on the side of refusing.
* One more model round can be used per question (cost cap unchanged per request).
