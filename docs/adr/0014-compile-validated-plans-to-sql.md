# 14. Compile validated plans to SQL over the role's views

**Status:** accepted (order grain in this step; customer grain follows)

## Context
The executor loaded every golden profile into memory and filtered it in TypeScript. That cannot hold order lines, and it means every aggregate answer reads every customer row, unmasked, into the process.

## Decision
* **A compiler, not a model, writes the SQL** (`src/lib/agent/sql.ts`). It turns a validated plan into one DuckDB `SELECT`. It is the only place where ontology ids become SQL identifiers; identifiers come from property bindings and the mart column maps, never from the question, and every filter value is a bound parameter.
* **Role views only.** Analyst and marketer plans read `analyst.*` / `marketer.*` views; masking happens inside those views. The agent never queries `marts` or `core` for those roles.
* **The console guard still applies.** Every compiled statement passes `checkQuery` for the request's role (one SELECT over allowed schemas) before it runs, with a timeout and a row cap (`src/lib/warehouse/agent-db.ts`). A compiler bug cannot become a cross-schema read.
* **Policies stay in the executor or the SQL:** the minimum group size uses the number of distinct customers the query returns with every group; consent adds a condition; personal values are masked by the view.
* **One builder for the agent layer** (`src/lib/warehouse/agent-layer.ts`) creates the marts and role views for the DuckDB file and for the in-memory database that evals and tests use, so CI checks the same views production reads.

## Consequences
* `execute()` is asynchronous; every engine, the eval runner and the tests await it.
* Order-grain plans run only through the compiler. Customer-grain plans still run in memory until they move to the same path.
