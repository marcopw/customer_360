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

* The word lists are finite (English, with a few Dutch forms). They are the free route, not the only one: see below.
* The chat is not kept after a reload, so neither is the earlier answer.

## Amendment (2027-01-01): a language model recognises every other phrasing

Status: accepted (Marco, 2027-01-01)

A list of phrasings does not scale. When an earlier answer is on the screen and Claude or Mistral is chosen, the model also
gets the tool `about_earlier_answer`. It only says what the question is about: the words, the query or the origin.

* **The model classifies, the browser answers.** The stored answer is shown, so the model cannot change a word or a figure.
  The server tells the model only that an earlier answer exists, not what it says.
* **The server checks the claim.** It is rejected when a plan can answer the question, or when a result is already there.
* **A wrong guess is one click to undo.** The card offers to ask it as a new question, and the tool is then left out.
* There is no separate call to classify: the tool sits beside `run_plan` and `run_sql`, and the loop stops once it is used.
* The fixed phrasings stay as the free and instant route, and as the only one for the ontology parser.

It costs one AI question. How often Mistral recognises these questions is not measured in CI, where no model is called.
