# 19. Refute and evidence grades

**Status:** proposed

## Context
Phase 1 slice 4 asks for operator `refute` and evidence grades on answers. A why answer may name a cause only from the event calendar, and only after the cause survives a placebo period, an unaffected comparison country, and a data-quality check.

## Decision
* **Why** is a `diagnose` plan. It needs a strategy node and an agreed period. A feed day with zero delivered rows in that period is reported as a data-quality issue. A volume question whose previous calendar month contains such a gap is also reported as data quality, because the gap can look like a rise. A move smaller than 10% against the previous period is normal variation, and no cause is named.
* **Refute** tests one calendar event on the scope the question asked for. The placebo is the previous period against the period before that: the earlier move must be under half the asked move, or in the other direction. The comparison passes when the event's country has the largest relative move in the asked direction. An unscoped question names a country event only when that country carries more than half of the total change. A day with zero feed rows in the asked period fails the data-quality check.
* A candidate is a change: it starts in the period or up to 31 days before it, or it ends in the period. An event that was already running through the comparison period is not a candidate. The kind must match the node.
* Grades: Observed when no cause is named, Associated when a candidate fails refute, Supported when refute passes, Tested when a campaign with exposures has a treated-minus-holdout repeat difference whose 95% interval excludes 0. A grade above Associated requires every refute check to pass.
* A refute whose country does not match the event says the event does not apply.
* Why answers read order dates, the event calendar, daily feed volume and campaign exposures. Detect and decompose stay on Monday weeks.

## Consequences
* All twelve month names are agreed periods, with the as-of year once that month has started. "X and Y" and "X to Y" are ranges. Bare "may" is not a period.
* The weekly brief stays in slice 5.
