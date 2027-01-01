# ADR 0043: Checked SQL for questions no fixed plan can hold

Status: proposed (Marco asked for it on 2026-12-30 and reviews it in the pull request)

## Context

"What percentage of customers bought within two weeks of opening an email" uses only words the ontology knows, but a
fixed plan has no slot for one event after another. A slot for every shape would never end. The Unverified SQL option
(ADR 0007) could answer, but it knows nothing of the ontology: it would make up its own "high value customer".

## Decision

A language model gets a second tool, `run_sql`. It writes one SELECT, and the server decides whether it runs. A fixed
plan still comes first: a question the parser can plan is sent back to `run_plan`. When no plan fits, checked SQL runs
without asking the user, and the answer carries its own label.

**The model says where a definition goes, the ontology says what it is.** Defined terms are placeholders:
`{{segment:high_value}}`, `{{ranking:least_valuable}}`, `{{metric:order_revenue}}`. The server fills them in, so a change
in the Ontology Studio changes the answer.

Five checks run on the syntax tree from DuckDB's own parser (`agent/checked-sql`):

1. **Defined terms.** Every segment, ranking and measure the question names is there as its placeholder, where it narrows
   the result: not in a comment, an OR, or an outer join. What a view records itself (an open, an order) may be read there.
2. **Views and columns.** Only the views of ADR 0042. They are put in front of the query with only the listed columns, so
   names and contact details do not exist for it, for any role. Functions are on an allowed list; anything the walk does
   not know is refused.
3. **Joins.** On the customer key, as the ontology relates the views. A sum or count over rows that a join repeats is
   refused.
4. **Percentages.** The SQL may not divide. The model names a part, a whole and what the whole is; the server divides. The
   answer always shows the base.
5. **Small groups.** A breakdown carries its number of customers, and groups under the policy's minimum are hidden. An
   audience keeps only customers with consent.

**What the user sees:** the label *Checked SQL*, how the question was read, the definitions with their meaning, the
model's choices, the dates, and the SQL. "After 2 weeks" has two readings, so the likelier one is the answer and the other
stands beside it. A word that judges without a measure ("popular") is not guessed: the model offers precise questions.

**Reading a plan's failure.** A plan that ignores "within two weeks after" is sent back. If the model stops without trying
SQL, it is asked once more, but not when the question needs a term the ontology lacks.

## Consequences

* A right query can still answer the wrong question. The checks cover definitions, columns, joins, percentages and
  policies, not intent. That is why the reading and the choices are always shown, and the confidence is lower than a plan's.
* Some valid SQL is refused (dividing, recursive queries, joining on a date). The reason goes back to the model, which has
  two more tries.
* Only Mistral and Claude can do this. The parser says so when a question needs it.
* A checked SQL answer can't be the start of a follow-up question yet: a follow-up builds on a plan.
* The eval gate has a fixed answer key (`evals/checked-sql.ts`): two questions worked out from the source rows, and 17
  attempts to get round a check. It tests the server. How well a model writes the SQL is not measured in CI.

## Amendment (2027-01-01): reading the figures in a result

The wording check compared a model's figures with the result as JSON text. Numbers next to each other in a row
("861,326,104") were read as one number, so correct figures were rejected. The check now reads every cell on its own.
A model's wording that is not used stays readable under the answer, marked as not used.
