# ADR 0044: "Not defined" is a claim the server checks

Status: proposed (Marco reviews in the pull request)

## Context

"Show email engagement metrics of the last 5 campaigns" was refused: the model said "last 5 campaigns" is not defined and
sent the user to the Ontology Studio. "Last 5" is a sort and a limit, and campaigns are in the email events. Checked SQL
(ADR 0043) could answer it, but a model that stopped without a tool call was only asked again when the parser had seen a
sequence word such as "after". The parser itself also called "last", "click" and "device" unknown terms.

## Decision

* **Three kinds of words, not two** (`agent/data-words.ts`): business terms the ontology defines, words that only say how to
  query (last, latest, both, not), and words the dated views hold (click, device, items). Only a word in none of them can be
  missing.
* **A model that gives no answer is asked once more, always.** It must write the query, or call `report_missing` with
  the words of the question it is about. The server checks that claim and sends a false one back with the reason.
* **After a false claim, only the query tool is left** for one last try. If that fails too, the answer says that no query
  passed and that nothing is missing. The model's own "not defined" is not shown.
* **A query that was rejected gets one more try** in the same way, with the reason.
* The prompt says that sorting, limits and dates are never definitions, and that a broad request ("engagement metrics")
  asks for the usual figures.
* The parser says that such a question needs checked SQL, and no longer sends the user to the Ontology Studio for it.
* "How many emails did we send" is no longer read as a request to send.

## Consequences

* An honest "we don't have shoe sizes" costs one more model call.
* The word lists are English and finite. A word outside them is treated as possibly missing, so the claim stands.
* The words "popular" and "engaged" still lead to a choice of readings (ADR 0043).
