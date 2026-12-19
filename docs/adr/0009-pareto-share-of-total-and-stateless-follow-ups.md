# 9. Pareto and share-of-total operators, and stateless follow-ups

**Status:** accepted

## Context
"How many customers determine 80% of the value?" was answered with 1,315: Mistral could only express "the top 80% of customers", a different question, and the plan was valid so it ran. The true answer is 581 customers (35%) for 80% of lifetime value. The follow-up "and how much value do they represent vs the total?" failed because each question was planned alone.

## Decision
* **`pareto` intent:** the fewest customers whose numeric property adds up to X% of its total. **`compare: "share_of_total"`** on aggregate plans: the value as a share of the same metric for all customers (sum and count metrics only). The parser tells "X% of customers" (share) from "X% of revenue" (pareto), and the model prompt states the difference.
* **Follow-ups for Claude and Mistral, without state:** the browser sends the previous question and validated plan with the next question. The server validates and re-runs that plan for the user's role, and sends the plan and its result to the model, with personal values as placeholders. The model must send one complete new plan, validated like any other. The answer shows "Context from the previous answer", and a "New question" button stops the context.
* The built-in parser still answers each question alone and says so when it abstains on a follow-up.

## Not built, on purpose
* Full chat history to the model (cost, harder to test, everything typed goes to the model).
* Model-written memory between turns (unchecked claims would come back as facts).
* Storing conversations on the server (the site stores no visitor data).
* Time follow-ups ("and last year?"): profiles have no time dimension yet.

## Consequences
* Follow-ups only reach one turn back.
* The same plan is executed twice for a follow-up, which is cheap at this data size.
