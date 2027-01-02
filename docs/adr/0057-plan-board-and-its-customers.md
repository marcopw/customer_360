# ADR 0057: One plan board, and the exact customers behind a plan

Status: proposed (Marco asked for the rest of the strategy proposal on 2027-01-02 and reviews the details in the pull request)

## Context

Options, decisions and campaigns were three tabs, so nobody saw one plan move from idea to result. A plan said how many
customers it reaches and how many are held out, but not which ones.

## Decision

* **One board with four lanes** on `/strategy/plan`: Options, To approve, Approved, Measured. A card names the driver it
  has to move, and opens in full below the board. This replaces the tabs of ADR 0035 and ADR 0055.
* **The app draws the held-out group** (`src/lib/strategy/audience.ts`). Everyone the lever may reach is put in an order
  that depends only on the decision and the customer, and the first ones are held out, in the numbers of the plan.
  The same decision gives the same people on every screen, and no person picks them.
* **`/audiences?decision=…` shows those customers**, with the group per person. It warns when people are also in another
  approved plan at the same time, and when people who consented have no email address.
* **The file with both groups** can be downloaded after approval, with IDs and groups only. Minimum group size and
  consent rules apply as in the audience builder.

## Consequences

* Nothing is stored about who is held out: it follows from the decision. If the customer list changes, the planned share
  is kept, and a few people near the border can change group.
* The decision lives in one browser, so its customer link works only there or after importing the decision log.
* The reach of an email lever still counts people who consented but have no address, as the options did already.
