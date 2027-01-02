import { describe, expect, it, vi } from "vitest";
import { SCREENS, screenFor } from "@/lib/architecture";
import { ROUTE_PROFILE, ROUTES, stepAt, stepHref } from "@/lib/routes";
import { getGolden, getLinkage, getProfile } from "@/lib/server/artifacts";

vi.mock("server-only", () => ({}));

describe("short routes on the cover", () => {
  it("only visit screens that exist", () => {
    for (const r of ROUTES) for (const s of r.steps) expect(SCREENS).toContain(screenFor(s.href.split("?")[0]));
  });

  it("know which step an address belongs to", () => {
    for (const r of ROUTES)
      r.steps.forEach((_, i) => {
        const [path, query] = stepHref(r, i).split("?");
        expect(stepAt(r, path, new URLSearchParams(query)), `${r.id} ${i}`).toBe(i);
      });
    const june = ROUTES.find((r) => r.id === "june")!;
    expect(stepAt(june, "/audiences", new URLSearchParams("decision=D-1"))).toBe(2);
    expect(stepAt(june, "/sql", new URLSearchParams())).toBeNull();
  });

  it("show what their text promises", () => {
    const p = getProfile(ROUTE_PROFILE)!;
    expect(p.records).toHaveLength(5);
    expect(p.truthPersons).toHaveLength(1);
    const keys = new Set(p.records.map((r) => r.key));
    expect(new Set(getLinkage().records.filter((r) => keys.has(r.key) && r.name).map((r) => r.name)).size).toBe(2);
    const expected = (href: string) => getGolden().find((g) => href.includes(`q=${g.question}`))?.expect.type;
    const [refused, answered] = ROUTES.find((r) => r.id === "ask")!.steps;
    expect(expected(refused.href)).toBe("refuse");
    expect(expected(answered.href)).toBe("label");
  });
});
