# ADR 0054: Classes from the studio appear in the customer graph

Status: proposed (Marco asked for it on 2027-01-01 and reviews it in the pull request)

## Context

The graph drew nine shipped classes, each with its own code. A class made in the studio showed on the studio's map, but
never in the graph, even when its properties had data.

## Decision

* **Every other class is drawn from its definition.** A customer gets one node for the class, as for tickets and orders:
  the number of rows in the class's view, and its bound properties as facts.
* **It hangs where the ontology connects it:** on the class before it on the shortest path from Customer. Without a path
  it does not appear.
* **No data, no node.** A customer without rows or values gets none, and neither does a class with only planned properties.
* **No personal data.** Properties marked personal are left out, and so are the name and contact columns and age, even if
  an ontology posted by a browser marks them as harmless.
* The overview and the element counts include these classes. They share one colour and the legend entry "Your classes".
* A property from rows that is added to a shipped class joins the facts of that class's node.

## Consequences

* One node stands for all rows of a class, not one node per ticket. A graph of single rows would need its own limits.
* Benchmarks and similar customers (ADR 0051) do not use these classes yet.
