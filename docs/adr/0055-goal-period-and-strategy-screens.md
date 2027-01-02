# ADR 0055: The goal has a period, and strategy has its own screens

Status: proposed (Marco chose "Goal setup and connections" on 2027-01-02 and reviews the details in the pull request)

## Context

The strategy page sat under Grounded AI with four tabs that no link could reach. Its goal had an end date but no start,
could not be edited, and was compared with whatever recent weeks were on screen. An analyst, the default role, found
no options at all. An open incident on the order feed showed on Data quality only.

## Decision

* **A goal runs from a start date to an end date**, at most one year apart. Its baseline is the same calendar dates one
  year earlier, for which every day must be in the data. Without that there is no target, and the screen says so.
  Progress compares the days so far with the same days last year (`src/lib/strategy/goal.ts`). It does not forecast.
* **The goal is measured on the top box of the tree.** That is fixed, because the options and simulations count in its unit.
* **The goal is edited in Setup** with the draft and steward approval that boxes and levers already had.
* **Four screens replace the four tabs** of ADR 0035: Scorecard (`/strategy`), Driver tree, Plan and Setup, in a menu
  group of their own. Plan keeps options, decisions and campaigns as views with a link each. Old `/strategy?node=…`
  links open the driver tree.
* **A role that may propose nothing reads the options of the first role that may.** `/api/ask` takes a `proposer` next to
  the role, as ADR 0036 did for MCP. Data is still read as the person's own role, and only a proposing role can log a decision.
* **An open incident on `shop_orders` marks the strategy figures as provisional.** All measures are built on that table.

## Consequences

* Models saved in a browser before this change have no start date. They stay valid, and the scorecard asks for one.
* The driver tree still shows the pace of recent weeks. It is now called that, because it is not progress on the goal.
* `proposer` is chosen by the caller, like the simulated role itself. It changes which levers are weighed, not what data is read.
