# 13. Order grain and agreed time windows

**Status:** accepted

## Context
The agent answered over one row per customer. "Revenue last month", "revenue by channel", "which store sells most" and "revenue from tents" had no data to stand on. The closest answers were wrong in a way that looks right: tent revenue was the lifetime revenue of every customer who ever bought a tent (€ 386.660), not the revenue of tent orders (€ 172.708).

## Decision
* **An order facts mart** (`marts.order_facts`, `src/lib/profile/order-facts.ts`): one row per order that passed the contract checks and belongs to a golden profile. It carries date, month, channel, store (name; web and app orders are "Online" with no store id), category, status, net revenue (fulfilled only, the same rule as profile revenue) and the buyer's non-personal attributes. No name, email, phone, postcode or age. Role views `analyst|marketer|steward.order_facts` expose it.
* **Reconciliation is a test, not a hope:** unfiltered order revenue equals the summed profile revenue, and non-cancelled, fulfilled and returned orders equal the profile counts, per customer.
* **Grain lives in the ontology.** Properties bound to `order.*` are on the order grain. Order metrics (`order_revenue`, `orders`, `order_average_value`, `order_return_rate`) are computed over orders; each customer metric that has one names its order equivalent (`orderGrain`). A question that names a period, a channel, a store, an order status or a category of the order itself uses the order metric. Revenue questions without such a cue stay on the customer grain, so existing answers do not move. "Customers who bought tents" keeps the customer reading.
* **One calendar** (`src/lib/agent/calendar.ts`) resolves period phrases against the as-of date (30 November 2026): last month, this month, last year, this year / year to date, last 30, 90 and 365 days, all inclusive. Any other window ("last 45 days", "last quarter") abstains. A plan's `period` slot must equal the agreed window for its label, so a model cannot invent dates.
* **A period on a current attribute abstains:** "how many lapsed customers last month" is a segment snapshot, not a monthly series, and the agent says so instead of dropping or silently applying the time words.
* **Cancelled orders** are left out of order counts unless the question names an order status; the answer says so.
* **Order plans run as compiled SQL** over the role's views (see ADR 0014), never through a second in-memory implementation.
* **Minimum group size on order breakdowns:** for analysts and marketers a group is hidden when fewer than 5 distinct customers placed its orders, and the answer states how many were hidden.
* **Stores:** web and app orders are never attributed to a store. In a store breakdown "Online" is listed last, muted, and never wins "which store".

## Consequences
* Golden C1 to C3, C5 and C8 assert the plan (metric, grouping, period label, category filter) as well as the value.
* Order metrics support one number, a breakdown and the top group in this step. Two groupings, named comparisons, period change and monthly series follow.
