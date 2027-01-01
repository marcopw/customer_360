# ADR 0046: A shorter prompt, reused by the provider, and a cost per question

Status: proposed (Marco reviews in the pull request)

## Context

Every model call sends the same instructions: about 14,600 tokens, and a question needs two or three calls. Over a
quarter was a list of every month and pair of months a plan may use. Nothing was cached at Mistral, and nobody could
see what a question cost. The daily budget counted a cached token like a new one.

## Decision

* **Periods are a rule, not a list.** The catalogue gives the fixed windows with their dates and explains month names.
  A model sends only the label. The server fills in the dates from the calendar module, and any other window is rejected
  as before.
* **Mistral gets a cache key**: a hash of the instructions. Questions with the same instructions share it. It holds no
  question, user or customer.
* **Every model call is counted**, also when a later call fails. The trace and the server log show tokens read, read
  from the cache and written, with a price where it is known. The log never holds the question.
* **The daily budget weighs tokens by cost**: cached 0.1, written 5, as Mistral and Anthropic price them. A Claude cache
  write costs 1.25 and is counted as 1.

## Consequences

* A cache hit is likely, not guaranteed. The saving must be read from the trace on the live site.
* The price in the code is a copy of Mistral's price list and can go out of date. The provider's invoice decides.
* Editing the ontology in the Studio changes the instructions, so the first question after it is not cached.
