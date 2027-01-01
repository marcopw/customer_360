# ADR 0052: Timeline events open to recorded facts, not to causes

Status: proposed (Marco reviews the details in the pull request)

## Context

The unified timeline showed one line per event. It kept only the first web event of a day, which never has a
category, so a visit said "mobile" and a second visit that day was lost. It stopped at 30 events without saying so.

## Decision

* **An event opens in place** and shows what the source system recorded: a visit's steps, an order's items, discount
  and store, a ticket's status and first response time, an email's send time.
* **A visit ends after 30 minutes without activity**, per account and device. The source has no session id.
* **Unopened emails are on the timeline.** An email is only called unopened when its campaign records opens at all.
* **Every event is listed**, with the total above the list.
* **No cause and effect.** An event never says it led to another. The synthetic events are mostly generated
  independently: 10 of 881 checkouts have an order in the same category within three days, and almost half of the
  clicks come before the open.

## Consequences

* The timeline holds no product names, pages, search words or ticket texts, because the sources have none.
* "This email led to this order" needs such patterns in the data first.
