# 22. Measures as data and a dataset config

**Status:** proposed

## Context
Marco wants the co-pilot to work on other companies' data, not only on the planted Kestrel data (#30). Before this change, what each tree node meant was written three times in code: a switch in `measure.ts` for TypeScript, `NODE_SQL` in `strategy-sql.ts` for detect and decompose, and a chain of conditionals in `refute-sql.ts` for the why playbook. Countries and the nodes each event kind can move were constants. A new metric or a new country meant code changes in four places.

## Decision
* A tree node's `binding` names a **measure** in the model's `measures` list (`src/lib/strategy/measures.ts`). A measure is plain data on the order grain: `count`, `sum` or `count_distinct` of an order-fact column, over the orders that carry every listed flag, or a `ratio` of two other measures. Example: repeat orders = `count` where `isPlaced` and `isRepeat`.
* The same definition is evaluated in TypeScript (tree, brief) and compiled to DuckDB SQL (`measureSql`, `nodeSql`) for the agent's detect, decompose and refute queries. Ratio and product nodes are composed from their children after aggregation in both. A test checks TypeScript and SQL agree for every node, country and window.
* `isRepeat` and `isReactivation` are columns on order facts, computed once from each customer's history, so measures need no window functions.
* The strategy layer reads `measureFacts` (weekly base measures per country and segment), built from order facts and the model's measures. `weekly_facts` stays for the governed agent's existing questions.
* **Dataset config** (`src/lib/dataset/config.ts`): the countries (code, name in the data, name in a sentence), the week start, and which nodes each event kind can move. The tree, brief and why playbook read it. The tree artifact carries the countries, so the screen draws its country buttons from the data.

## Consequences
* A new metric is one measure and one node, with no code. A new country is one line of config. Both are tested.
* The Strategy studio (slice 2.4) can edit measures as well as nodes.
* Measures can only aggregate the order-fact columns and flags listed in `measures.ts`. A new kind of fact (for example, website sessions) still needs a column on a fact table first: the data contract in slice 2.0b defines those.
