# 29. Answers use the Studio-approved strategy model

**Status:** proposed

## Context
Slice 3.0 of #41, decided by Marco on 2026-12-28. Until now a model approved in the Strategy studio only changed the driver tree (ADR 0027). Ask, the "Why did this move?" button and the MCP server answered from the shipped model, so a lever limit, a role or a box edited in the Studio was ignored. Phase 3 adds lever costs and budgets that are edited in the Studio, which makes this matter.

## Decision
* When this browser has an active approved model, the client sends it with every `/api/ask` request as `strategy`, the way the ontology studio sends its ontology. Nothing is stored on the server.
* The server accepts it only after `modelIssues` passes (the same checks as a Studio save, including the eval gate's `validateStrategy`), and at most 200 KB. Measures can name only known order-fact columns and flags, so a posted model cannot reach SQL outside the shipped grammar. An invalid model is a 400 error, never a silent fallback.
* The planner (box words, aliases, lever words) and every strategy operator (detect, decompose, why, refute, headroom, simulate) run on that model. A box that is planned (no measure) abstains with "planned in this strategy model".
* Strategy answers say "From your edited strategy model vX.Y" in their notice.
* The CI eval gate and the MCP server always use the shipped model, so results stay reproducible.

## Consequences
* A visitor's edits change only that visitor's answers. Lever roles are still enforced, but on the edited model: the simulated steward who approved it decides them.
* The ontology questions (descriptive answers) are unaffected; they follow the ontology version as before.
