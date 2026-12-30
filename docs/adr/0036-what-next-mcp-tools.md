# ADR 0036: What-next tools on the MCP server

Status: proposed (Marco reviews in the slice 3.6 PR)

## Context

Slice 3.6 of issue #41: the options memo (ADR 0032) and the test design (ADR 0033) join the MCP server
(ADR 0028) as read-only tools. The server reads every call as the analyst role, and an analyst may
propose no lever in the shipped strategy model, so a memo drafted as an analyst would always be empty.

## Decision

- Two tools, `draft_options` (country, for_role) and `design_test` (lever, country, optional for_role).
- **Two roles in one call.** Data is still read as the analyst, through the analyst views, as on every
  other tool. `for_role` only says whose options these are: which levers may be weighed, whose test it
  is, and which role the what-next check (ADR 0034) applies its role rule to. It can only name a role
  that may propose at least one lever (today marketer or steward); `analyst` is rejected. `design_test`
  defaults to the first role that may propose the lever.
- The executor takes this as `proposer` in its context, not as a plan field, so run_plan and the Ask
  page cannot set it. Left out, the proposer is the signed-in role, as before.
- The answer carries the option lines, the test plan and the check's findings. They hold lever labels,
  countries and figures only, never a customer. An answer that fails the check is withheld, as in the app.
- Nothing is decided or stored: the decision log (ADR 0035) stays in the browser.

## Consequences

- An outside assistant can ask "what should a marketer do in Belgium" and gets the same memo, ranked and
  checked, that the Options tab shows.
- Anyone can draft a marketer's or steward's memo through MCP. That shows no more than simulate_lever
  already does lever by lever, and approval still needs the role in the app.
