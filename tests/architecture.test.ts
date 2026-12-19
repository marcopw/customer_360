import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_COMPONENTS, QUESTIONS, SCREENS } from "@/lib/architecture";

describe("application description", () => {
  it("only refers to components that exist", async () => {
    const ids = new Set(ALL_COMPONENTS.map((c) => c.id));
    for (const c of ALL_COMPONENTS) for (const d of c.dependsOn) expect(ids.has(d), `${c.id} -> ${d}`).toBe(true);
  });

  it("lists every page in the app, and every page exists", async () => {
    const app = path.resolve("src/app");
    const pages = readdirSync(app).filter((d) => d !== "api" && statSync(path.join(app, d)).isDirectory()).map((d) => `/${d}`);
    expect(SCREENS.map((s) => s.href).filter((h) => h !== "/").sort()).toEqual(pages.sort());
  });

  it("answers every business question somewhere", async () => {
    for (const q of QUESTIONS) expect(SCREENS.some((s) => s.answers.includes(q.id)), q.id).toBe(true);
  });
});
