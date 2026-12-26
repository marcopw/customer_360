# 27. Strategy studio: edit mode of the driver tree

**Status:** proposed

## Context
Slice 2.4 of #30, decided by Marco on 2026-12-21: the studio is the edit mode of the driver tree, kept in browser storage with JSON export and import, and no database or sign-in.

## Decision
* /strategy gets "Edit the model". Boxes (label, unit, measure or planned, product or ratio formula, driver of), levers (node moved, side effects, sizing), limits per country (scope, contacts a month, price cap, consent) and roles (propose, approve) are edited in place.
* Every change runs `modelIssues`: the eval gate's `validateStrategy` plus studio rules (box ids, labels, at most 40 boxes and 20 levers). With any problem the draft cannot be saved and no preview runs.
* A valid draft is previewed on the real data at once through `POST /api/strategy/preview`. The route is stateless: the browser sends the draft, the server rebuilds the measure facts from the order-fact mart and returns the tree. Nothing is stored. An unbound box shows "planned".
* Drafts live in localStorage (`c360.strategy.studio.v1`). Only the steward role approves (simulated: the role picker is not a sign-in). Approval creates the next minor version (`s1-revenue@1.1`) and makes it the active model for the tree in this browser.
* JSON export writes the model; import parses, shape-checks and validates it, and never stores an invalid file.

## Consequences
* The agent's operators (why, headroom, simulate) still use the shipped model, because the deployed app stores no visitor data. Sending the active model with each question is possible later, the way the ontology studio does.
* Measures are not edited in the studio yet: boxes bind to the model's measures. Adding a measure is a change in `src/lib/strategy/measures.ts` or the imported model.
* The preview rebuilds the tree in about 1.3 seconds per change.
