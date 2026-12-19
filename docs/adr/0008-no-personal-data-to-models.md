# 8. No personal data goes to a language model, for any role

**Status:** accepted

## Context
Tool results went to Claude or Mistral as they were shown to the user. For the steward role, mask_pii does not apply, so real names, emails and phone numbers reached the model provider. The unverified SQL path ran the model's queries on the steward's unmasked views too.

## Decision
* The executor records every personal value (properties tagged `pii` or `sensitive`) that an answer shows, masked or not.
* Before a tool result goes to a model, those values are replaced by placeholders such as `[[personal_1]]` (`src/lib/agent/llm/redact.ts`). The map stays on the server for that request. After the model answers, placeholders are swapped back into its wording with the values the user's role may see. The number check then runs on the restored text.
* Unverified SQL: the model only sees the masked analyst views, and the masked cells are replaced by placeholders too. The user's table comes from running the same query on their own role's views.
* Counts, sums, averages, groups and customer ids are not personal, so the model still sees them and can answer questions about personal data in aggregate.

## Consequences
* The model can't reason about the content of a personal value (an email domain, a name's first letter). Derived, non-personal properties in the ontology (for example `email_domain`, `has_phone`) would be the governed way to allow that.
* A steward's unverified answer uses masked values in its wording, while its table shows full values.
* The question text is sent as typed. If a user types a name or email into the question, it does reach the model.
