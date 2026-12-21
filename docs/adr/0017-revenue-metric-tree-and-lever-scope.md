# 17. Revenue metric tree and lever scope

**Status:** proposed

## Context
Phase 1 asks why a number moved. Diagnosis walks a metric tree: which driver moved, then which segment. Marco decided the strategy model lives in code and, later, in browser storage, and that levers differ by country and by role. Lever editing ships in phase 2; the phase 1 types must already allow it.

## Decision
* **Strategy model** (`src/lib/strategy/versions.ts`): versioned like the ontology. The shipped default `s1-revenue` holds one goal, the revenue tree and the lever definitions. The shape is plain data so a later screen can store edits without a new type.
* **Revenue tree**: net revenue = placed orders × revenue per order; placed orders = ordering customers × orders per customer. Repeat orders, reactivated customers and average order value are diagnostic drivers, bound to `marts.weekly_facts`. Each node has a trailing-eight-week normal-range spec for the later detect operator.
* **Levers**: each lever names the node it moves, a cost model, an owner, the countries in scope, constraint values per country, and the roles that may propose or approve it. Phase 1 shows them; it does not edit them.
* The Data models screen shows the tree and the lever scope. The eval gate fails if the shipped model is structurally invalid.
* Carry-over from slice 1: `marts.source_daily_volume` keeps zero-row days, and the German answer key records the planted drop share.

## Consequences
* Detect and decompose in later slices read this tree. Slice 2 does not add "why" answers.
* Goal wording, normal-range window, country constraint values and role mapping are recorded on the phase PR for Marco.
