# 4. The ontology is the agent's only interface to data

**Status:** accepted

## Context
Text-to-SQL agents answer confidently with the wrong definition, and governance is usually a prompt instruction the model can ignore.

## Decision
Every question becomes a `Plan` that references ontology element ids. A shared executor validates the plan (elements exist, relation paths reach the customer), applies policies (PII masking, consent for activation, minimum group size) and only then reads golden profiles. Unknown terms cause an abstention that points to the Ontology Studio. The optional Claude engine plans through the same tool.

## Consequences
* Changing the ontology changes behaviour measurably: 33% → 77% → 98% on the golden set when this was written; 26% → 81% → 99% on the 68 questions after the governed agent upgrade.
* Policies cannot be prompted away because the model never touches data.
* Questions outside the ontology are refused rather than approximated, which some users will find strict. That is the intended trade.
