# ADR 0036: Run the plan, do not offer it

Status: proposed

## Context

Mistral described the audience of a campaign and asked "Would you like me to fetch the customer list?" without
running a plan. The tool is optional for the model, and nothing noticed that no plan had run. The user said "Yes"
and got "Could you please clarify your question?", because the browser only sends back the last *answered*
question (ADR 0009), and there was none.

## Decision

* The model is told to run the plan in the same turn and not to end with an offer.
* If it still runs no plan, the ontology parser plans the question. The parser only returns a plan when every word is in
  the ontology, so this cannot answer a different question. The answer says that the parser planned it.
* If the parser cannot plan it, and the model offered to run something, the model is asked once more to do so. Mistral
  must then call the tool. A follow-up skips the parser, which cannot see the previous turn.
* A bare go-ahead ("yes", "ok, go ahead") after an unanswered question is that question asked again, on every engine.
  The browser sends the earlier question back; the server stores nothing. The model's earlier wording is not sent,
  because it may contain personal values (ADR 0008).

## Consequences

* An offer costs at most one extra model run. Honest abstentions cost nothing extra.
* A go-ahead is recognised from a fixed list. Any longer reply is a new question, as before.
