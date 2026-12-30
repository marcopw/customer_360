# ADR 0034: What-next critic

Status: accepted (Marco chose fixed rules only, 2026-12-28)

## Context

"What next" answers (the options memo, ADR 0032, and the test design, ADR 0033) recommend actions that
cost money. Slice 3.4 of issue #41 asks for a check before such an answer is shown. Marco chose
deterministic rules, not a second language model as judge.

## Decision

`src/lib/agent/critic.ts` runs four rules on every options and test design answer, in the executor,
before the answer leaves the server:

1. **Figures trace:** every number in the text is a computed value of the answer (net values, costs,
   reach, test sizes, dates) in any rounding, or a fixed setting (80% power, 5% significance, the
   gross margin, the 3-month horizon, the 6-month test limit).
2. **No overclaim:** below Tested evidence the wording may not promise an outcome ("will grow",
   "guaranteed", "proven", "certainly", "risk-free"). A test design always counts as below Tested.
3. **A recommendation below Tested has a test** that can tell its effect. So a roll-out on Associated
   evidence now carries a random holdout in the memo.
4. **No option breaks a limit:** the recommended lever is one the role may propose, its size is within
   the country's limit, and a test only pools countries where the lever is in scope, with a holdout of
   at least 10% and at least 5 customers per group.

An answer that breaks a rule is not shown. The person gets "The what-next check stopped this answer"
with each finding, and the trace shows a Critic step either way. A model's retelling of a what-next
answer (ADR 0031) runs rules 1 and 2 as well, and a retelling that fails them is rejected visibly.

## Consequences

- The eval gate seeds six overclaims into real answers (an invented figure, a promise on Associated
  evidence, a roll-out without a test, a size beyond the limit, a role without the right, a holdout
  below the minimum). All six must be caught, and the real memo and test design must pass.
- New wording in the memo or test design must use values that are on the answer, or the critic stops it.
