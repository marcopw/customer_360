# 31. Strategy answers in plain words, retold by a language model when one is picked

**Status:** proposed

## Context
Marco asked "Explain the change in revenue" on the live site with Mistral picked. The question went to the strategy operators without the model (#38, #44), and the answer read thin and technical ("the refutation checks did not pass"). On 2026-12-28 he chose clearer fixed wording plus a retelling by the model, and asked that a rejected retelling stays visible.

## Decision
* The why playbook writes plain sentences: the size of the move with both periods, which formula parts carried it, whether it is mostly the season (the same months a year earlier moved the same way, and the level against last year barely moved), the candidate event with its date and the check it failed in plain words, and a next step. A named cause says which three checks it passed.
* When Mistral or Claude is picked and the operators answered, the model retells the computed text (`narrateStrategy`). It sees the question and the operators' text only: aggregates, no customer rows and no personal values (ADR 0008 holds).
* The retelling is shown only if every figure in it appears in the computed text (rounding a decimal to a whole number is allowed), and, when no cause was named, it uses no causal wording ("because of", "due to", "caused by", "driven by", "led to"). The notice says the model retold the operators' answer, and "Show the operators' own words" opens the fixed text.
* Otherwise the fixed text is shown. The notice names the reason (the figures it invented, or the unsupported cause), the trace has a "Check wording" step, and "Show what the model wrote" opens the rejected wording. Nothing is corrected silently.
* Narration uses the same daily AI budget, bot check and caps as other model answers. Without a key, or over budget, the fixed text is shown with a notice.
* The eval gate keeps scoring the operators' labels and plans, which narration never changes.

## Consequences
* A retold answer costs one model call and a few seconds.
* The causal-wording check is strict: "this is not due to the campaign" is also rejected, and the fixed text is shown.
