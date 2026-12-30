# ADR 0035: Decision log and campaign plans

Status: proposed (Marco reviews in the slice 3.5 PR)

## Context

Slice 3.5 of issue #41: a person picks an option from the memo (ADR 0032) and gets a campaign plan; an
approver decides; the log keeps what was chosen and why. Plan and approve only: nothing is sent. Like
the strategy studio (ADR 0027) it runs without a database or sign-in.

## Decision

- `src/lib/strategy/decisions.ts`: plain functions over a key-value store (localStorage key
  `c360.decisions.v1`), tested without a browser.
- **Campaign plan:** from the option's test design (ADR 0033): audience per country (reached and held out
  at random), holdout share, success metric, start and review date, the expected net range and what the
  test expects and can tell. A roll-out on Tested evidence without a design keeps a 10% holdout on its
  reach. A "test first" option without a test that can tell gets no plan.
- **Roles:** only a role the lever lets propose may log a decision; only a role it lets approve may
  approve or reject it, once. Roles are the simulated role picker, as everywhere else.
- **The log** records the option, the alternatives with their verdicts and reasons, the reason the
  person typed, the evidence grade and what was left out as confounded, the prediction, the plan and
  the strategy model version. JSON export and import; invalid entries are left out on import.
- /strategy has three tabs: Tree, Options (pick an option there) and Decisions (approve or reject).

## Consequences

- Phase 4 (learn) reads the log: at the review date the prediction is compared with what the holdout shows.
- The log is per browser. A shared log would need a database and sign-in, which phase 3 rules out.
