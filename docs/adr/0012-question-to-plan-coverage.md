# 12. Every grounded term is applied or refused

**Status:** accepted; the last point is extended by ADR 0041

## Context
ADR 0006 made the executor apply every slot of a plan or refuse. That checks the plan against itself, not the question against the plan. The deterministic planner could still build a plan that left out a word the question grounded: "revenue by region and country" became revenue by region, "how many orders were placed in Germany" became a count of customers, "how many customers have email consent" counted every customer, and "who is our most valuable customer" returned ten. Each answer passed validation because the dropped word never reached the plan.

## Decision
* **Coverage pass after planning** (`src/lib/agent/coverage.ts`). Every linked term must be represented by the plan: a metric in `metric`, a segment in `segments`, a value as a filter, a property in any slot (fields, grouping, filter, rank, operator measure, or the property behind the metric or a segment), a ranking as the rank or the operator measure, a class through any property the plan reads. Grammar words need no slot.
* **Relations:** a relation word counts as used when the plan reaches the class it leads to ("placed" with an order measure), or when the question names nothing else on that class, so it only connects words ("live in Eindhoven").
* **Abstain, naming the term.** If a term is not represented, nothing runs: the answer names the term and says the question asks for more than the plan can hold.
* **A named measure is not a customer count.** "How many" counts customers only when no measure is named. "How many orders" is the total of the order measure; if the ontology defines no such total, the agent abstains instead of counting customers.
* **Singular rank means one row.** "Who is our most valuable customer" ranks one customer; a named number still wins, and plural questions keep the ranking's default limit.
* **Model plans:** the linker cannot judge a model's plan, so the language-model path keeps one mechanical check: a customer count for a question that counts orders (and does not mention customers) is rejected before execution, and the model is told which metric to use.

## Consequences
* Golden questions A3 to A5 assert the singular rank, the named abstention for two groupings and the unchanged customer count. New ranking questions require the exact ordered id list.
* Questions that used to get a nearby answer now abstain until the ontology or the plan grows to hold them. Later slices add the metrics and plan slots that turn these abstentions into answers.
