# ADR 0061: The explanation sits behind "How this works"

Status: accepted (Marco agreed to the outside review's recommendations on 2027-01-02)

## Context

Page titles were slogans ("Governance designed in, not bolted on") and the introductions explained the method. A visitor
had to read past them to reach the work, and the app read as a presentation of itself.

## Decision

* **A title names the page or today's finding.** At most one short line follows, and only when it helps someone act.
  Labels above the title and badges that praise the screen are gone.
* **Each working screen has the same button, "How this works".** It opens a panel with what is hard, how it is solved,
  the proof, what a larger company would use, and links to the code and the decision record.
* **The texts live in one file**, `src/lib/server/how.ts`. Every measured figure in them is read from the data.
  A test checks that each screen has a panel and that its links exist.
* **The panel sits beside the screen** and does not block it. On a phone it covers the screen.
* **Ask keeps the level of the definitions in its panel**, next to the scores per level.
* The pages under About explain the project themselves, so only Evals and Your own data have a panel there.

## Consequences

* A visitor who never presses the button may miss how deep the app goes. The cover and the last step of each route
  point to it.
* Explaining text inside the cards of a page is not covered yet.
