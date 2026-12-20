import { describe, expect, it } from "vitest";
import { Redactor } from "../src/lib/agent/llm/redact";
import { answerWithProvider, type Provider } from "../src/lib/agent/llm/shared";
import { answerUnverified } from "../src/lib/agent/llm/unverified";
import type { DataRow } from "../src/lib/agent/types";
import { V3 } from "../src/lib/ontology/versions";

const rows: DataRow[] = Array.from({ length: 8 }, (_, i) => ({
  id: `K-0000${i + 1}`,
  name: `Anna Jansen${i}`,
  email: `anna${i}@example.nl`,
  phone: `3161234567${i}`,
  postcode: `1011 AB`,
  age: 30 + i,
  region: "Utrecht",
  segment: "Loyal",
  clv: 1000 + i * 100,
  orders: 3,
  churnRisk: 0.2,
  city: "Utrecht",
}));

/** A fake model: runs one plan, records what it saw, and answers by placeholder. */
function fakeProvider(plan: unknown, seen: string[]): Provider {
  return {
    id: "mistral",
    label: "Mistral",
    model: "fake",
    vendor: "Test",
    keyEnv: "X",
    available: () => true,
    async loop({ runTool }) {
      const result = await runTool(plan);
      seen.push(result);
      const token = result.match(/\[\[personal_\d+\]\]/)?.[0] ?? "";
      return { text: `The top customer is ${token}.`, turns: 1, usage: { input: 0, output: 0 } };
    },
  };
}

describe("personal data never reaches the model", () => {
  it("replaces names in a steward's ranking with placeholders, and restores them for the user", async () => {
    const seen: string[] = [];
    const plan = { intent: "rank", rank: { property: "lifetime_value", order: "desc", limit: 3 } };
    const a = await answerWithProvider(fakeProvider(plan, seen), "best customers", V3, rows, "steward");
    expect(seen[0]).not.toMatch(/Anna|Jansen/);
    expect(seen[0]).toContain("[[personal_1]]");
    expect(a.text).toBe("The top customer is Anna Jansen7.");
    expect(a.table?.rows[0]).toContain("Anna Jansen7");
    expect(a.personal).toBeUndefined();
  });
  it("hides lookup facts like phone and email, masked or not", async () => {
    for (const role of ["steward", "analyst"] as const) {
      const seen: string[] = [];
      const plan = { intent: "lookup", entity: "K-00003", fields: ["email_address", "phone_number", "age", "city"] };
      await answerWithProvider(fakeProvider(plan, seen), "contact details", V3, rows, role);
      expect(seen[0]).not.toMatch(/anna2|a•+@|example\.nl|1234567|•/);
      if (role === "steward") expect(seen[0]).toContain("Utrecht");
    }
  });
  it("still lets the model see counts and aggregates", async () => {
    const seen: string[] = [];
    await answerWithProvider(fakeProvider({ intent: "aggregate", metric: "customer_count" }, seen), "how many", V3, rows, "steward");
    expect(seen[0]).toContain('"value":8');
  });
  it("redacts masked cells in unverified SQL results and shows the role's rows to the user", async () => {
    const seen: string[] = [];
    const masked = { columns: [{ name: "n", type: "VARCHAR" }, { name: "clv", type: "DOUBLE" }], rows: [["A• J•", 1700]], truncated: false };
    const full = { ...masked, rows: [["Anna Jansen7", 1700]] };
    const p: Provider = {
      ...fakeProvider(null, seen),
      async loop({ runTool }) {
        const r = await runTool({ sql: "SELECT name AS n, clv FROM customers" });
        seen.push(r);
        return { text: "Top is [[personal_1]] with 1700.", turns: 1, usage: { input: 0, output: 0 } };
      },
    };
    const u = await answerUnverified(p, "top", "catalog", async () => masked, async () => full);
    expect(seen[0]).not.toContain("•");
    expect(u.text).toBe("Top is A• J• with 1700.");
    expect(u.table?.rows[0][0]).toBe("Anna Jansen7");
  });
});

describe("Redactor", () => {
  it("leaves numbers alone when a short value like an age is redacted", async () => {
    const r = new Redactor();
    expect(r.redact({ t: "Age 34, revenue 1345", n: 34 }, ["34"])).toEqual({ t: "Age [[personal_1]], revenue 1345", n: 34 });
  });
});

describe("follow-up questions", () => {
  it("re-runs the previous plan, sends it with placeholders, and marks the answer", async () => {
    let user = "";
    const p: Provider = {
      ...fakeProvider(null, []),
      async loop({ user: u, runTool }) {
        user = u;
        await runTool({ intent: "lookup", entity: "K-00003", fields: ["city"] });
        return { text: "They live in Utrecht.", turns: 1, usage: { input: 0, output: 0 } };
      },
    };
    const previous = { question: "best customers", plan: { intent: "rank", rank: { property: "lifetime_value", order: "desc", limit: 3 } } };
    const a = await answerWithProvider(p, "where do they live?", V3, rows, "steward", previous);
    expect(user).toContain("Previous question: best customers");
    expect(user).toContain("Previous plan (validated and re-run now)");
    expect(user).toContain("[[personal_1]]");
    expect(user).not.toMatch(/Anna|Jansen/);
    expect(a.followUpOf).toBe("customers, top 3 by Lifetime value (highest first)");
  });
  it("ignores a previous plan that does not validate", async () => {
    let user = "";
    const p: Provider = {
      ...fakeProvider(null, []),
      async loop({ user: u }) {
        user = u;
        return { text: "", turns: 1, usage: { input: 0, output: 0 } };
      },
    };
    const a = await answerWithProvider(p, "and by region?", V3, rows, "analyst", { question: "x", plan: { intent: "group", groupBy: "region" } });
    expect(user).not.toContain("Previous plan");
    expect(a.followUpOf).toBeUndefined();
  });
});
