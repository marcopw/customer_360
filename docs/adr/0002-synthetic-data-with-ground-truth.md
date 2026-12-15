# 2. Synthetic data with ground truth instead of a public dataset

**Status:** accepted

## Context
Public customer datasets are single-system or contain real people. Neither lets us measure identity resolution or data quality against a known truth without privacy risk.

## Decision
Generate six source systems from 1,500 seeded people, each system with its own export conventions, and plant 26 defect types at realistic rates. Keep an answer key mapping every record to its true person and counting every defect.

## Consequences
* Matching precision and recall, quarantine and monitoring are measured, not asserted.
* The data is only as realistic as the generator. Biases are documented in the data card.
