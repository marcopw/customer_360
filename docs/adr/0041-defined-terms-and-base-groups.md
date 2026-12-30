# ADR 0041: Defined terms are used as defined, and a percentage names its group

Status: proposed (Marco reviews in the pull request)

## Context

Marco added a ranking for his least valuable customers and Ask sorted on something else. The model's plan had no field
for a ranking, so its id was silently dropped, and nothing compared a model's plan with the words of the question: a plan
could also filter "high value" at € 1.000 when the ontology says € 1.500. Percentages always divided by all customers, so
"what percentage of champions contacted support" gave 4.6% instead of 42.6%. ADR 0012 left the model's plans almost
unchecked, because "the linker cannot judge a model's plan". It can judge this much.

## Decision

* **A plan names a ranking by id.** Property, order, default length and group come from the ontology. The answer shows
  "Ranking used" with its definition, on both engines.
* **A ranking can carry conditions**: who may be ranked. The shipped *Least valuable customers* only ranks customers who
  have ordered. Without it, the 404 prospects would fill the list.
* **Every segment, metric and ranking a question names must be used as defined** (`llm/named-terms.ts`). A model's plan
  that ignores or rebuilds one is sent back with the definition and the id. The same condition written as a filter counts
  as the definition; another threshold does not.
* **A percentage of a named group carries that group** in the plan slot `base`. The selection lies inside it and it is
  the total. Without `base`, the percentage is of all customers, as before. If the group can't be told from the
  condition, the question is refused.
* **A refusal names the real limit.** Words the ontology lacks are reported as unknown, with the Ontology Studio.
  Words it knows but the plan cannot hold, and words that only order events ("after", "within"), are reported as a limit
  of the plan. No synonym would fix those.
* **A total is never shown for an average.** *Average orders per customer* is a metric now. An average the ontology does
  not define is refused.

## Consequences

* Rankings saved before this change have no conditions and rank every customer, as they did.
* The check reads words, not intent. A model can still misread a question that names no defined term; the plan in plain
  words stays the place to see that.
