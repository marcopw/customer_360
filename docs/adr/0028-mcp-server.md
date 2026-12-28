# 28. The semantic layer as an MCP server

**Status:** accepted (Marco, 2026-12-28)

## Context
The ontology, plan validator, policies and role views were only reachable through this app's own pages. Other AI assistants should be able to use the same definitions and checked numbers through the Model Context Protocol (MCP).

## Decision
* **Transport:** stateless Streamable HTTP at `/api/mcp`, built with Vercel's `mcp-handler` 2.x and the official MCP server SDK. The same route serves the 2026-07-28 protocol and older clients. No sessions, no storage, no long-lived streams.
* **Access:** open to anyone with the URL. The data is synthetic, everything is read-only and no paid model is called. A Vercel firewall rule limits requests to this path per IP address. Requests over 32 KB are rejected.
* **Role:** every caller is an analyst on the shipped ontology. There is no sign-in, so a role or ontology sent by the caller would be an unproven claim; both are rejected as unknown fields.
* **Personal data:** an MCP client is a language model, so ADR 0008 applies. Personal values become placeholders such as `[[personal_1]]`. Unlike the Ask page, nothing swaps them back.
* **Tools:** `list_concepts` (the catalogue, periods, policies and plan shapes) and `run_plan` (the same plan schema, validator and executor as the language-model engines). Raw SQL is not offered, because it would bypass the ontology.
* **Strategy tools:** `explain_change` (the why playbook, always with its evidence grade), `simulate_lever` and `find_headroom` (limited to drivers that have a benchmark). The caller names a period and the server sets its dates. `simulate_lever` estimates a price or campaign change within the limits per country, which analysts may do since the change to ADR 0026.
* **Unknown plan fields are errors.** The app's rule that no part of a plan is ever dropped silently also holds for fields the schema does not know.

## Consequences
* Callers cannot be told apart or blocked one by one. Assistants that call from shared servers, such as Claude on the web, may share one rate limit.
* Vercel counts the limit per region, so it is approximate.
* The Ask page's question checks (wording, retries, order counts) do not run here, because the server never sees the user's question. The calling assistant is responsible for picking the right plan and for its own wording; `run_plan` returns the executed plan in words so it can be checked.
* Showing answers per role over MCP would need sign-in (OAuth) first.
