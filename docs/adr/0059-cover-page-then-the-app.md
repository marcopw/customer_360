# ADR 0059: A cover for visitors, and an app that opens on Today

Status: accepted (Marco chose "Cover page, then the app" on 2027-01-02)

## Context

The first page was a long story about the project: a hero, the weekly brief, eight questions, the business case and the
pipeline. An outside review found that a visitor could not tell the product from the presentation of it.

## Decision

* **`/` is a cover**, one screen outside the app, with a button into the app, a link to how it is built and three short
  routes. Its figures come from the pipeline.
* **The app opens on `/today`**: where the goal stands, what needs a decision, what was unusual last week and what was
  learned. "Needs a decision" is the same list as on the scorecard (`src/components/attention.tsx`).
* **The story moved to `/about`**, without the weekly brief, which is now Today.
* **A route is a list of ordinary links** (`src/lib/routes.ts`) with a bar that says what to do on each screen. Nothing is
  faked for it. It keeps its place while the page is open and is not stored.
* **Starting a route switches the role** to the one it is played in, since refusing an email address needs an analyst and
  proposing a campaign needs a marketer.

## Consequences

* A visitor needs one more click to reach the app.
* Old links to a question on the first page (`/#q1`) open the cover. The same anchor exists on `/about`.
* The routes lean on shipped data. A test checks the profile and the two questions they use.
* The role that a route sets stays after the route, as any chosen role does.
