# ADR 0033: Test design

Status: proposed (Marco reviews in the slice 3.3 PR)

## Context

Slice 3.3 of issue #41 designs the test that a "test first" verdict (ADR 0032) asks for: the metric, the
holdout, the customers per arm, how long it runs and when to review it. The options memo only checks
that some test could tell; this designs the one to run.

## Decision

`src/lib/agent/test-design.ts`, intent `test_design` ("Design a test for the seasonal email in Belgium"):

- **Metric:** the lever's own node per customer when that node is a count (repeat orders for an email),
  otherwise net revenue per customer (a price change moves order value, not a count).
- **Expected change:** the central estimate of the lever's past uses that are not confounded, per month
  of the test. A holdout effect is per send; a level effect scales with the node's own baseline.
- **Spread:** the metric's variance per customer in the data, over a window as long as the test.
- **Power:** a design can tell when 2.8 standard errors (5% significance, 80% power) fit inside the expected change.
- **Choice:** durations of 1 to 6 months and holdouts of 10% to 50%, each arm at least 5 customers. Of the
  designs that can tell, the one that holds out the fewest customer-months wins.
- **Too small:** it says so with the numbers (what the best design could see against what is expected), then
  pools the other countries where the lever may run, largest first, or says "not enough customers to tell".
- **Dates:** the test starts the day after the data's as-of date; the review date is its end.
- Only a role that may propose the lever may design its test (policy lever-scope).

## Consequences

- The eval gate checks: the Dutch seasonal email is testable alone, the Belgian one only pooled, the German
  price rise not at all, and the decoy has no clean evidence to size a test for.
- The options memo now uses this design for its "test first" check (it replaces the memo's own check on
  net revenue per customer over three months from ADR 0032), so the memo and the design always agree.
  The Options tab shows the full design under each "test first" line.
