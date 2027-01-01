# ADR 0048: Keep the questions asked, in Langfuse

Status: accepted (Marco chose "with the questions" on 2027-01-01)

## Context

Nobody could see how Ask does on the live site: which questions it refuses, which fail, what they cost. Vercel keeps
logs for an hour on its free plan. Until now the site stored nothing a visitor typed. Numbers alone would show that
something goes wrong, but not with which question.

## Decision

* Every question to Ask, for every engine, is sent to Langfuse (EU region, free plan) after the answer has gone out.
* **Sent:** the question, the plan or SQL, the outcome, a refusal's reason, rejected tries, the time, and the tokens and
  cost of every model call.
* **Not sent:** result rows, the text of an answer (a data steward's answer can hold customer names), an IP address, a
  cookie or anything else about the visitor.
* **Grouped per open page** (Marco, 2027-01-01): a random id, held in the page's memory only. It shows follow-up questions
  in order. A reload makes a new one, so a returning visitor is not recognised. The server accepts a UUID and nothing else.
* Email addresses, phone numbers, IBANs and Dutch postcodes in a question are masked first. Names can't be recognised.
* Ask shows a notice under the question box whenever this is on. Without both keys nothing is sent and no notice shows.
* It is one request in OpenTelemetry's format, without a package. Langfuse being down never changes an answer.

## Alternatives

* Counts only: keeps the old rule, but leaves guessing why an answer failed.
* Mistral's own monitoring: for Enterprise customers only.
* Own database: one more thing to run and secure for a showcase.

## Consequences

* The free plan shows 30 days. Deleting older data automatically needs a paid plan, so Marco clears it by hand if needed.
* The limit of 1,000 questions a day is per server instance.
* Questions about an earlier answer that the browser answers by itself (ADR 0045) are not seen.
