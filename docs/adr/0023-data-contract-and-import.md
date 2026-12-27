# 23. Data contract, CSV import and consistency checks

**Status:** proposed

## Context
Slice 2.0b of #30. ADR 0022 made measures and countries configurable. A company still had no way to bring its own data, and nothing checked that data before the tree drew it.

## Decision
* `docs/data-contract.md` (machine version `src/lib/dataset/contract.ts`) defines the minimum input: `orders` (required), and `events` and `campaign_exposures` (optional). It also defines the rules each table must meet. Customer ids only, no personal data.
* A `dataset.json` next to the files maps the company's column names, status words, countries and event kinds to the contract, and says how the CSV is written (delimiter, decimal comma, date format).
* `src/lib/dataset/import.ts` parses CSV itself (RFC 4180; no new dependency), runs the checks, and returns the same order facts, event calendar, exposures and daily feed volume the Kestrel pipeline produces. Error checks stop the import. Warnings are listed, and the rows they name are left out or counted in All only. A share of bad rows above 1% turns a warning into an error.
* `src/lib/dataset/run-import.ts` then checks the strategy model and the tree identities on the imported data. When those pass, it builds the tree, the brief and a why answer for each calendar event, with the imported dataset active (`withDataset`). The why playbook, the planner's country words and the tree all read the active dataset.
* The import runs as a command (`npm run import`) and in the build for the shipped examples, because the deployed app is read-only and stores no visitor data. `/import` shows each import's checks and why answers. `/strategy?dataset=<id>` shows its tree. The live why button is off for imported trees: it would query the app's own database.
* Imported data uses the shipped tree and measures without Kestrel's levers, which name Kestrel's events and countries.
* `examples/alder` is a second synthetic company with its own column names, Finnish status words, semicolons, decimal commas, day-first dates and three other countries, plus one planted story (an Austrian price rise). `examples/broken` is a small export with one of each common error.

## Consequences
* The planted Kestrel stories stay the regression test. Alder is a second, independent one: the why playbook names its planted price rise as Supported on data it was never tuned for.
* No deduplication is done on import: `customer_id` must already be one id per customer. The Kestrel pipeline shows how to get there.
* Refute questions that name a cause still look the cause up in Kestrel's calendar (the planner reads it at parse time). Why questions, which most users ask, work on imported data.
* A browser upload (DuckDB-WASM, nothing stored) could come later without changing the contract.
