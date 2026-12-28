# ADR 0032: Options memo verdicts

Status: accepted (Marco, 2026-12-28)

## Context

Phase 3 (issue #41) asks "what should we do next?". Slice 3.2 sizes every lever a role may propose in a
country and recommends one. With small samples most estimates are wide: the low end of a range rarely
pays, and the one lever whose past use looks best (the loyalty points promotion) is a decoy whose use
overlapped the Belgian win-back programme. Marco chose to rank by the low end of the net value range, and
then, for the case where nothing is clearly profitable, three verdicts instead of "always test" or
"recommend nothing".

## Decision

The options memo (`src/lib/agent/options.ts`, intent `options`) gives every lever one verdict:

- **Roll out**: even the low end of the net value range pays.
- **Test first**: the low end does not pay, the central estimate does, and a randomised test can tell the
  expected change from zero (80% power, 5% significance, from the spread of net revenue per customer in
  the data). The holdout starts at 10% and is raised in steps up to 50%; each arm keeps at least 5
  customers. When one country is too small, the countries where the role may also propose the lever are
  pooled in, largest first.
- **Don't do it**: the central estimate does not pay, no test could tell, or there is no evidence that is
  not confounded. The memo says why and what evidence is missing.

Net value is contribution at the model's gross margin less the lever's cost over three months.
Euro nodes (revenue per order) count as price, the rest as volume, so a price rise is mostly margin.
Roll-outs rank by the low end, tests by the central estimate. The memo recommends the first roll-out,
else the first test, else nothing.

A past use is **confounded** when another event in the same country overlaps it. It is then left out of
the estimate. A random holdout is read on its own exposures and is never confounded.

Simulate now counts each send of a contact lever: a holdout reads the extra orders of one send, so three
monthly sends add three times that. Effects read against other countries stay a level change while the
lever runs.

## Consequences

- The eval gate checks the memo against the what-next answer key (ADR 0030): D1 and D2 recommend testing
  the seasonal email, D3 recommends nothing, and the decoy is never recommended.
- `designTest` is the first part of slice 3.3 (test design); duration and review date follow there.
