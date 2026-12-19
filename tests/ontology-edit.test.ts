import { describe, expect, it } from "vitest";
import { answerDeterministic } from "@/lib/agent/planner";
import type { DataRow } from "@/lib/agent/types";
import type { Ontology } from "@/lib/ontology/types";
import { validateOntology } from "@/lib/ontology/utils";
import { V3 } from "@/lib/ontology/versions";

const rows: DataRow[] = [
  { id: "K-00001", name: "A B", revenue: 100, segment: "Champion", country: "Netherlands" },
  { id: "K-00002", name: "C D", revenue: 50, segment: "Loyal", country: "Germany" },
];

function withReviews(): Ontology {
  const o: Ontology = JSON.parse(JSON.stringify(V3));
  o.classes.push({ id: "product_review", label: "Product review", synonyms: ["reviews"], description: "", owner: "E-commerce", sourceTables: [] });
  o.relations.push({ id: "customer_writes_review", from: "customer", to: "product_review", label: "writes", synonyms: [], cardinality: "1:n" });
  o.properties.push({ id: "review_rating", classId: "product_review", label: "Review rating", synonyms: ["review rating", "star rating"], description: "", binding: "planned", datatype: "number", pii: "none", filterable: true, groupable: false });
  o.metrics.push({ id: "average_review_rating", label: "Average review rating", synonyms: ["average review rating", "average star rating"], description: "", calc: { kind: "avg", property: "review_rating" }, unit: "score" });
  return o;
}

describe("ontology editing", () => {
  it("flags planned bindings as warnings, not errors", async () => {
    const issues = validateOntology(withReviews());
    expect(issues.some((i) => i.element === "review_rating" && i.level === "warning" && /planned/.test(i.message))).toBe(true);
    expect(issues.filter((i) => i.level === "error")).toEqual([]);
  });

  it("warns about a class that is not connected to Customer", async () => {
    const o = withReviews();
    o.relations = o.relations.filter((r) => r.id !== "customer_writes_review");
    expect(validateOntology(o).some((i) => i.element === "product_review" && /not connected/.test(i.message))).toBe(true);
  });

  it("makes the agent abstain on planned data instead of guessing", async () => {
    const a = await answerDeterministic("What is the average review rating?", withReviews(), rows, "analyst");
    expect(a.status).toBe("abstained");
    expect(a.text).toMatch(/planned/);
  });
});
