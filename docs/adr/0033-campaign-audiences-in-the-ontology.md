# ADR 0033: Campaign audiences live in the ontology

Status: proposed

## Context

"Whom to send the welcome offer" was answered with 91 new customers. The welcome offer is for prospects.
The rule that says so (R10 in `src/lib/profile/nba-rules.ts`) was applied when profiles are built and shown in
the audience builder, but the ontology did not contain it. The language model therefore had no definition of the
welcome offer, inferred one from the name, and every check passed: the plan was valid, only its meaning was wrong.

## Decision

* Every action in the next best action catalogue is a **campaign audience**: a segment in the governed ontology
  with `campaign` set to its rule id. Its conditions are the rule that fired and, where the rule has one, the
  lifecycle stage. The rules stay the single source; the wording is generated from them.
* Ask, the audience builder, the Ontology Studio and the MCP server all read these segments. The builder lists them
  apart from the plain segments. An answer names the campaign and the segment behind it.
* When a question names a campaign, a model's plan must use that campaign's audience and may not add a segment that
  excludes it. Otherwise the plan is sent back before it runs.
* Levels 1 and 2 do not have campaign audiences, so the gain shows in the evals.

## Consequences

* A prospect who left items in a basket is due the abandoned basket reminder (R9), not the welcome offer (R10).
  The welcome offer audience is therefore smaller than all prospects.
* The check works on names the ontology knows. A campaign described in other words is still left to the model, with the
  catalogue's instruction not to guess. Adding a synonym in the studio closes such a gap.
* A new rule needs an entry in `CAMPAIGNS` in `src/lib/ontology/versions.ts`; a test fails without it.
