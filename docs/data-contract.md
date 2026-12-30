# Data contract

What a company's data must provide for the co-pilot (driver tree, weekly brief, why playbook) to run on it. The importer (`npm run import -- path/to/dataset.json`) checks every rule below and stops on an error, so a bad file never turns into a confident chart. The machine-readable version is `src/lib/dataset/contract.ts`.

## Files

| Table | Needed for | Key |
| --- | --- | --- |
| `orders` (required) | every number | `order_id` |
| `events` (optional) | why answers: causes are only named from this calendar | `event_id` |
| `campaign_exposures` (optional) | the Tested grade: who was sent a campaign and who was held out at random | `campaign_id` + `customer_id` |

### orders
| Column | Type | Required | Meaning |
| --- | --- | --- | --- |
| order_id | text | yes | Unique order number. |
| customer_id | text | yes | One id per real customer. Deduplicate first (this app shows how). No names, emails or other personal data. |
| order_date | date | yes | Date the order was placed. |
| country | text | yes | As named in the dataset config. |
| net_amount | number | yes | Amount after discount, in euro, without VAT. Revenue counts fulfilled orders only. |
| status | text | yes | Mapped to fulfilled, cancelled or returned. Cancelled orders are not placed orders. |
| segment | text | no | Customer segment for the mix and rate split. Default: one segment. |
| channel | text | no | web, app or store. Default: web. |
| category | text | no | Main product category. |
| items | number | no | Default 1. |

### events
| Column | Type | Required | Meaning |
| --- | --- | --- | --- |
| event_id | text | yes | Unique id. |
| name | text | yes | Shown in answers. |
| kind | text | yes | One of the event kinds in the config (campaign, price_change, programme_pause, ...). |
| country | text | no | Country code, or empty for all countries. |
| start_date | date | yes | First day. |
| end_date | date | no | Last day. Default: the start date. |

### campaign_exposures
| Column | Type | Required | Meaning |
| --- | --- | --- | --- |
| campaign_id | text | yes | The campaign's `event_id`. |
| customer_id | text | yes | As in orders. |
| holdout | yes/no | yes | True when the customer was held out at random. |

## The mapping file (`dataset.json`)
* `id`, `label`, `asOf` (last day of data to use).
* `csv`: `delimiter`, `decimal` (`.` or `,`), `dateFormat` (`YYYY-MM-DD`, `DD-MM-YYYY`, `DD/MM/YYYY`, `MM/DD/YYYY`).
* `countries`: `code` (used in the model and the UI), `name` (the value in your country column), optional `inSentence` ("the Netherlands") and `words` ("dutch") for questions.
* `eventKinds`: each kind and the tree nodes it can move. The why playbook only names an event for those nodes.
* `tables`: per table, the file and a map from contract column to your column. For orders, `status` maps your status words to fulfilled, cancelled and returned.
* `levers` (optional): your own levers, in the strategy model's shape (`src/lib/strategy/types.ts`): the node each one moves, the `eventIds` of its past uses in your events file, its sizing, its cost with a source and a date, and per country its limits and the roles that may propose and approve it. They are checked with the rest of the model.
* `economics` (optional): `grossMarginPct` with a source and a date. Without it, and without levers, there is no options memo.

The contract has no customer list, so the test design counts as customers everyone who ever ordered in the country, and nobody's email consent is known: a lever that needs consent reaches no one until consent data is added.

See `examples/alder` for a complete example with Finnish status words, semicolons, decimal commas and day-first dates.

## Checks
An **error** stops the import. A **warning** is shown and the rows it names are left out or counted in All only.

| Check | Level |
| --- | --- |
| Required columns are mapped and present in the header | error |
| Order ids present and unique | error above 1% of rows, else warning |
| Every order has a customer id | error above 1%, else warning |
| Dates read in the configured format | error above 1%, else warning |
| Amounts are numbers | error above 1%, else warning |
| Every status maps to fulfilled, cancelled or returned | error above 1%, else warning |
| Every country is in the config | error above 1%, else warning |
| Dates between 2000 and the as-of date | warning |
| No negative amounts | warning |
| No days without orders (feed gaps) | warning; gaps also feed the why playbook's data-quality check |
| At least 60 weeks of history (for same-weeks-last-year) | warning |
| Events have an id, a known kind and country, readable dates | warning |
| The strategy model is valid for the dataset | error |
| Tree formulas multiply back to their parent in every week and country | error |

## What the import gives you
The same artifacts as the Kestrel pipeline: a driver tree (`/strategy?dataset=<id>`), a weekly brief, the why playbook's answer for each calendar event, and, when the config has levers and a margin, an options memo per country for each role that may propose a lever. All are listed on `/import`.
