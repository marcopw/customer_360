# ADR 0045: Questions about the previous answer are answered from that answer

Status: accepted (Marco, 2027-01-01)

## Context

"What was Mistral's exact answer" was treated as a question about customers and refused, because "exact answer" is not in
the ontology. The answer was still on the screen, in the browser.

## Decision

* The browser recognises three kinds of question about an earlier answer: its words, its query, and where its figures come
  from (`agent/recall.ts`). It answers them from the answer it already holds.
* Nothing runs: no query, no language model, no use of the daily AI budget. Nothing is sent or stored.
* Only whole sentences match, so a question about the data is never taken for one of these.
* A model that is named gets its own latest answer. Otherwise it is the latest answer in the chat.
* The model's words and the server's words are labelled apart (`modelWrote`), and a rejected wording is marked as not used.

## Consequences

* The word lists are finite (English, with a few Dutch forms). A phrasing outside them still goes to the engine.
* The chat is not kept after a reload, so neither is the earlier answer.
