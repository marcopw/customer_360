# ADR 0039: Measure operator

Status: proposed (Marco reviews in the slice 4.2 PR)

## Context

Slice 4.2 of issue #56: "did it work?" for a campaign, scored against the learn answer key (ADR 0038).

## Decision

- New intent `measure` with one slot, the campaign's event id (`cause`, as refute uses it). Questions
  such as "did the Dutch spring email work?", "what was the ROI of the autumn email?" and "did it pay
  off?" plan it. A campaign is named when every distinctive word of its calendar name is in the
  question; a country, if named, must be the campaign's own. Why questions don't plan it.
- **Only against a random holdout.** Repeat orders per exposed customer, treated against holdout, from
  the send for 61 days (as simulate reads past uses), cut at the as-of date and marked "still running".
  A campaign without a holdout gets no uplift claim, and the answer says why.
- **Euros and return:** the uplift times the treated customers times their net revenue per order in
  the window, at the model's gross margin. Cost: one send per treated customer plus one month of the
  lever's fixed cost. The lever is the one that lists the campaign as a past use, else the email lever
  for its country. Return is on margin only: (margin - cost) / cost (Marco, 2026-12-30).
- **Four verdicts:** worked (the interval is above zero, Tested); hurt (below zero); no effect (the
  interval contains zero and either the central estimate is not above zero or even the high end would
  not pay for the email); inconclusive (it contains zero but an effect that pays is still inside it).
- For "no effect" the answer also shows the naive reading when the treated group rose against the same
  number of days before the send, and says that rise was not the email.
- Gate line "measure vs learn answer key".

## Consequences

- The Dutch spring email reads "inconclusive": its 61 held-out customers can't separate the planted
  0.146 from zero. That is honest, and the test design (ADR 0033) says how big a test would tell.
- Slice 4.4 feeds measured campaigns into the lever estimates.
