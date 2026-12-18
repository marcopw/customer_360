# 7. Operators in the plan, an opt-in unverified answer, and requirement proposals

**Status:** accepted

## Context
"Show me the difference in avg lifetime value for the top 10% customers in each region" was refused, and Mistral answered it by passing off the High value segment (lifetime value of €1,500 or more, about 21% of customers) as "the top 10%". A percentile is not a business definition but a computation, so it does not belong in the ontology as a term.

## Decision
* **Operators live in the plan grammar, nouns in the ontology.** `share` keeps the top or bottom X% of customers by a numeric ontology property, overall or within each group (like `PERCENT_RANK`, keeping the first ceil(n × X%) by value, ties by id). `compare: "spread"` adds each group's difference from the overall value and the gap between the highest and lowest group. Both are slots in the intent contracts of ADR 0006, so they are typed, validated and must be applied, or the answer is refused.
* **Unverified SQL is opt-in per question.** After an abstain, a visitor can ask a language model to write its own SQL over the masked views of their role. The answer is shown in a yellow box marked Unverified, with the SQL visible and the warnings listed. It uses the shared AI budget, never counts towards the evals, and is not offered after a policy refusal.
* **Missing requirements become GitHub issues.** "Propose as a requirement" opens a prefilled issue (question, reason, missing terms or operators) in the visitor's own GitHub account. The site stores no visitor data.

## Consequences
* Golden Q47 is now answered and checked on metric and grouping; Q48 (a period comparison) must still be refused because profiles have no time dimension.
* Proposals only work once the repository is public, and visitors need a GitHub account.
* The unverified path can be wrong in ways the grounded path cannot; the label, the visible SQL and the number check on the wording are the only safeguards.
