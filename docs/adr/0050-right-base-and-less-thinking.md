# ADR 0050: A percentage keeps its whole base, and Large 4 thinks less

Status: proposed (Marco asked for both fixes on 2027-01-01; the lower thinking level still has to be measured)

## Context

On 1 January 2027 Marco had 20 questions asked on the live site with Large 4. 15 went well. Two problems came up:

* "How many customers ordered within 7 days after opening an email?" gave 100% (73 of 73). The right base is the 796
  customers who opened an email: 9.2%. The model's `JOIN` had already dropped everyone who did not order.
* Four questions reached the 50-second limit. Langfuse shows why: each had one or two model calls that wrote 2,000
  tokens, the output limit, in about 20 seconds. Large 4 always thinks first, and Mistral's default level is the
  highest ([release note](https://docs.mistral.ai/resources/release-notes/2026-10-29-mistral-large-4-reasoning-effort-update)).
  The thinking most likely used up the limit before an answer came. The same happened to the retelling of a strategy answer.

## Decision

* **The server checks the base.** Checked SQL is rejected when the base of a percentage counts customers in a join that
  already demands a row on the side the percentage is about. That includes a `LEFT JOIN` that a condition in `WHERE`
  turns into an inner join. The reason tells the model how to rewrite it.
* **Large 4 gets `reasoning_effort: low`**, the lowest level it accepts. Other models get no setting.
* **No call for words nobody sees.** Once a checked percentage is ready, the model is not asked for its own wording.
  The server's words were always shown for these, so that saves one call.

## Consequences

* The scores in ADR 0049 were measured at the highest level. At `low` the answers can be better or worse. Measure
  before merging.
* The check sees counts of customers in one query. A base that an earlier subquery already made too small is not seen.
* "What Mistral wrote" is no longer available under a checked percentage.
