# 1. TypeScript-only, build-time pipeline

**Status:** accepted

## Context
The app must be free to host on Vercel, reproducible by anyone who clones it, and readable by reviewers who may not run Python or a warehouse.

## Decision
Implement generation, quality, matching, profiling, ontology, agent and evals as pure TypeScript functions. Run them once at build time and ship the results as JSON artifacts read by server routes.

## Consequences
* One language, one `npm install`, a 2.5 second rebuild, deterministic output per seed.
* The same clustering code runs in Node and in the browser, enabling the live threshold explorer.
* Not a scalability claim. The README maps each stage to its production equivalent (Splink, dbt, a semantic layer).
