# ADR 0040: Evidence library

Status: proposed (Marco reviews in the slice 4.4 PR)

## Context

Slice 4.4 of issue #56: a measured campaign should change what the co-pilot recommends next. Marco chose
(2026-12-30) to keep the library in code, the same for every visitor, not in the browser.

## Decision

- `src/lib/strategy/evidence-library.ts` lists measured campaigns: event id, lever, country, the as-of
  date it was measured on and the finding in words. A new measured result is added there by a PR.
- **A result applies to the country it was measured in.** Simulate, the options memo and the test design
  read a library entry as a past use of its lever, for that country only.
- **A country's own holdout test comes first.** When a lever has a past use against a random holdout in
  the country asked about, that test alone sets the estimate; past uses in other countries are left out,
  and the trace says so. Elsewhere nothing changes.
- A holdout reading with a negative central estimate keeps its own low end (it was clipped at zero, so
  the point fell below its range). A positive reading is still clipped at zero, as before.
- The memo says when a "don't do it" rests on the country's own test.
- **Prediction against outcome** on the Decisions tab: once a decision's review date has passed, a
  campaign of the same lever in the same country, sent on or after the plan's start and measured against
  its holdout, is set against the prediction (net margin after cost, inside or outside the predicted
  range). With none, an approved decision shows "review due". Before the review date, an earlier measured
  result of that lever in that country is shown as what is already known.
- Gate line "evidence library": each zero-effect entry makes its lever "don't do it" in its country, on
  the country's own test, while the decision answer key D1-D3 still holds.

## Consequences

- In Germany the seasonal email moves from "test first" (central €3.475 from Dutch and Belgian past uses)
  to "don't do it" (central −€5.284 from the German test). Belgium and the Netherlands are unchanged.
- Visitors can't add results; the review dates of decisions logged at the data's as-of date fall after it,
  so in the demo the outcome view shows earlier results unless a log is imported.
