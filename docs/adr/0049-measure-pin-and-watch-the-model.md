# ADR 0049: Measure the language model, pin its version and watch the live site

Status: accepted (Marco chose step 1 of the to-be architecture, "meten en vastzetten", on 2027-01-01)

## Context

Ask used `mistral-medium-latest`. Mistral may point such a name to another model without notice. CI never calls a model,
so nobody knew how often Mistral answers rightly. Nobody was told when Ask broke or became expensive.

Mistral has also announced that Medium 3.5, the model behind that name, stops on 30 April 2027. Its successor is Large 4.

## Decision

* **Pinned:** `mistral-large-4`. Marco chose it after the measurement below. Until then it was Medium 3.5. `MISTRAL_MODEL` can still override it.
* **Time limit:** the model gets 50 seconds per question, all its calls together. After that the free ontology parser
  answers and the visitor reads why. The site itself stops a request after 60 seconds.
* **Measured:** `npm run evals:model` asks a real model 144 everyday questions and compares each answer with a
  hand-written query. An answer is right, wrong or missing. 16 questions have no answer in the data, so refusing is right.
* **Nothing that costs Mistral credit starts by itself** (Marco, 2027-01-01). The workflow "Measure the language model"
  has no schedule and no other trigger: a person starts it. It stops at $5 and works for Medium 3.5 and Large 4. A test
  guards this rule for every workflow.
* **Accepted score:** `evals/model-baseline.json`. A run fails when right answers drop more than 5 points below it, or
  wrong answers rise more than 3 points above it. It is empty until Marco accepts a first score.
* **Watched:** the workflow "Check the live site" asks the free parser one simple question a day and reads the last
  24 hours from Langfuse. It opens an issue for the owner when Ask does not answer, the model is not the pinned one, 3 or
  more questions failed, or the cost passed $1. It closes the issue itself. Started by hand, it can also ask Mistral one
  question.
* **Priced per model:** the daily budget weighs tokens with the prices of the model in use.

## First measurement (1 January 2027)

| Model | Right | Wrong | No answer | Cost per question | Half under | 90% under |
| --- | --- | --- | --- | --- | --- | --- |
| Medium 3.5 | 113 of 144 (78%) | 20 (14%) | 11 (8%) | $0.0073 | 2.5 s | 5.2 s |
| Large 4 | 131 of 144 (91%) | 8 (6%) | 5 (3%) | $0.0049 | 5.1 s | 18.7 s |

These are counted after reading every answer the script did not score as right, because its first version missed some
right ones. The script's own score is stricter, so these numbers are not the accepted score in `model-baseline.json`.
Each question was asked once. Two questions took Large 4 longer than the 60 seconds the live site allows.
The measurement has no time limit, so on the site those two would get the parser's answer.

## Alternatives

* Langfuse alerts: they go to Slack, a webhook or GitHub, and do not notice that the site is down.
* Measuring in every pull request: about $1 to $3 a time, and a fork's pull request has no key.

## Consequences

* Answers take longer: typically 5 seconds instead of 2.5.
* A model call that is stopped reports no usage, so its cost is missing from the daily budget and from Langfuse.
* A follow-up question that runs out of time goes to the parser, which does not know the earlier question.
* The check's issue and log are public, like the repository. They hold counts and cost, never a visitor's question.
* A Mistral outage is only seen once visitors' questions fail. Without visitors nobody is told.
* The daily question shows up in Langfuse, answered by the parser.
* GitHub pauses scheduled workflows in a public repository after 60 days without activity.
* The questions may not be used to tune prompts or parser rules. Then they no longer measure anything.
* Checked SQL with an unnamed column, such as `SELECT count(*)`, was shown as "no value". Trying out the measurement
  showed this. It is fixed.
