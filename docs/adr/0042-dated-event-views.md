# ADR 0042: Dated views of email events, support tickets and web events

Status: proposed (Marco reviews in the pull request)

## Context

"Who bought within two weeks of opening an email" needs the date of each open. The role views only held a total per
customer. The dated events sat in staging, next to names, addresses and phone numbers, which only stewards may read.

## Decision

* Three marts, `email_events`, `support_tickets` and `web_events`, with a view for every role. One row per source event
  that passed the contract checks, linked to the golden profile.
* **Personal columns are left out, not masked**, for every role: contact details, and the source systems' own ids of a
  person (subscriber, requester, device).
* **A date and a moment.** Each row has a day for filters and a moment (`event_at`, `ordered_at`, `opened_at`), because a
  customer can open an email and order on the same day, and only the time says which came first.
* **Every row is kept.** An event nobody can be linked to has no `profile_id`, so totals match the source.
* **The ontology describes them** (`ontology/views.ts`): what a row is, each column and its values, and the relation that
  connects it to Customer. Taking that relation out of an ontology takes the view away from questions.
* A posted ontology can remove a view, never add one or a column: only shipped views count. An ontology saved in a
  browser before this change gets the shipped views.
* "Opened an email" is a segment, so the parser no longer reads that question as a request for email addresses.

## Consequences

* Analysts can now see that a customer id opened an email on a date. That is the same id and kind of fact they already
  see for orders.
* The Unverified SQL option and the SQL page list the new views as well.
