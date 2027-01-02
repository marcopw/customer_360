# ADR 0060: A menu of seven that follows the work

Status: accepted (Marco agreed to the shorter menu on 2027-01-02)

## Context

The menu listed every screen in the groups of the architecture map. On a laptop six entries, Ask among them, fell below
the edge. Every page opened with the numbered questions it answers, and the ontology level could be switched anywhere,
which makes the app worse on purpose.

## Decision

* **Seven entries:** Today, Customers, Audiences, Goal, Ask, Data and About this project. Goal, Data and About open into
  their own screens. `MENU` in `src/lib/architecture.ts` holds it, and a test checks that every screen has
  exactly one place.
* **Goal** opens into Scorecard, Driver tree and Plan, which replaces the four strategy entries of ADR 0055. Setup opens
  from "Change the goal".
* **Data is closed by default.** Definitions holds four screens as tabs: Ontology, Data models, Knowledge graph, Policies.
* **The data and model cards** moved from Governance to About this project.
* **The level of the definitions** is chosen on Definitions, Ask and Evals. Elsewhere the app only says when other
  definitions than the standard ones are in use, with a way back.
* **The "Answers" line is gone.** The eight questions and their screens are on The story.
* The capability groups stay for the architecture map, which is about how the app is built.

## Consequences

* The driver tree and the data screens are one more click away from elsewhere in the app.
* No address changed, so old links still work.
* Which question a screen answers is no longer visible on that screen.
