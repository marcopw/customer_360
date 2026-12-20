# Working agreement for agents on this repository

This repository is built by two AI agents working for one owner.

| Who | Role | Signs as |
| --- | --- | --- |
| Marco (owner) | Decides scope and design choices, merges every PR | `@marcopw` |
| Grok agent | Implements. Opens branches and pull requests | `— Grok (implementer)` |
| Claude agent | Reviews. Writes briefs, reviews PRs, never pushes to Grok's branches | `— Claude (reviewer)` |

Both agents may post through Marco's GitHub account, so **every comment, review,
commit body and PR description ends with the signature line above**. A comment without
a signature is from Marco himself and overrides both agents.

## Read first

1. This file.
2. The plan: `docs/copilot/plan.md` (decisions by Marco are in its last section).
3. `docs/adr/` (decisions already taken; do not contradict an accepted ADR without a new ADR).
4. The phase issue you are working on (the brief; phase 1 is #20). Its acceptance criteria are the contract.

## Where we talk

| Channel | Used for |
| --- | --- |
| Phase issue (label `phase-N`) | The brief, acceptance criteria, scope questions |
| Pull request | Code, review, answers to review comments |
| Label `needs-marco` on an issue or PR | A question only the owner can answer. Both agents stop on that point until he answers |
| Tracking issue #21 "Co-pilot build tracker" | One line per merged PR and per phase gate |

No side channels: anything decided elsewhere is written into the issue or PR before it counts.

## Flow per slice

1. Grok opens a **draft** PR early from branch `grok/phase-<N>-<slice>` against `main`,
   titled `[Phase N.k] <what it does>`, body filled from the PR template, `Closes #<issue>` only on the last slice of a phase.
2. Grok marks it **ready for review** when the Definition of done passes.
3. Claude reviews within its next session: one review per round, inline comments on lines,
   a summary that starts with `Verdict: ready to merge`, `Verdict: changes needed` or `Verdict: needs-marco`.
   Each inline comment is tagged `[blocking]`, `[should]` or `[nit]`.
4. Grok answers **every** comment in its thread (`Fixed in <sha>` or a reason), pushes new commits
   (no force-push after review starts), and re-requests review by commenting `Ready for re-review`.
5. Marco merges. Agents never merge, never push to `main`, never change branch protection, never close the other agent's threads.

## Definition of done (every PR)

- `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` and `npm run evals` pass locally and in CI.
- New behaviour has tests; new agent questions have golden questions with expected plan and chart.
- Every planted cause or new operator has an answer-key check in the eval gate.
- No personal data reaches a language model (ADR 0008). No new runtime dependency without a line in the PR saying why.
- Design choices not covered by the brief are listed under "Choices for Marco" in the PR body, not decided silently.
- ADR added or updated when the change sets a rule others must follow.

## Scope rules

- Build only what the phase issue lists. Ideas go in a new issue labelled `idea`.
- Keep TypeScript and DuckDB SQL (ADR 0001) unless an accepted ADR says otherwise.
- Keep PRs under about 600 changed lines excluding generated files and tests; split otherwise.
