import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_COMPONENTS, QUESTIONS, screenFor, SCREENS } from "@/lib/architecture";

describe("application description", () => {
  it("only refers to components that exist", async () => {
    const ids = new Set(ALL_COMPONENTS.map((c) => c.id));
    for (const c of ALL_COMPONENTS) for (const d of c.dependsOn) expect(ids.has(d), `${c.id} -> ${d}`).toBe(true);
  });

  it("lists every page in the app, and every page exists", async () => {
    const app = path.resolve("src/app");
    const pagesIn = (dir: string): string[] =>
      readdirSync(path.join(app, dir)).flatMap((d) => {
        const at = path.join(dir, d);
        if (at === "api" || d.startsWith("[") || !statSync(path.join(app, at)).isDirectory()) return [];
        return [...(existsSync(path.join(app, at, "page.tsx")) ? [`/${at}`] : []), ...pagesIn(at)];
      });
    const pages = pagesIn("");
    expect(SCREENS.map((s) => s.href).filter((h) => h !== "/").sort()).toEqual(pages.sort());
  });

  it("answers every business question somewhere", async () => {
    for (const q of QUESTIONS) expect(SCREENS.some((s) => s.answers.includes(q.id)), q.id).toBe(true);
  });

  it("finds the most specific screen for a path", () => {
    expect(screenFor("/strategy")?.label).toBe("Scorecard");
    expect(screenFor("/strategy/plan")?.label).toBe("Plan");
    expect(screenFor("/customers/c-1")?.href).toBe("/customers");
  });

  it("calls a part planned only while it has no code", () => {
    for (const c of ALL_COMPONENTS) {
      if (c.status === "built") expect(existsSync(path.resolve(c.code)), `${c.id}: ${c.code}`).toBe(true);
      else expect(c.code, c.id).toBe("planned");
    }
  });

  it("leaves counts that change out of the descriptions", () => {
    for (const x of [...ALL_COMPONENTS, ...SCREENS]) expect(x.business, x.label).not.toMatch(/\d+ questions|\d records|\d people/);
  });

  it("gives every component its own id", () => {
    expect(new Set(ALL_COMPONENTS.map((c) => c.id)).size).toBe(ALL_COMPONENTS.length);
  });
});
