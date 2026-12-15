# 3. Unsupervised Fellegi-Sunter matching with clustering guardrails

**Status:** accepted

## Context
Real organisations rarely have labelled match pairs. Deterministic rules are brittle; black-box models are hard to explain to a DPO.

## Decision
Use Fellegi-Sunter with u estimated from random pairs and m learned by EM in sessions (as Splink does), weights expressed in bits. Cluster with union-find and refuse merges between clusters with conflicting dates of birth or incompatible first names.

## Consequences
* Every merge is explainable as a sum of evidence.
* Training in a single EM pass collapsed onto email; sessions fixed it.
* Guardrails cut wrongly fused profiles from 18 to 2 at the chosen threshold for under a point of recall.
* Threshold set for precision: a false merge is a privacy incident; a missed merge is a duplicate catalogue.
