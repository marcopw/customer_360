# 30. Lever costs, gross margin and the "what next" answer key

**Status:** proposed

## Context
Slice 3.1 of #41. An options memo (slice 3.2) must set each lever's expected gain against what it costs, and the eval gate must know which recommendation is right. Until now a lever's cost was a sentence (`costModel`).

## Decision
* A lever may carry `cost: { perContactEur, fixedEurPerMonth, source: { name, date } }`. A contact lever pays per contact plus a fixed cost per month it runs. A price lever has only a fixed cost: its margin effect is in the simulated revenue. Validation refuses a cost without a source and a date, a negative cost, and a cost per contact on a price lever. A lever without a cost can be simulated but never recommended. The Studio edits the cost.
* The model may carry `economics: { grossMarginPct, source }`. A gain is counted as contribution, not revenue: a volume change counts at the gross margin, and a price rise counts in full, because the cost of goods follows volume, not price (`contributionChange`).
* Kestrel's figures are invented planning figures and say so in their source: email €0.04 per contact plus €400 (win-back) or €600 (seasonal) a month, price change €250 a month, loyalty points €0.30 per contact plus €300 a month, gross margin 45%.
* A decoy lever is planted: "Loyalty points promotion", whose one past use (BE, 6 July to 2 August 2026) sits inside the Belgian win-back programme in four weeks when Belgian repeat orders happened to be high. Nothing is planted for it. A naive read gives it +21.8% repeat orders; its true effect is zero.
* `decisionAnswerKey` computes each lever's true net value per scenario from the planted mechanisms (response rates, price factor, drop share), over three months at one contact a month or a 5% price change. Three scenarios: D1 Belgium as marketer (seasonal email), D2 Netherlands as marketer (seasonal email), D3 Germany as steward (nothing: the only lever a steward may propose, a 5% price rise, does not cover its cost). The gate fails if the computed best differs from the declared one, or if the decoy's past use leaves the win-back programme.

## Consequences
* The true effect of an email lever outside the country where it was used is assumed to be the planted response rate. That is a property of the synthetic data, not a claim about real companies.
* The why playbook can now name a "promotion" event for repeat orders, placed orders, net revenue and ordering customers.
