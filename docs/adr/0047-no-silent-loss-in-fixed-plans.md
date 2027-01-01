# ADR 0047: A fixed plan may not silently lose a word, a unit or an "or"

Status: proposed (Marco reviews in the pull request)

## Context

On 160 new questions the ontology parser answered 51, and 14 of those were wrong without any sign of it. The coverage
check (ADR 0012) looks at linked terms only, so numbers, units and percentages could vanish. Two faults were in the
executor and could hit a language model's plan as well.

## Decision

* **Highest and lowest are looked up, never read off the list.** Months are listed by date, so "which month had the most
  orders" returned the first month. The same fix applies to the highest and lowest in a comparison of months.
* **`lowest` is a slot of top_group.** "Which country has the lowest open rate" used to return the highest.
* **Two values that exclude each other are rejected**, for every engine. "Amsterdam or Rotterdam" counted 0.
* **The parser must use every number.** An amount in euros only compares with a measure in euros. A percentage question
  may not end in plain amounts, and "fewer" or "more" needs something to compare with.
* **"Unknown" never wins** a highest or lowest group of customers, as was already so for orders.

Otherwise the parser declines and says that the question needs a query.

## Consequences

* The parser refuses some questions it used to answer wrongly. Without a language model those stay unanswered.
* The checks on numbers and units cover the parser only. A model's plan is not checked for them.
