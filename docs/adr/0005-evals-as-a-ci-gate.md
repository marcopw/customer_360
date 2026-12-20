# 5. Golden-question evals as a CI gate

**Status:** accepted

## Context
Ontology edits are product changes. Without measurement, a well-meant synonym can silently break other questions.

## Decision
Maintain golden questions across eight capabilities (64 since the governed agent upgrade; 43 when this was written) with reference answers computed independently from the golden profiles. Run them for every shipped ontology on build, live in the UI on custom versions, and in CI via `npm run evals`, which fails below 90% or on any governance failure.

## Consequences
* The Ontology Studio shows fixed and broken cases for every saved version.
* One deliberate gap (Q43) stays in the set to demonstrate the improve-and-measure loop.
