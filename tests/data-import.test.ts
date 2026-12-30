/** Issue #30, slice 2.0b: data contract, CSV import with column mapping, consistency checks. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { importDataset, parseCsv, parseDate, parseNumber, type ImportConfig } from "@/lib/dataset/import";
import { runImport } from "@/lib/dataset/run-import";

const example = (id: string) => path.resolve("examples", id, "dataset.json");

describe("CSV parsing", () => {
  it("handles quotes, doubled quotes, newlines in quotes and a BOM", () => {
    expect(parseCsv('\uFEFFa;b\n"x;1";"he said ""hi"""\n"two\nlines";z\n', ";")).toEqual([
      ["a", "b"],
      ["x;1", 'he said "hi"'],
      ["two\nlines", "z"],
    ]);
  });
  it("reads dates and amounts in the configured formats, and rejects impossible dates", () => {
    expect(parseDate("31/10/2026", "DD/MM/YYYY")).toBe("2026-10-31");
    expect(parseDate("10/31/2026", "MM/DD/YYYY")).toBe("2026-10-31");
    expect(parseDate("2026-02-30")).toBeNull();
    expect(parseNumber("1.234,50", ",")).toBe(1234.5);
    expect(parseNumber("1,234.50")).toBe(1234.5);
    expect(parseNumber("€ 12")).toBe(12);
    expect(parseNumber("")).toBeNull();
  });
});

describe("second dataset through the mapping", async () => {
  const run = await runImport(example("alder"));

  it("passes the checks and uses every row", () => {
    expect(run.report.ok).toBe(true);
    expect(run.report.rows.used).toBe(run.report.rows.read);
    expect(run.report.checks.filter((c) => !c.passed && c.severity === "error")).toEqual([]);
    expect(run.report.checks.find((c) => c.id === "model.identities")?.passed).toBe(true);
  });

  it("builds a tree and a brief for its own countries", () => {
    expect(run.tree!.countries.map((c) => c.code)).toEqual(["FI", "IE", "AT"]);
    expect(run.tree!.dataset.id).toBe("alder");
    const box = run.tree!.snapshots.find((s) => s.scope === "AT" && s.weeks === 8)!.boxes.find((b) => b.id === "net_revenue")!;
    expect(box.value).toBeGreaterThan(0);
    expect(run.tree!.levers.map((l) => l.id)).toEqual(["newsletter", "price_change"]);
    expect(run.brief!.checks).toBe(8 * 4);
  });

  it("names the planted Austrian price rise in the why playbook", () => {
    const price = run.report.why.find((w) => w.question.includes("Austrian average order value"))!;
    expect(price.grade).toBe("Supported");
    expect(price.text).toMatch(/Austria price rise/);
  });

  it("gets an options memo from its own levers, without code changes", () => {
    const at = run.report.options.filter((o) => o.country === "Österreich");
    expect(at.map((o) => o.role).sort()).toEqual(["marketer", "steward"]);
    // the steward may raise prices: the low end pays, on Associated evidence, so it keeps a holdout
    const steward = at.find((o) => o.role === "steward")!;
    expect(steward).toMatchObject({ status: "answered", top: { lever: "price_change", verdict: "roll_out" } });
    expect(steward.text).toMatch(/10% random holdout/);
    // the newsletter's past uses have no control to read an effect from, so it is not recommended
    const marketer = at.find((o) => o.role === "marketer")!;
    expect(marketer).toMatchObject({ status: "answered", top: null });
    expect(marketer.text).toMatch(/no past use with data/);
  });
});

describe("a broken export", async () => {
  const run = await runImport(example("broken"));
  const failed = (id: string) => run.report.checks.find((c) => c.id === id);

  it("stops with a list of failed checks instead of crashing", () => {
    expect(run.report.ok).toBe(false);
    expect(run.tree).toBeUndefined();
    for (const id of ["orders.keys", "orders.customer", "orders.dates", "orders.amounts", "orders.status", "orders.country"]) {
      expect(failed(id)?.passed, id).toBe(false);
      expect(failed(id)?.severity, id).toBe("error");
    }
    expect(failed("orders.dates")!.examples[0]).toContain("03/03/2026");
    expect(failed("orders.range")!.severity).toBe("warning");
  });

  it("names a missing or misspelled column mapping", () => {
    const config = JSON.parse(readFileSync(example("broken"), "utf8")) as ImportConfig;
    config.tables.orders.columns.net_amount = "total";
    delete (config.tables.orders.columns as Record<string, string>).status;
    const r = importDataset(config, { "orders.csv": readFileSync(path.resolve("examples/broken/orders.csv"), "utf8") });
    expect(r.ok).toBe(false);
    const cols = r.checks.find((c) => c.id === "orders.columns")!;
    expect(cols.examples).toContain('net_amount is mapped to "total", which is not in the file\'s header');
    expect(cols.examples).toContain("status is not mapped");
  });
});
