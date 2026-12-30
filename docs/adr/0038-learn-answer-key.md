# ADR 0038: The "did it work" answer key

Status: proposed (Marco reviews in the slice 4.1 PR)

## Context

Phase 4 (issue #56) measures campaigns against their random holdout. To score it, the data needs a
campaign whose true effect is known to be zero but which a naive reading would credit. Marco chose a
second run of the seasonal email in Germany (2026-12-30).

## Decision

- **CMP-DE-AUTUMN-26**, sent 28 September 2026 to subscribed German customers who had ordered before,
  read to 27 November. No extra orders are planted. The audience leans towards customers who order in
  the read window anyway (all of them, plus half of the others), so the treated group's orders per
  customer roughly double against the same number of days before. The random holdout rises the same.
- Germany has few subscribers, so this campaign holds out 40% (the Dutch one 20%). That keeps a
  "no effect" reading meaningful.
- The generator draws it from its own random stream, so the other stories' data does not change.
  It is in the event calendar, the exposures and the causal stories (`de-autumn-email-null`).
- `src/lib/strategy/learn-key.ts`: per campaign, the planted extra repeat orders per treated customer,
  the extra margin, the cost (one send per treated customer plus a month of the lever's fixed cost)
  and the ROI on margin only (Marco, 2026-12-30).
- Gate line "learn answer key": the Dutch planted uplift sits inside the treated-against-holdout
  interval; the German one is zero, its before-and-after reading rises by more than 20%, and its
  treated-against-holdout interval contains zero.

## Consequences

- Slice 4.2's measure operator is scored against this key.
- The German campaign is not in the seasonal email lever's past uses yet. Slice 4.4 adds measured
  campaigns to the evidence library.
