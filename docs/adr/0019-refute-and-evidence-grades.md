# 19. Refute and evidence grades

**Status:** proposed

## Context
Phase 1 slice 4 asks for operator `refute` and evidence grades on answers. A why answer may name a cause only from the event calendar, and only after the cause survives a placebo period, an unaffected comparison country, and a data-quality check.

## Decision
* **Why** is a `diagnose` plan. It needs a strategy node and an agreed period. A feed day with zero delivered rows in that period is reported as a data-quality issue. A move smaller than 10% against the previous period is normal variation, and no cause is named.
* **Refute** tests one calendar event. The placebo is the previous period against the period before that: the earlier move must be under half the asked move, or in the other direction. The comparison passes when the event's country has the largest relative move in the asked direction. A day with zero feed rows fails the data-quality check.
* Candidate events overlap the period, or start up to 31 days before it. The kind must match the node. A country-specific event that passes refute ranks first.
* Grades: Observed when no cause is named, Associated when a candidate fails refute, Supported when refute passes, Tested when the NL campaign holdout also shows a higher treated repeat rate. A grade above Associated requires every refute check to pass.
* Why answers read order dates, the event calendar, daily feed volume and campaign exposures. Detect and decompose stay on Monday weeks.

## Consequences
* Named months used by the why questions are agreed periods. Bare "may" is not a period.
* The weekly brief stays in slice 5.
