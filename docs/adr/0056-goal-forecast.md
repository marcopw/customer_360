# ADR 0056: The goal forecast is simple, replayed and shown with its range

Status: proposed (Marco asked for the rest of the strategy proposal on 2027-01-02 and reviews the details in the pull request)

## Context

The scorecard had a target but could not say whether it would be met. There are three years of data and about
130 orders a month, which is too little for a model with many settings.

## Decision

* **Method** (`src/lib/strategy/forecast.ts`): each coming month is last year's month plus half of the growth of the last
  six months, and that growth fades by a tenth a month. The method was picked after comparing a few, so its replay is
  somewhat flattering.
* **The range is the largest miss of a replay**, either way. The same method runs on up to twelve earlier periods of the
  same length and sees only the data of that day. With fewer than three periods there is no forecast.
* **The range decides the status.** On track: the whole range clears the goal. At risk: the goal falls inside it. Off
  track: the whole range falls short.
* **At risk or off track asks for a decision**: weigh a lever, change the goal, or accept the gap with a reason. Only an
  approver can accept. It holds until the data, the model version or the status changes, and stays in the browser.
* **All countries together only.** A month in Germany was off by about a third.
* **Planned campaigns are not in the forecast**, because their effect is not measured yet.
* **The eval gate replays it** on every change. The average miss has to beat repeating last year's figures, and no period
  may miss by more than 15%.

## Consequences

* The replayed periods overlap, so the range is a practical bound and not a confidence interval. The screen says so.
* An imported dataset gets a forecast only when it has enough history and its goal period falls in its own dates.
