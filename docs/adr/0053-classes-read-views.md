# ADR 0053: Classes in the ontology studio read governed views

Status: proposed (Marco asked for it on 2027-01-01 and reviews it in the pull request)

## Context

A class made in the studio could only bind properties to columns of `profile_summary`, one row per customer. ADR 0042
added safe views of orders, emails, tickets and web events, and checked SQL (ADR 0043) reads them, but the studio did not
offer them. Columns that were never copied to the summary, such as the reply time of a ticket, could not be used at all.

## Decision

* **A class can name a view** (`view`): orders, email events, support tickets, web events, or the new loyalty cards. A
  built-in class keeps the view it already had. Raw and staging tables stay out: they hold personal data and duplicates.
* **A property says how its rows become one value per customer** (`binding: "rows"`): the number of rows, a sum, an
  average, or the latest value of a column, and optionally only the rows with a given value ("solved" tickets).
* **Rows are brought down to one per customer before they are joined.** A plan still works on one row per customer, so
  filters, metrics, segments, rankings and groupings work unchanged and nothing can be counted twice.
* **Nothing posted by a browser becomes SQL.** View, column and calculation must be shipped ones, the value to narrow on
  must be a listed one and is a bound parameter. This is checked in the studio and again where the SQL is written.
* **Loyalty cards** is a new mart and view: enrolment date, tier, points and store. The card number is left out, because it
  identifies a person.

## Consequences

* A customer without rows counts 0, and has no sum, average or latest value.
* Orders leave out cancelled ones, as in ADR 0013, unless the property itself names a status.
* "Latest" is the most recent row that has a value. For loyalty cards that is the card with the last enrolment date.
* A property from rows has no period of its own ("tickets last month"). Checked SQL answers those questions.
* An average of a property that is itself an average counts every customer once, not every row.
* Ticket scores are read as delivered. A few lie outside 1 to 5, which the built-in CSAT leaves out.
